'use strict';
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const TicketTier = sequelize.define(
  'TicketTier',
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
    eventId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    name: { type: DataTypes.STRING(80), allowNull: false },
    price: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false, defaultValue: 0 },
    capacity: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    soldCount: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false, defaultValue: 0 },
    reservedCount: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false, defaultValue: 0 },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  {
    tableName: 'ticket_tiers',
    indexes: [
      { fields: ['eventId', 'active'] },
      { fields: ['eventId', 'name'], unique: true },
    ],
  }
);

module.exports = TicketTier;
