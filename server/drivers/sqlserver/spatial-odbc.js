import spatial from 'mssql/lib/udt.js';
import DatabaseSessionLostError from '../../lib/database-session-lost-error.js';
import { formatResultSet } from './result-set.js';

function decodeValue(value, column) {
  const { udtType } = column;
  if (
    !Buffer.isBuffer(value) ||
    (udtType !== 'geography' && udtType !== 'geometry')
  ) {
    return value;
  }

  try {
    // Use the same representation as the SQL Server driver with SQL credentials.
    return spatial.PARSERS[udtType](value);
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
    // Keep unfamiliar spatial encodings readable and lossless.
    return `0x${value.toString('hex')}`;
  }
}

function formatRows(first, columns = []) {
  const rows = (first ?? []).map((row) =>
    Object.fromEntries(
      columns.map((column, index) => [
        column.name,
        decodeValue(row[index], column),
      ])
    )
  );
  // Match node-odbc's first-result-set contract.
  return Object.assign(rows, { columns });
}

export default function createSpatialOdbcConnector(native) {
  return async function connect(connectionString) {
    const connection = await native.promises.open(connectionString);
    connection.setUseBigIntAsNative(true);

    return {
      async query(statement, parameters = []) {
        const { first, firstMeta } = await connection.promises.query(
          statement,
          parameters,
          { raw: true }
        );
        return formatRows(first, firstMeta ?? []);
      },
      async queryResultSets(statement, maxRows, onMessage, signal, capture) {
        signal?.throwIfAborted();
        const resultSets = [];
        await new Promise((resolve, reject) => {
          let failure;
          let resultSet;
          let row;
          let exportRow;
          const flushExportRow = () => {
            if (!exportRow) return;
            capture.addRow(exportRow, (values) =>
              resultSet.columns.map((column, index) =>
                decodeValue(values[index], column)
              )
            );
            exportRow = undefined;
          };
          // ODBC polling can fail partway through a large fetch with HY010.
          // Keep normal reads synchronous at the ODBC level (the native driver
          // runs them on worker threads). It can cancel a paused request.
          const request = connection.queryRaw(statement);
          let freed = false;
          let cancellationAccepted = false;
          let failedWhileCancelling = false;
          const onCancellation = (error) => {
            if (!error) {
              cancellationAccepted = true;
            } else if (!freed) {
              request.resumeQuery();
              onMessage(
                `Could not cancel the current SQL request: ${error.message}`
              );
            }
          };
          const cancel = () => {
            try {
              request.pauseQuery();
              request.cancelQuery(onCancellation);
            } catch (error) {
              onCancellation(error);
            }
          };
          signal?.addEventListener('abort', cancel, { once: true });
          request.once('done', () =>
            signal?.removeEventListener('abort', cancel)
          );
          request.on('meta', (metadata) => {
            flushExportRow();
            capture?.startResult(metadata.length > 0);
            row = undefined;
            resultSet = { columns: metadata, rows: [], incomplete: false };
            resultSets.push(resultSet);
          });
          request.on('row', () => {
            flushExportRow();
            if (resultSet.rows.length < maxRows) {
              row = [];
              resultSet.rows.push(row);
            } else {
              row = undefined;
              resultSet.incomplete = true;
            }
            if (capture && resultSet.columns.length) exportRow = row || [];
          });
          request.on('column', (index, value) => {
            const values = exportRow || row;
            if (values) {
              values[index] = value;
            }
          });
          request.on('error', (error) => {
            if (!failure) {
              failure = error;
              failedWhileCancelling = Boolean(signal?.aborted);
            }
          });
          request.on('info', ({ message }) =>
            onMessage(
              message.replace(
                /^\[Microsoft\]\[ODBC Driver \d+ for SQL Server\]\[SQL Server\]/i,
                ''
              )
            )
          );
          request.on('rowcount', (count) => {
            // The driver also emits zero-count events for PRINT and similar statements.
            if (count > 0) {
              onMessage(`${count} ${count === 1 ? 'row' : 'rows'} affected`);
            }
          });
          request.once('free', () => {
            flushExportRow();
            freed = true;
            signal?.removeEventListener('abort', cancel);
            // Let the native queue finish releasing this request and deliver
            // its cancel callback before allowing this connection to be reused.
            setImmediate(settle);
          });

          function settle() {
            // ODBC can leave unread results after HY010, even without a cancel.
            const sequenceError = failure?.sqlstate === 'HY010';
            if (
              sequenceError &&
              failedWhileCancelling &&
              cancellationAccepted
            ) {
              reject(
                new DatabaseSessionLostError(
                  signal.reason,
                  'The database session was disconnected after cancellation. Temporary tables from that session are no longer available.'
                )
              );
              return;
            }
            if (
              signal?.aborted &&
              (failure?.sqlstate === 'HY008' ||
                (!failure && cancellationAccepted))
            ) {
              reject(signal.reason);
              return;
            }
            const busyWithResults =
              failure?.sqlstate === 'HY000' &&
              /Connection is busy with results for another command/i.test(
                failure.message
              );
            if (sequenceError || busyWithResults) {
              reject(new DatabaseSessionLostError(failure));
            } else if (failure) {
              reject(failure);
            } else {
              resolve();
            }
          }
        });
        return resultSets.map((resultSet) =>
          formatResultSet(resultSet, decodeValue)
        );
      },
      close: () => connection.promises.close(),
    };
  };
}
