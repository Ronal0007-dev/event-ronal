'use strict';
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const DELIVERY_STATUSES = ['NOT_SENT', 'PENDING', 'SENT', 'FAILED'];

const Guest = sequelize.define(
  'Guest',
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
    eventId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    guestName: { type: DataTypes.STRING(255), allowNull: false },
    honorific: { type: DataTypes.ENUM('Mr', 'Ms', 'Dr.', 'Prof.', 'Mr&Mrs'), allowNull: true },
    phoneNumber: { type: DataTypes.STRING(15), allowNull: false }, // normalised: 255XXXXXXXXX
    cardType: { type: DataTypes.ENUM('Single', 'Double'), allowNull: false, defaultValue: 'Single' },
    qrToken: { type: DataTypes.STRING(64), allowNull: false, unique: true },
    generatedCardUrl: { type: DataTypes.STRING(255), allowNull: true },
    smsStatus: { type: DataTypes.ENUM(...DELIVERY_STATUSES), allowNull: false, defaultValue: 'NOT_SENT' },
    whatsappStatus: { type: DataTypes.ENUM(...DELIVERY_STATUSES), allowNull: false, defaultValue: 'NOT_SENT' },
    attendanceStatus: { type: DataTypes.ENUM('INVITED', 'ATTENDED'), allowNull: false, defaultValue: 'INVITED' },
    checkedInAt: { type: DataTypes.DATE, allowNull: true },
    // Retained so schema migrations do not erase previous RSVP data.
    rsvpStatus: { type: DataTypes.ENUM('PENDING', 'ATTENDING', 'DECLINED'), allowNull: false, defaultValue: 'PENDING' },
    rsvpRespondedAt: { type: DataTypes.DATE(3), allowNull: true },
  },
  {
    tableName: 'guests',
    indexes: [
      { fields: ['eventId', 'id'] },
      { fields: ['eventId', 'guestName', 'id'] },
      { fields: ['eventId', 'phoneNumber'] },
      { fields: ['eventId', 'attendanceStatus', 'id'] },
    ],
  }
);

module.exports = Guest;
