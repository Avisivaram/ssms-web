import { DataTypes } from 'sequelize';

export async function up(queryInterface) {
  await queryInterface.addColumn('statements', 'messages', {
    type: DataTypes.JSON,
  });
}
