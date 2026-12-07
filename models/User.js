'use strict';
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const User = sequelize.define(
  'User',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    fullName: { type: DataTypes.STRING(120), allowNull: false },
    email: { type: DataTypes.STRING(160), allowNull: false, unique: true, validate: { isEmail: true } },
    phone: { type: DataTypes.STRING(20), allowNull: true },
    invitationContactName: { type: DataTypes.STRING(120), allowNull: true },
    invitationContactPhone: { type: DataTypes.STRING(15), allowNull: true },
    passwordHash: { type: DataTypes.STRING(100), allowNull: false },
    googleId: { type: DataTypes.STRING(80), allowNull: true, unique: true },
    signupMethod: { type: DataTypes.ENUM('PASSWORD', 'GOOGLE'), allowNull: false, defaultValue: 'PASSWORD' },
    lastSignInMethod: { type: DataTypes.ENUM('PASSWORD', 'GOOGLE'), allowNull: false, defaultValue: 'PASSWORD' },
    smsCredits: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 2 },
    whatsappCredits: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 2 },
  },
  { tableName: 'users' }
);

module.exports = User;
