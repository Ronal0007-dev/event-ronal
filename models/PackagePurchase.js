'use strict';
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const PackagePurchase = sequelize.define(
  'PackagePurchase',
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
    userId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    packageCode: { type: DataTypes.STRING(20), allowNull: false },
    packageName: { type: DataTypes.STRING(40), allowNull: false },
    amount: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    smsCredits: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    whatsappCredits: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    currency: { type: DataTypes.STRING(3), allowNull: false, defaultValue: 'TZS' },
    status: {
      type: DataTypes.ENUM('PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'CANCELLED', 'EXPIRED', 'GRANTED'),
      allowNull: false,
      defaultValue: 'PENDING',
    },
    source: { type: DataTypes.ENUM('SPLASHPAY', 'ADMIN'), allowNull: false, defaultValue: 'SPLASHPAY' },
    reference: { type: DataTypes.STRING(80), allowNull: false, unique: true },
    idempotencyKey: { type: DataTypes.STRING(36), allowNull: false, unique: true },
    providerReference: { type: DataTypes.STRING(100), allowNull: true },
    phone: { type: DataTypes.STRING(20), allowNull: true },
    providerResponse: { type: DataTypes.TEXT, allowNull: true },
    paidAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: 'package_purchases',
    indexes: [{ fields: ['userId', 'createdAt'] }, { fields: ['status', 'source'] }],
  }
);

module.exports = PackagePurchase;
