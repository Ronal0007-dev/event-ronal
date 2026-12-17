'use strict';
require('dotenv').config();
const { DataTypes } = require('sequelize');
const { sequelize } = require('../models');

const COLUMNS = [['bookings', 'customerName'], ['guests', 'guestName']];

async function migrateNameLength() {
  const query = sequelize.getQueryInterface();
  for (const [table, column] of COLUMNS) {
    const description = (await query.describeTable(table))[column];
    if (!description) throw new Error(`Missing ${table}.${column}; inspect the schema before migrating.`);
    const match = /^VARCHAR\((\d+)\)/i.exec(description.type);
    if (!match) throw new Error(`Unexpected ${table}.${column} type ${description.type}.`);
    if (Number(match[1]) < 255) {
      await query.changeColumn(table, column, { type: DataTypes.STRING(255), allowNull: false });
    }
  }
}

if (require.main === module) {
  (async () => {
    try {
      await sequelize.authenticate();
      await migrateNameLength();
      console.log('Name columns are ready.');
    } catch (error) {
      console.error('Name length migration failed:', error.message);
      process.exitCode = 1;
    } finally {
      await sequelize.close();
    }
  })();
}

module.exports = { migrateNameLength };
