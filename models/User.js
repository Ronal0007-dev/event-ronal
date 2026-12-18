'use strict';
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const User = sequelize.define(
  'User',
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
    fullName: { type: DataTypes.STRING(120), allowNull: false },
    email: { type: DataTypes.STRING(160), allowNull: false, unique: true, validate: { isEmail: true } },
    phone: { type: DataTypes.STRING(20), allowNull: true },
    invitationContactName: { type: DataTypes.STRING(120), allowNull: true },
    invitationContactPhone: { type: DataTypes.STRING(15), allowNull: true },
    passwordHash: { type: DataTypes.STRING(100), allowNull: false },
    emailVerified: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    emailVerificationTokenHash: { type: DataTypes.STRING(64), allowNull: true },
    emailVerificationExpiresAt: { type: DataTypes.DATE, allowNull: true },
    registrationNoticePending: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    failedLoginCount: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    loginLockedUntil: { type: DataTypes.DATE, allowNull: true },
    loginPermanentlyLocked: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    authVersion: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    googleId: { type: DataTypes.STRING(80), allowNull: true, unique: true },
    signupMethod: { type: DataTypes.ENUM('PASSWORD', 'GOOGLE'), allowNull: false, defaultValue: 'PASSWORD' },
    lastSignInMethod: { type: DataTypes.ENUM('PASSWORD', 'GOOGLE'), allowNull: false, defaultValue: 'PASSWORD' },
    smsCredits: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 2 },
    whatsappCredits: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 2 },
  },
  {
    tableName: 'users',
    indexes: [{ name: 'users_email_verification_token_hash_unique', unique: true, fields: ['emailVerificationTokenHash'] }],
  }
);

module.exports = User;
