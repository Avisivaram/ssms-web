import { DataTypes } from 'sequelize';

export default function (sequelize) {
  return sequelize.define(
    'AuditEvents',
    {
      id: {
        type: DataTypes.STRING(36),
        primaryKey: true,
        defaultValue: DataTypes.UUIDV4,
      },
      action: DataTypes.STRING(40),
      userId: DataTypes.STRING,
      actor: DataTypes.STRING,
      connectionId: DataTypes.STRING,
      databaseName: DataTypes.STRING,
      objectName: DataTypes.STRING(260),
      batchId: DataTypes.STRING(36),
      status: DataTypes.STRING(24),
      httpStatus: DataTypes.INTEGER,
      requestedAt: DataTypes.DATE,
      startedAt: DataTypes.DATE,
      finishedAt: DataTypes.DATE,
      durationMs: DataTypes.BIGINT,
      sqlText: DataTypes.TEXT,
      statementsJson: DataTypes.TEXT,
    },
    { tableName: 'audit_events', timestamps: false, underscored: true }
  );
}
