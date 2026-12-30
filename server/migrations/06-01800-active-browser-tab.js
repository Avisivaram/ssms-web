import { DataTypes } from 'sequelize';

export async function up(queryInterface) {
  await queryInterface.addColumn('users', 'active_browser_tab', {
    type: DataTypes.STRING(36),
  });
}
