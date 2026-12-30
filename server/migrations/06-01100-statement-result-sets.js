import { DataTypes } from 'sequelize';

export async function up(queryInterface) {
  await queryInterface.addColumn('statements', 'additional_results', {
    type: DataTypes.JSON,
  });
}
