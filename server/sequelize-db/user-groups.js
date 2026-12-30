import { DataTypes } from 'sequelize';

export default function (sequelize) {
  return sequelize.define(
    'UserGroups',
    {
      id: {
        type: DataTypes.STRING(36),
        primaryKey: true,
        allowNull: false,
        defaultValue: DataTypes.UUIDV4,
      },
      nameKey: {
        type: DataTypes.STRING(64),
        allowNull: false,
        unique: true,
        field: 'name_key',
      },
      name: { type: DataTypes.STRING(80), allowNull: false },
    },
    { tableName: 'user_groups', timestamps: false }
  );
}
