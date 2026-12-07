'use strict';
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const MessageJob = sequelize.define(
  'MessageJob',
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
    eventId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    guestId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    userId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    deliveryLogId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    channel: { type: DataTypes.ENUM('SMS', 'WHATSAPP'), allowNull: false },
    kind: { type: DataTypes.ENUM('INVITATION', 'THANK_YOU'), allowNull: false },
    message: { type: DataTypes.TEXT, allowNull: true },
    status: { type: DataTypes.ENUM('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED'), allowNull: false, defaultValue: 'QUEUED' },
    attempts: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    maxAttempts: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 3 },
    availableAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    lockedAt: { type: DataTypes.DATE, allowNull: true },
    reservedCredit: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    lastError: { type: DataTypes.TEXT, allowNull: true },
  },
  {
    tableName: 'message_jobs',
    indexes: [
      { fields: ['status', 'availableAt'] },
      { fields: ['eventId', 'status'] },
      { fields: ['guestId', 'channel', 'status'] },
    ],
  }
);

module.exports = MessageJob;
