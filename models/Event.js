'use strict';
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');
const CardTemplate = require('./CardTemplate');

const Event = sequelize.define(
  'Event',
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
    userId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    templateId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    category: { type: DataTypes.ENUM(...CardTemplate.CATEGORIES), allowNull: false },
    publicBookingToken: { type: DataTypes.STRING(64), allowNull: true, unique: true },
    eventName: { type: DataTypes.STRING(160), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: true },
    bookingDetails: {
      type: DataTypes.JSON,
      allowNull: true,
      // MariaDB stores JSON as text and mysql2 returns it unparsed.
      get() {
        const value = this.getDataValue('bookingDetails');
        if (typeof value !== 'string') return value;
        try {
          return JSON.parse(value);
        } catch (_) {
          return null;
        }
      },
    },
    familyDescription: { type: DataTypes.STRING(500), allowNull: true },
    familyDescriptionEn: { type: DataTypes.STRING(500), allowNull: true },
    familyDescriptionSw: { type: DataTypes.STRING(500), allowNull: true },
    brideName: { type: DataTypes.STRING(120), allowNull: true },
    groomName: { type: DataTypes.STRING(120), allowNull: true },
    graduateName: { type: DataTypes.STRING(120), allowNull: true },
    graduationYear: { type: DataTypes.BIGINT, allowNull: true },
    graduationMessage: { type: DataTypes.STRING(255), allowNull: true },
    graduationClosing: { type: DataTypes.STRING(160), allowNull: true },
    hostFamily: { type: DataTypes.STRING(180), allowNull: true },
    receptionDetails: { type: DataTypes.STRING(255), allowNull: true },
    rsvpDetails: { type: DataTypes.STRING(255), allowNull: true },
    eventDate: { type: DataTypes.DATE, allowNull: false },
    venue: { type: DataTypes.STRING(255), allowNull: false },
    venueAddress: { type: DataTypes.STRING(255), allowNull: true },
    mapsLink: { type: DataTypes.STRING(500), allowNull: true },
    // Colour chosen by the organiser; every template design re-tints from it
    accentColor: { type: DataTypes.STRING(7), allowNull: false, defaultValue: '#e4572e' },
    dressCodeColor1: { type: DataTypes.STRING(7), allowNull: true },
    dressCodeColor2: { type: DataTypes.STRING(7), allowNull: true },
    cardLanguage: { type: DataTypes.ENUM('en', 'sw'), allowNull: false, defaultValue: 'sw' },
    roseCorners: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    typeface: { type: DataTypes.ENUM('editorial', 'modern', 'classic'), allowNull: false, defaultValue: 'editorial' },
    textAlignment: { type: DataTypes.ENUM('left', 'center', 'right'), allowNull: false, defaultValue: 'center' },
    textScale: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 100 },
    textPosition: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
    letterSpacing: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
    typographySettings: { type: DataTypes.JSON, allowNull: true },
    canvasDesign: {
      type: DataTypes.JSON,
      allowNull: true,
      get() {
        const value = this.getDataValue('canvasDesign');
        if (typeof value !== 'string') return value;
        try {
          return JSON.parse(value);
        } catch (error) {
          throw new Error('Saved canvas design contains invalid JSON.', { cause: error });
        }
      },
    },
    customBackgroundUrl: { type: DataTypes.STRING(255), allowNull: true },
    personalLogoUrl: { type: DataTypes.STRING(255), allowNull: true },
    status: { type: DataTypes.ENUM('DRAFT', 'ACTIVE', 'COMPLETED'), allowNull: false, defaultValue: 'ACTIVE' },
  },
  { tableName: 'events' }
);

module.exports = Event;
