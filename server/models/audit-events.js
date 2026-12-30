import { Op } from 'sequelize';

export default class AuditEvents {
  constructor(sequelizeDb) {
    this.events = sequelizeDb.AuditEvents;
    this.statements = sequelizeDb.Statements;
  }

  create(values) {
    return this.events.create(values, { logging: false });
  }

  update(where, values, transaction) {
    return this.events.update(values, { where, transaction, logging: false });
  }

  startBatch(batchId, startedAt) {
    return this.update(
      {
        batchId,
        status: 'pending',
        action: { [Op.in]: ['run', 'run_selection'] },
      },
      { startedAt }
    );
  }

  async settleBatch(batchId, values, transaction) {
    const event = await this.events.findOne({
      where: { batchId, action: { [Op.in]: ['run', 'run_selection'] } },
      attributes: ['id', 'startedAt'],
      transaction,
    });
    if (!event) return;
    const statements = await this.statements.findAll({
      where: { batchId },
      attributes: [
        'sequence',
        'statementText',
        'status',
        'startTime',
        'stopTime',
        'durationMs',
        'rowCount',
      ],
      order: [['sequence', 'ASC']],
      raw: true,
      transaction,
      logging: false,
    });
    await this.update(
      { id: event.id },
      {
        status: event.startedAt ? values.status : 'rejected',
        finishedAt: values.stopTime,
        durationMs: event.startedAt
          ? values.durationMs ?? Math.max(0, values.stopTime - event.startedAt)
          : null,
        statementsJson: JSON.stringify(statements),
      },
      transaction
    );
  }

  async list(before, beforeId) {
    const where = before
      ? {
          [Op.or]: [
            { requestedAt: { [Op.lt]: before } },
            { requestedAt: before, id: { [Op.lt]: beforeId } },
          ],
        }
      : undefined;
    const rows = await this.events.findAll({
      where,
      attributes: { exclude: ['sqlText', 'statementsJson'] },
      order: [
        ['requestedAt', 'DESC'],
        ['id', 'DESC'],
      ],
      limit: 51,
      raw: true,
    });
    return { entries: rows.slice(0, 50), hasMore: rows.length > 50 };
  }

  async detail(id) {
    const event = await this.events.findByPk(id, { raw: true });
    if (!event) return;
    const { statementsJson, ...fields } = event;
    return {
      ...fields,
      statements: statementsJson ? JSON.parse(statementsJson) : [],
    };
  }
}
