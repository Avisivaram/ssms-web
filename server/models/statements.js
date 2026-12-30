/* eslint-disable no-await-in-loop */
import util from 'util';

import path from 'path';
import fs from 'fs';
import { mkdirp } from 'mkdirp';
import { LRUCache } from 'lru-cache';
import redis from 'redis';
import { Op } from 'sequelize';
import ensureJson from './ensure-json.js';
import appLog from '../lib/app-log.js';
import { removeCsvCapture } from '../lib/csv-capture.js';
const writeFile = util.promisify(fs.writeFile);
const readFile = util.promisify(fs.readFile);
const unlink = util.promisify(fs.unlink);
const access = util.promisify(fs.access);

function redisDbKey(id) {
  return `statement-result/${id}`;
}

function resultKey(id, index) {
  return index === 0 ? id : `${id}-${index}`;
}

class Statements {
  /**
   * @param {import('../sequelize-db')} sequelizeDb
   * @param {import('../lib/config')} config
   */
  constructor(sequelizeDb, config) {
    this.sequelizeDb = sequelizeDb;
    this.config = config;
    this.liveMessages = new Map();
    this.queryResultStore = config.get('queryResultStore');

    if (this.queryResultStore === 'redis') {
      const client = redis.createClient({ url: config.get('redisUri') });
      client.connect().catch((error) => appLog.error(error));
      this.redisClient = client;
    }

    if (this.queryResultStore === 'memory') {
      this.memoryCache = new LRUCache({ max: 1000, ttl: 1000 * 60 * 60 });
    }
  }

  isFileStore() {
    return this.queryResultStore === 'file';
  }

  isDatabaseStore() {
    return this.queryResultStore === 'database';
  }

  isRedisStore() {
    return this.queryResultStore === 'redis';
  }

  isMemoryStore() {
    return this.queryResultStore === 'memory';
  }

  addMessage(id, message) {
    if (typeof message !== 'string') {
      return;
    }
    const messages = this.liveMessages.get(id) || [];
    if (messages.length < 200) {
      messages.push(message);
    } else if (messages.length === 200) {
      messages.push('Additional messages omitted.');
    }
    this.liveMessages.set(id, messages);
  }

  serialize(statement) {
    const item = statement.toJSON();
    item.columns = ensureJson(item.columns);
    item.additionalResults = ensureJson(item.additionalResults);
    item.error = ensureJson(item.error);
    item.messages =
      this.liveMessages.get(item.id)?.slice() ?? ensureJson(item.messages);
    return item;
  }

  async findOneById(id) {
    let statement = await this.sequelizeDb.Statements.findOne({
      where: { id },
    });
    if (!statement) {
      return;
    }
    return this.serialize(statement);
  }

  async findAllByBatchId(batchId) {
    let items = await this.sequelizeDb.Statements.findAll({
      where: { batchId },
      order: [['sequence', 'ASC']],
    });
    items = items.map((item) => this.serialize(item));
    return items;
  }

  /**
   * Remove statement by id
   * @param {string} id - statement id
   */
  async removeById(id) {
    const statement = await this.findOneById(id);
    const results = [statement, ...(statement.additionalResults || [])];
    for (const [index, { resultsPath }] of results.entries()) {
      await this.removeStoredResult(resultKey(id, index), resultsPath);
    }
    await removeCsvCapture(this.config, id);
    return this.sequelizeDb.Statements.destroy({ where: { id } });
  }

  async removeStoredResult(id, resultsPath) {
    if (this.isFileStore() && resultsPath) {
      const dbPath = this.config.get('dbPath');
      const fullPath = path.join(dbPath, resultsPath);

      let exists = true;
      try {
        await access(fullPath);
      } catch (error) {
        exists = false;
      }

      if (exists) {
        await unlink(fullPath);
      }
    }

    if (this.isRedisStore()) {
      await this.redisClient.del(redisDbKey(id));
    }

    if (this.isMemoryStore()) {
      this.memoryCache.delete(id);
    }

    if (this.isDatabaseStore()) {
      await this.sequelizeDb.Cache.destroy({ where: { id: redisDbKey(id) } });
    }
  }

  async updateStarted(id, startTime) {
    const update = {
      status: 'started',
      startTime,
    };
    await this.sequelizeDb.Statements.update(update, { where: { id } });
    return this.findOneById(id);
  }

  async updateErrored(id, error, stopTime, durationMs) {
    const update = {
      status: 'error',
      stopTime,
      durationMs,
      error,
      messages: this.liveMessages.get(id),
    };
    await this.sequelizeDb.Statements.update(update, { where: { id } });
    this.liveMessages.delete(id);

    return this.findOneById(id);
  }

  async updateErrorQueuedToCancelled(batchId) {
    await this.sequelizeDb.Statements.update(
      { status: 'cancelled' },
      { where: { batchId, status: 'queued' } }
    );
  }

  async updateCancelled(id, stopTime, durationMs) {
    const update = {
      status: 'cancelled',
      stopTime,
      durationMs,
      messages: this.liveMessages.get(id),
    };

    await this.sequelizeDb.Statements.update(update, { where: { id } });
    this.liveMessages.delete(id);
    return this.findOneById(id);
  }

