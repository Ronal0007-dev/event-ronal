'use strict';
/**
 * One-off schema upgrade for databases created by an earlier version
 * Apply model changes (including BIGINT column widening, saved canvas designs,
 * admin password reset tokens, the durable message queue, wedding and graduation
 * details, structured venue addresses, bilingual family invitation wording, per-element card typography and rose-corner
 * preferences, invitation contacts, event/guest card preferences, Google
 * sign-in fields, payments, booking event categories, ticket tiers, and bookings).
 * Back up your database first, then:   npm run migrate
 */
require('dotenv').config();
const { DataTypes } = require('sequelize');
const { sequelize } = require('../models');
const { seedTemplates } = require('./seedTemplates');
const { migrateEmailConfirmation } = require('./migrateEmailConfirmation');
const { migrateLoginLockout } = require('./migrateLoginLockout');

const MODEL_TABLES = [
  'admin_password_resets',
  'admin_users',
  'bookings',
  'card_templates',
  'delivery_logs',
  'events',
  'guests',
  'message_jobs',
  'package_purchases',
  'password_resets',
  'users',
  'ticket_tiers',
];

async function dropModelForeignKeys() {
  if (sequelize.getDialect() !== 'mysql') return;

  const [constraints] = await sequelize.query(
    `SELECT TABLE_NAME AS tableName, CONSTRAINT_NAME AS constraintName, REFERENCED_TABLE_NAME AS referencedTable
     FROM information_schema.KEY_COLUMN_USAGE
     WHERE CONSTRAINT_SCHEMA = DATABASE()
       AND REFERENCED_TABLE_NAME IS NOT NULL
       AND (TABLE_NAME IN (:tables) OR REFERENCED_TABLE_NAME IN (:tables))
     GROUP BY TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME`,
    { replacements: { tables: MODEL_TABLES } }
  );
  const modelTables = new Set(MODEL_TABLES);
  const externalConstraints = constraints.filter(
    ({ tableName, referencedTable }) => !modelTables.has(tableName) || !modelTables.has(referencedTable)
  );
  if (externalConstraints.length) {
    throw new Error(
      `BIGINT migration found foreign keys to non-application tables: ${externalConstraints.map(({ tableName, constraintName }) => `${tableName}.${constraintName}`).join(', ')}. Migrate those related tables first.`
    );
  }

  for (const { tableName, constraintName } of constraints) {
    await sequelize.getQueryInterface().removeConstraint(tableName, constraintName);
  }
}

async function widenPrimaryKeys() {
  if (sequelize.getDialect() !== 'mysql') return;

  // Sequelize's alter sync skips primary-key columns, so widen them before new foreign keys are created.
  const [columns] = await sequelize.query(
    `SELECT TABLE_NAME AS tableName, COLUMN_TYPE AS columnType
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME IN (:tables)
       AND COLUMN_NAME = 'id'`,
    { replacements: { tables: MODEL_TABLES } }
  );
  const queryInterface = sequelize.getQueryInterface();
  for (const { tableName, columnType } of columns) {
    if (/^bigint(?:\(\d+\))? unsigned$/i.test(columnType)) continue;
    await queryInterface.changeColumn(tableName, 'id', {
      type: DataTypes.BIGINT.UNSIGNED,
      allowNull: false,
      autoIncrement: true,
    });
  }
}

function normalizeColumnType(type) {
  return String(type || '').toLowerCase().replace(/\(\d+\)/g, '').replace(/\s+/g, ' ').trim();
}

async function widenForeignKeyColumns() {
  if (sequelize.getDialect() !== 'mysql') return;

  const [columns] = await sequelize.query(
    `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName, COLUMN_TYPE AS columnType
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME IN (:tables)`,
    { replacements: { tables: MODEL_TABLES } }
  );
  const existingTypes = new Map(columns.map((column) => [`${column.tableName}.${column.columnName}`, column.columnType]));
  const queryInterface = sequelize.getQueryInterface();

  for (const model of Object.values(sequelize.models)) {
    const table = model.getTableName();
    const tableName = typeof table === 'string' ? table : table.tableName;
    for (const [attributeName, attribute] of Object.entries(model.rawAttributes)) {
      if (!attribute.references || attribute.type.key !== 'BIGINT') continue;
      const columnName = attribute.field || attributeName;
      const currentType = existingTypes.get(`${tableName}.${columnName}`);
      if (!currentType || normalizeColumnType(currentType) === normalizeColumnType(attribute.type.toString())) continue;

      const definition = {
        type: attribute.type,
        allowNull: attribute.allowNull !== false,
      };
      if (attribute.defaultValue !== undefined) definition.defaultValue = attribute.defaultValue;
      if (attribute.autoIncrement) definition.autoIncrement = true;
      await queryInterface.changeColumn(tableName, columnName, definition);
    }
  }
}

async function migrate() {
  try {
    await sequelize.authenticate();
    const tables = await sequelize.getQueryInterface().showAllTables();
    if (tables.some((table) => (typeof table === 'string' ? table : table.tableName) === 'users')) {
      await migrateEmailConfirmation();
      await migrateLoginLockout();
    }
    await dropModelForeignKeys();
    await widenPrimaryKeys();
    await widenForeignKeyColumns();
    await sequelize.sync({ alter: true });
    await seedTemplates();
    console.log('Migration finished. Integer columns and related keys now use BIGINT.');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
}

if (require.main === module) {
  migrate();
}

module.exports = { dropModelForeignKeys, widenPrimaryKeys, widenForeignKeyColumns, migrate };
