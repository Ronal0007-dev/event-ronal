'use strict';
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const AdminPasswordReset = sequelize.define(
  'AdminPasswordReset',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    adminUserId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, unique: true },
    tokenHash: { type: DataTypes.STRING(64), allowNull: false, unique: true },
    expiresAt: { type: DataTypes.DATE, allowNull: false },
  },
  {
    tableName: 'admin_password_resets',
    indexes: [{ fields: ['expiresAt'] }],
  }
);

module.exports = AdminPasswordReset;
