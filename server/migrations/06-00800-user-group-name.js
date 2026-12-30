import { DataTypes } from 'sequelize';

export async function up(queryInterface) {
  const columns = await queryInterface.describeTable('users');
  if (!columns.group_name) {
    await queryInterface.addColumn('users', 'group_name', {
      type: DataTypes.STRING(80),
      allowNull: false,
      defaultValue: 'Users',
    });
  }
  await queryInterface.bulkUpdate(
    'users',
    { group_name: 'Administrators' },
    { role: 'admin', group_name: 'Users' }
  );
}
