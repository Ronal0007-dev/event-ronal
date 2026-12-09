'use strict';
/**
 * One-off schema upgrade for databases created by an earlier version
 * Apply model changes (including saved canvas designs, admin password reset tokens, the durable message queue, wedding and graduation details, structured venue addresses, bilingual family invitation wording, per-element card typography and rose-corner
 * preferences, invitation contacts, event/guest card preferences, Google
 * sign-in fields, payments, and card templates).
 * Back up your database first, then:   npm run migrate
 */
require('dotenv').config();
const { sequelize } = require('../models');
const { seedTemplates } = require('./seedTemplates');

(async () => {
  await sequelize.authenticate();
  await sequelize.sync({ alter: true });
  await seedTemplates();
  console.log('Migration finished.');
  await sequelize.close();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
