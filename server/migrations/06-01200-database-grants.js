import { DataTypes, Op } from 'sequelize';

export async function up(queryInterface) {
  await queryInterface.addColumn('connection_accesses', 'database_name', {
    type: DataTypes.STRING(128),
  });
  await queryInterface.addColumn(
    'connection_accesses',
    'database_permissions',
    {
      type: DataTypes.JSON,
    }
  );
  await queryInterface.addColumn('connection_accesses', 'database_principal', {
    type: DataTypes.STRING(64),
  });
  await queryInterface.addColumn('connection_accesses', 'database_grant_key', {
    type: DataTypes.STRING(64),
  });
  await queryInterface.addIndex('connection_accesses', ['database_grant_key'], {
    unique: true,
    where: { database_grant_key: { [Op.ne]: null } },
    name: 'connection_accesses_active_database_grant',
  });
}
