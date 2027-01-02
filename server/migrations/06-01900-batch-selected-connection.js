import { DataTypes } from 'sequelize';

export async function up(queryInterface) {
  await queryInterface.addColumn('batches', 'selected_connection_id', {
    type: DataTypes.STRING,
  });
}
