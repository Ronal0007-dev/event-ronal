'use strict';
require('dotenv').config();
const { DataTypes } = require('sequelize');
const { sequelize } = require('../models');

async function migrateEmailConfirmation() {
  const query = sequelize.getQueryInterface();
  const columns = await query.describeTable('users');
  const definitions = {
    emailVerified: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    emailVerificationTokenHash: { type: DataTypes.STRING(64), allowNull: true },
    emailVerificationExpiresAt: { type: DataTypes.DATE, allowNull: true },
    registrationNoticePending: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  };
  const expectedTypes = {
    emailVerified: /^(?:TINYINT(?:\(1\))?|BOOLEAN)$/i,
    emailVerificationTokenHash: /^VARCHAR\(64\)$/i,
    emailVerificationExpiresAt: /^DATETIME(?:\(\d+\))?$/i,
    registrationNoticePending: /^(?:TINYINT(?:\(1\))?|BOOLEAN)$/i,
  };
  for (const [name, definition] of Object.entries(definitions)) {
    if (columns[name] && (!expectedTypes[name].test(columns[name].type) || columns[name].allowNull !== definition.allowNull)) {
      throw new Error(`Unexpected users.${name} definition; inspect it before migrating.`);
    }
  }
  for (const [name, definition] of Object.entries(definitions)) {
    if (!columns[name]) {
      await query.addColumn('users', name, name === 'emailVerified' ? { ...definition, defaultValue: true } : definition);
    }
  }
  const verifiedDefault = columns.emailVerified?.defaultValue;
  if (!columns.emailVerified || verifiedDefault === true || verifiedDefault === 1 || verifiedDefault === '1') {
    await query.changeColumn('users', 'emailVerified', definitions.emailVerified);
  } else if (verifiedDefault !== false && verifiedDefault !== 0 && verifiedDefault !== '0') {
    throw new Error('Unexpected users.emailVerified default; inspect it before migrating.');
  }
  const indexes = await query.showIndex('users');
  const existing = indexes.find((index) => index.name === 'users_email_verification_token_hash_unique');
  if (existing && (!existing.unique || existing.fields.length !== 1 || existing.fields[0].attribute !== 'emailVerificationTokenHash')) {
    throw new Error('Unexpected email verification index; inspect the users table before migrating.');
  }
  if (!existing) {
    await query.addIndex('users', ['emailVerificationTokenHash'], {
      name: 'users_email_verification_token_hash_unique',
      unique: true,
    });
  }
}

if (require.main === module) {
  (async () => {
    try {
      await sequelize.authenticate();
      await migrateEmailConfirmation();
      console.log('Email confirmation schema is ready.');
    } catch (error) {
      console.error('Email confirmation migration failed:', error.message);
      process.exitCode = 1;
    } finally {
      await sequelize.close();
    }
  })();
}

module.exports = { migrateEmailConfirmation };
