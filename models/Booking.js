'use strict';
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Booking = sequelize.define(
  'Booking',
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
    eventId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    ticketTierId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    guestId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    tierName: { type: DataTypes.STRING(80), allowNull: false },
    customerName: { type: DataTypes.STRING(255), allowNull: false },
    phoneNumber: { type: DataTypes.STRING(15), allowNull: false },
    whatsappNumber: { type: DataTypes.STRING(15), allowNull: true },
    email: { type: DataTypes.STRING(254), allowNull: true },
    amount: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    currency: { type: DataTypes.STRING(3), allowNull: false, defaultValue: 'TZS' },
    status: {
      type: DataTypes.ENUM('PENDING', 'PROCESSING', 'CONFIRMED', 'FAILED', 'CANCELLED', 'EXPIRED', 'REVIEW'),
      allowNull: false,
      defaultValue: 'PENDING',
    },
    source: { type: DataTypes.ENUM('FREE', 'SPLASHPAY', 'COMPLIMENTARY'), allowNull: false },
    issuedByUserId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    issuedByAdminId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    reference: { type: DataTypes.STRING(80), allowNull: false, unique: true },
    idempotencyKey: { type: DataTypes.STRING(64), allowNull: false, unique: true },
    providerReference: { type: DataTypes.STRING(100), allowNull: true },
    providerResponse: { type: DataTypes.STRING(1000), allowNull: true },
    expiresAt: { type: DataTypes.DATE, allowNull: true },
    paidAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: 'bookings',
    indexes: [
      { fields: ['eventId', 'createdAt'] },
      { name: 'bookings_event_status_customer_search', fields: ['eventId', 'status', 'customerName'] },
      { name: 'bookings_event_status_phone_search', fields: ['eventId', 'status', 'phoneNumber'] },
      { fields: ['ticketTierId', 'status', 'expiresAt'] },
      { fields: ['guestId'] },
    ],
  }
);

module.exports = Booking;
