'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sequelize } = require('../models');
const { widenPrimaryKeys, widenForeignKeyColumns } = require('../scripts/migrate');

test('migration widens existing parent IDs before creating dependent booking tables', async (t) => {
  t.mock.method(sequelize, 'getDialect', () => 'mysql');
  t.mock.method(sequelize, 'query', async () => [[
    { tableName: 'events', columnType: 'int(10) unsigned' },
    { tableName: 'users', columnType: 'bigint(20) unsigned' },
  ], {}]);
  const queryInterface = sequelize.getQueryInterface();
  const changes = [];
  t.mock.method(queryInterface, 'changeColumn', async (table, column, definition) => {
    changes.push({ table, column, definition });
  });
  await widenPrimaryKeys();

  assert.equal(changes.length, 1);
  assert.equal(changes[0].table, 'events');
  assert.equal(changes[0].column, 'id');
  assert.equal(changes[0].definition.type.key, 'BIGINT');
  assert.equal(changes[0].definition.allowNull, false);
  assert.equal(changes[0].definition.autoIncrement, true);
});

test('migration widens referenced columns before re-adding MySQL foreign keys', async (t) => {
  t.mock.method(sequelize, 'getDialect', () => 'mysql');
  t.mock.method(sequelize, 'query', async () => [[
    { tableName: 'admin_password_resets', columnName: 'adminUserId', columnType: 'int(10) unsigned' },
  ], {}]);
  const queryInterface = sequelize.getQueryInterface();
  const changes = [];
  t.mock.method(queryInterface, 'changeColumn', async (table, column, definition) => {
    changes.push({ table, column, definition });
  });

  await widenForeignKeyColumns();

  const change = changes.find((item) => item.table === 'admin_password_resets' && item.column === 'adminUserId');
  assert.ok(change);
  assert.equal(change.definition.type.key, 'BIGINT');
  assert.equal(change.definition.type.toString(), 'BIGINT UNSIGNED');
  assert.equal(change.definition.allowNull, false);
  assert.equal(change.definition.references, undefined);
});
