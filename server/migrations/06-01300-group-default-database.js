import { DataTypes, Op } from 'sequelize';

export async function up(queryInterface) {
  await queryInterface.addColumn('connection_accesses', 'default_group_key', {
    type: DataTypes.STRING(64),
  });
  await queryInterface.addIndex('connection_accesses', ['default_group_key'], {
    unique: true,
    where: { default_group_key: { [Op.ne]: null } },
    name: 'connection_accesses_group_default_database',
  });
}
