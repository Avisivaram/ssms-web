import { DataTypes } from 'sequelize';

export async function up(queryInterface) {
  await queryInterface.addColumn('users', 'editor_workspace', {
    type: DataTypes.TEXT('long'),
  });
  await queryInterface.addColumn('users', 'editor_workspace_revision', {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
  });
}
