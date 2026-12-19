'use strict';
require('dotenv').config();
const { DataTypes } = require('sequelize');
const { sequelize } = require('../models');
const CardTemplate = require('../models/CardTemplate');

async function migrateTicketCategories() {
  if (sequelize.getDialect() !== 'mysql') {
    throw new Error('Ticket category migration requires a MySQL or MariaDB database.');
  }
  const query = sequelize.getQueryInterface();
  const categories = CardTemplate.CATEGORIES;
  const previous = categories.filter((category) => !['education', 'business'].includes(category));
  const validTypes = [
    previous,
    [...previous, 'education'],
    [...previous, 'business'],
    categories,
  ].map((values) => `enum(${values.map((value) => `'${value}'`).join(',')})`);

  const tables = ['events', 'card_templates'];
  const needsUpdate = [];
  for (const table of tables) {
    const columns = await query.describeTable(table);
    const column = columns.category;
    const type = String(column?.type || '').toLowerCase().replace(/\s+/g, '');
    if (!column || column.allowNull !== false || !validTypes.includes(type) || column.defaultValue != null) {
      throw new Error(`Unexpected ${table}.category definition; inspect it before migrating ticket categories.`);
    }
    if (type !== validTypes[3]) needsUpdate.push(table);
  }
  for (const table of needsUpdate) {
    await query.changeColumn(table, 'category', { type: DataTypes.ENUM(...categories), allowNull: false });
  }
}

if (require.main === module) {
  (async () => {
    try {
      await sequelize.authenticate();
      await migrateTicketCategories();
      console.log('Educational and business ticket categories are ready.');
    } catch (error) {
      console.error('Ticket category migration failed:', error.message);
      process.exitCode = 1;
    } finally {
      await sequelize.close();
    }
  })();
}

module.exports = { migrateTicketCategories };
