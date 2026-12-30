import { randomUUID } from 'node:crypto';
import { DataTypes, Op, QueryTypes } from 'sequelize';
import {
  BUILT_IN_GROUPS,
  isValidGroupName,
  userGroupNameKey,
} from '../lib/user-group.js';

export async function up(queryInterface) {
  const { sequelize } = queryInterface;
  await sequelize.transaction(async (transaction) => {
    await queryInterface.createTable(
      'user_groups',
      {
        id: { type: DataTypes.STRING(36), primaryKey: true, allowNull: false },
        name_key: {
          type: DataTypes.STRING(64),
          allowNull: false,
          unique: true,
        },
        name: { type: DataTypes.STRING(80), allowNull: false },
      },
      { transaction }
    );
    const users = await sequelize.query('SELECT group_name FROM users', {
      type: QueryTypes.SELECT,
      transaction,
    });
    const grants = await queryInterface.select(null, 'connection_accesses', {
      raw: true,
      attributes: ['group_name'],
      where: { expiry_date: { [Op.gt]: new Date() } },
      transaction,
    });
    const names = new Set([
      ...BUILT_IN_GROUPS,
      ...[...users, ...grants]
        .map(({ group_name }) => group_name)
        .filter(isValidGroupName),
    ]);
    await queryInterface.bulkInsert(
      'user_groups',
      [...names].map((name) => ({
        id: randomUUID(),
        name,
        name_key: userGroupNameKey(name),
      })),
      { transaction }
    );
  });
}
