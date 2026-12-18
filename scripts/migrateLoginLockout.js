'use strict';
require('dotenv').config();
const { DataTypes } = require('sequelize');
const { sequelize } = require('../models');

async function migrateLoginLockout() {
  const query = sequelize.getQueryInterface();
  const columns = await query.describeTable('users');
  const definitions = {
    failedLoginCount: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    loginLockedUntil: { type: DataTypes.DATE, allowNull: true },
    loginPermanentlyLocked: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    authVersion: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  };
  const expectedTypes = {
    failedLoginCount: /^INT(?:EGER)?(?:\(\d+\))? UNSIGNED$/i,
    loginLockedUntil: /^DATETIME(?:\(\d+\))?$/i,
    loginPermanentlyLocked: /^(?:TINYINT(?:\(1\))?|BOOLEAN)$/i,
    authVersion: /^INT(?:EGER)?(?:\(\d+\))? UNSIGNED$/i,
  };
  for (const [name, definition] of Object.entries(definitions)) {
    if (columns[name] && (!expectedTypes[name].test(columns[name].type) || columns[name].allowNull !== definition.allowNull)) {
      throw new Error(`Unexpected users.${name} definition; inspect it before migrating.`);
    }
    if (columns[name] && definition.defaultValue !== undefined &&
        (columns[name].defaultValue == null || Number(columns[name].defaultValue) !== Number(definition.defaultValue))) {
      throw new Error(`Unexpected users.${name} default; inspect it before migrating.`);
    }
  }
  for (const [name, definition] of Object.entries(definitions)) {
    if (!columns[name]) await query.addColumn('users', name, definition);
  }
}

if (require.main === module) {
  (async () => {
    try {
      await sequelize.authenticate();
      await migrateLoginLockout();
      console.log('Login lockout schema is ready.');
    } catch (error) {
      console.error('Login lockout migration failed:', error.message);
      process.exitCode = 1;
    } finally {
      await sequelize.close();
    }
  })();
}

module.exports = { migrateLoginLockout };
