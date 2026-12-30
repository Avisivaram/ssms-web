import { DataTypes } from 'sequelize';

export async function up(queryInterface) {
  await queryInterface.addColumn('users', 'active_browser_session', {
    type: DataTypes.STRING(36),
  });
}
