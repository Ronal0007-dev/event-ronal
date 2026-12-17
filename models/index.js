'use strict';
const sequelize = require('../config/database');
const User = require('./User');
const AdminUser = require('./AdminUser');
const AdminPasswordReset = require('./AdminPasswordReset');
const PasswordReset = require('./PasswordReset');
const CardTemplate = require('./CardTemplate');
const Event = require('./Event');
const Guest = require('./Guest');
const DeliveryLog = require('./DeliveryLog');
const MessageJob = require('./MessageJob');
const PackagePurchase = require('./PackagePurchase');
const TicketTier = require('./TicketTier');
const Booking = require('./Booking');

// User 1 - * Event
User.hasMany(Event, { foreignKey: 'userId', onDelete: 'CASCADE' });
Event.belongsTo(User, { foreignKey: 'userId' });
User.hasMany(PasswordReset, { foreignKey: 'userId', onDelete: 'CASCADE' });
PasswordReset.belongsTo(User, { foreignKey: 'userId' });
User.hasMany(PackagePurchase, { foreignKey: 'userId', onDelete: 'CASCADE' });
PackagePurchase.belongsTo(User, { foreignKey: 'userId' });
AdminUser.hasMany(AdminPasswordReset, { foreignKey: 'adminUserId', onDelete: 'CASCADE' });
AdminPasswordReset.belongsTo(AdminUser, { foreignKey: 'adminUserId' });

// CardTemplate 1 - * Event
CardTemplate.hasMany(Event, { foreignKey: 'templateId', onDelete: 'SET NULL' });
Event.belongsTo(CardTemplate, { foreignKey: 'templateId', as: 'template' });
Event.hasMany(TicketTier, { foreignKey: 'eventId', as: 'ticketTiers', onDelete: 'CASCADE' });
TicketTier.belongsTo(Event, { foreignKey: 'eventId', as: 'event' });
Event.hasMany(Booking, { foreignKey: 'eventId', as: 'bookings', onDelete: 'CASCADE' });
Booking.belongsTo(Event, { foreignKey: 'eventId', as: 'event' });
TicketTier.hasMany(Booking, { foreignKey: 'ticketTierId', as: 'bookings', onDelete: 'RESTRICT' });
Booking.belongsTo(TicketTier, { foreignKey: 'ticketTierId', as: 'ticketTier' });
Guest.hasMany(Booking, { foreignKey: 'guestId', as: 'bookings', onDelete: 'SET NULL' });
Booking.belongsTo(Guest, { foreignKey: 'guestId', as: 'guest' });

// Event 1 - * Guest
Event.hasMany(Guest, { foreignKey: 'eventId', as: 'guests', onDelete: 'CASCADE' });
Guest.belongsTo(Event, { foreignKey: 'eventId', as: 'event' });

// Guest 1 - * DeliveryLog, Event 1 - * DeliveryLog
Guest.hasMany(DeliveryLog, { foreignKey: 'guestId', as: 'logs', onDelete: 'CASCADE' });
DeliveryLog.belongsTo(Guest, { foreignKey: 'guestId' });
Event.hasMany(DeliveryLog, { foreignKey: 'eventId', onDelete: 'CASCADE' });
DeliveryLog.belongsTo(Event, { foreignKey: 'eventId' });

module.exports = { sequelize, User, AdminUser, AdminPasswordReset, PasswordReset, CardTemplate, Event, Guest, DeliveryLog, MessageJob, PackagePurchase, TicketTier, Booking };
