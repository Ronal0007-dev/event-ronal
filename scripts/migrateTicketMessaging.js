'use strict';
require('dotenv').config();
const { DataTypes } = require('sequelize');
const { sequelize } = require('../models');

async function migrateTicketMessaging() {
  const query = sequelize.getQueryInterface();
  const bookings = await query.describeTable('bookings');
  const jobs = await query.describeTable('message_jobs');
  const kindType = String(jobs.kind?.type || '').replace(/\s+/g, '').toUpperCase();
  const oldKind = "ENUM('INVITATION','THANK_YOU')";
  const newKind = "ENUM('INVITATION','THANK_YOU','TICKET')";
  if (kindType !== oldKind && kindType !== newKind) {
    throw new Error('Unexpected message_jobs.kind definition; inspect it before migrating ticket messaging.');
  }
  if (bookings.whatsappNumber && !/^VARCHAR\(15\)$/i.test(bookings.whatsappNumber.type)) {
    throw new Error('Unexpected bookings.whatsappNumber definition; inspect it before migrating ticket messaging.');
  }
  if (kindType === oldKind) {
    await query.changeColumn('message_jobs', 'kind', {
      type: DataTypes.ENUM('INVITATION', 'THANK_YOU', 'TICKET'),
      allowNull: false,
    });
  }
  if (!bookings.whatsappNumber) {
    await query.addColumn('bookings', 'whatsappNumber', { type: DataTypes.STRING(15), allowNull: true });
  }
}

if (require.main === module) {
  (async () => {
    try {
      await sequelize.authenticate();
      await migrateTicketMessaging();
      console.log('Ticket messaging schema is ready.');
    } catch (error) {
      console.error('Ticket messaging migration failed:', error.message);
      process.exitCode = 1;
    } finally {
      await sequelize.close();
    }
  })();
}

module.exports = { migrateTicketMessaging };
