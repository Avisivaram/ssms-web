import { DataTypes } from 'sequelize';

export async function up(queryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.createTable(
      'audit_events',
      {
        id: { type: DataTypes.STRING(36), primaryKey: true, allowNull: false },
        action: { type: DataTypes.STRING(40), allowNull: false },
        user_id: DataTypes.STRING,
        actor: DataTypes.STRING,
        connection_id: DataTypes.STRING,
        database_name: DataTypes.STRING,
        object_name: DataTypes.STRING(260),
        batch_id: DataTypes.STRING(36),
        status: { type: DataTypes.STRING(24), allowNull: false },
        http_status: DataTypes.INTEGER,
        requested_at: { type: DataTypes.DATE, allowNull: false },
        started_at: DataTypes.DATE,
        finished_at: DataTypes.DATE,
        duration_ms: DataTypes.BIGINT,
        sql_text: DataTypes.TEXT,
        statements_json: DataTypes.TEXT,
      },
      { transaction }
    );
    await queryInterface.addIndex('audit_events', ['requested_at', 'id'], {
      transaction,
    });
    await queryInterface.addIndex('audit_events', ['batch_id'], {
      transaction,
    });
  });
}
