import { DataTypes } from 'sequelize';

export async function up(queryInterface) {
  await queryInterface.addColumn('connection_accesses', 'group_name', {
    type: DataTypes.STRING(80),
  });
}