  async updateFinished(id, queryResult, stopTime, durationMs) {
    const results = [queryResult, ...(queryResult.additionalResults || [])];
    const metadata = [];

    try {
      for (const [index, result] of results.entries()) {
        metadata.push(await this.saveResult(resultKey(id, index), result));
      }
      await this.sequelizeDb.Statements.update(
        {
          ...metadata[0],
          status: 'finished',
          stopTime,
          durationMs,
          additionalResults: metadata.length > 1 ? metadata.slice(1) : null,
          messages: this.liveMessages.get(id),
        },
        { where: { id } }
      );
    } catch (error) {
      for (const [index, { resultsPath }] of metadata.entries()) {
        await this.removeStoredResult(resultKey(id, index), resultsPath).catch(
          (cleanupError) => appLog.error(cleanupError)
        );
      }
      throw error;
    }
    this.liveMessages.delete(id);
  }

  async saveResult(id, queryResult) {
    const { config } = this;
    const dbPath = config.get('dbPath');
    const rowCount = queryResult.rows.length;

    let resultsPath;

    // Empty grids only need column metadata.
    if (rowCount > 0) {
      const arrOfArr = queryResult.rows.map((row) => {
        return queryResult.columns.map((col) => row[col.name]);
      });

      if (this.isFileStore()) {
        const dir = id.slice(0, 3);
        await mkdirp(path.join(dbPath, 'results', dir));
        resultsPath = path.join('results', dir, `${id}.json`);
        const fullPath = path.join(dbPath, resultsPath);
        await writeFile(fullPath, JSON.stringify(arrOfArr));
      }

      if (this.isRedisStore()) {
        // Redis results can be removed by redis itself
        // In the event seconds does not exist or is zero, default to 1 hour
        let seconds =
          parseInt(config.get('queryHistoryRetentionTimeInDays'), 10) * 86400;
        if (!seconds || seconds <= 0) {
          seconds = 60 * 60;
        }
        await this.redisClient.setEx(
          redisDbKey(id),
          seconds,
          JSON.stringify(arrOfArr)
        );
      }

      if (this.isDatabaseStore()) {
        const ONE_DAY = 1000 * 60 * 60 * 24;
        const daysMs =
          parseInt(config.get('queryHistoryRetentionTimeInDays'), 10) * ONE_DAY;
        const expiryDate = new Date(Date.now() + daysMs);
        await this.sequelizeDb.Cache.create({
          id: redisDbKey(id),
          data: arrOfArr,
          expiryDate,
          name: 'statement results',
        });
      }

      if (this.isMemoryStore()) {
        this.memoryCache.set(id, arrOfArr);
      }
    }

    return {
      rowCount,
      columns: queryResult.columns,
      resultsPath,
      incomplete: queryResult.incomplete,
    };
  }

  async getStatementResults(id, index = 0) {
    const statement = await this.findOneById(id);
    if (!statement) {
      throw new Error('Statement not found');
    }

    const result =
      index === 0 ? statement : statement.additionalResults?.[index - 1];
    if (!result) {
      return [];
    }
    const key = resultKey(id, index);
    const { config } = this;

    if (this.isFileStore()) {
      const { resultsPath } = result;

      // If no result path the query had no rows.
      // Return empty array
      if (!resultsPath) {
        return [];
      }

      const fullPath = path.join(config.get('dbPath'), resultsPath);

      let exists = true;
      try {
        await access(fullPath);
      } catch (error) {
        exists = false;
      }

      if (exists) {
        const fileData = await readFile(fullPath, 'utf8');
        return JSON.parse(fileData);
      }

      return [];
    }

    if (this.isRedisStore()) {
      const json = await this.redisClient.get(redisDbKey(key));
      if (json) {
        const parsed = JSON.parse(json);
        if (Array.isArray(parsed)) {
          return parsed;
        }
      }
      return [];
    }

    if (this.isDatabaseStore()) {
      const doc = await this.sequelizeDb.Cache.findOne({
        where: { id: redisDbKey(key) },
      });
      if (doc) {
        const result = ensureJson(doc.data);
        if (Array.isArray(result)) {
          return result;
        }
      }
      return [];
    }

    if (this.isMemoryStore()) {
      const rows = this.memoryCache.get(key);
      if (Array.isArray(rows)) {
        return rows;
      }
      return [];
    }
  }

  async removeOldEntries() {
    const days =
      this.config.get('queryHistoryRetentionTimeInDays') * 86400 * 1000;
    const retentionPeriodStartTime = new Date(new Date().getTime() - days);

    const statements = await this.sequelizeDb.Statements.findAll({
      where: { createdAt: { [Op.lt]: retentionPeriodStartTime } },
      attributes: ['id'],
      raw: true,
    });

    for (const statement of statements) {
      await this.removeById(statement.id);
    }
  }

  async updateExecutionId(id, executionId) {
    const update = {
      executionId,
    };
    await this.sequelizeDb.Statements.update(update, { where: { id } });
    return this.findOneById(id);
  }
}

export default Statements;
