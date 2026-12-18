'use strict';
const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const { Op, fn, col } = require('sequelize');
const { sequelize, AdminUser, AdminPasswordReset, User, Event, Guest, PackagePurchase } = require('../models');
const { formatDateTime, formatShortDateTime } = require('../utils/format');
const { deleteEvent } = require('../services/eventDeletionService');
const { isEventBusy } = require('./guestController');
const { packages } = require('../services/packageCatalog');
const { sanitizeEmail } = require('../utils/sanitizeInput');
const { getSmtpConfig, verifySmtpConnection, sendAdminPasswordResetEmail } = require('../services/passwordResetEmailService');
const { invitedCounts } = require('../services/invitationStatsService');

const PAGE_SIZE = 25;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

exports.showLogin = (req, res) => {
  if (req.session?.adminAuthenticated) return res.redirect('/admin');
  return res.render('login', {
    layoutMode: 'app',
    authMode: 'login',
    adminMode: true,
    title: 'Administrator sign in',
    error: null,
    email: '',
    success: req.query.reset === '1' ? 'Your administrator password has been reset. Sign in with your new password.' : null,
  });
};

exports.showForgotPassword = (req, res) =>
  res.render('forgot-password', {
    layoutMode: 'app',
    adminMode: true,
    title: 'Reset administrator password',
    error: null,
    success: null,
    email: '',
  });

exports.requestPasswordReset = async (req, res) => {
  const email = sanitizeEmail(req.body.email);
  const renderForm = (status, error, success) =>
    res.status(status).render('forgot-password', {
      layoutMode: 'app',
      adminMode: true,
      title: 'Reset administrator password',
      error,
      success,
      email,
    });
  if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 160) {
    return renderForm(422, 'Enter a valid email address.', null);
  }
  if (!getSmtpConfig()) {
    return renderForm(
      503,
      'Password reset is temporarily unavailable because email delivery is not configured. Please contact support.',
      null
    );
  }
  try {
    await verifySmtpConnection();
  } catch (error) {
    console.error(`[admin-auth] Password reset email service unavailable (code=${error.code || 'unknown'}, command=${error.command || 'unknown'}).`);
    return renderForm(
      503,
      'Email delivery is temporarily unavailable. Please try again later or contact support.',
      null
    );
  }

  await AdminPasswordReset.destroy({ where: { expiresAt: { [Op.lte]: new Date() } } });
  const admin = await AdminUser.findOne({ where: { email } });
  if (admin) {
    await AdminPasswordReset.destroy({ where: { adminUserId: admin.id } });
    const token = crypto.randomBytes(32).toString('base64url');
    const reset = await AdminPasswordReset.create({
      adminUserId: admin.id,
      tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
    });
    try {
      await sendAdminPasswordResetEmail(admin, token);
    } catch (error) {
      await reset.destroy();
      console.error(`[admin-auth] Password reset email delivery failed (code=${error.code || 'unknown'}, command=${error.command || 'unknown'}).`);
      return renderForm(
        503,
        'Email delivery is temporarily unavailable. Please try again later or contact support.',
        null
      );
    }
  }

  return renderForm(
    200,
    null,
    'If an administrator account exists for that email, a reset link has been sent. Check your inbox.'
  );
};

exports.showResetPassword = async (req, res) => {
  const token = String(req.query.token || '');
  const reset = /^[A-Za-z0-9_-]{43}$/.test(token)
    ? await AdminPasswordReset.findOne({
        where: {
          tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
          expiresAt: { [Op.gt]: new Date() },
        },
      })
    : null;
  return res.status(reset ? 200 : 400).render('reset-password', {
    layoutMode: 'app',
    adminMode: true,
    title: 'Reset administrator password',
    token: reset ? token : '',
    error: reset ? null : 'This password reset link is invalid or has expired. Request a new link to continue.',
  });
};

exports.resetPassword = async (req, res) => {
  const token = typeof req.body.token === 'string' ? req.body.token : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const confirmation = typeof req.body.confirmPassword === 'string' ? req.body.confirmPassword : '';
  const renderError = (status, error, preservedToken = token) =>
    res.status(status).render('reset-password', {
      layoutMode: 'app',
      adminMode: true,
      title: 'Reset administrator password',
      token: preservedToken,
      error,
    });
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return renderError(400, 'This password reset link is invalid or has expired. Request a new link to continue.', '');
  }
  if (password.length < 12) return renderError(422, 'Administrator passwords must be at least 12 characters.');
  if (password !== confirmation) return renderError(422, 'The passwords do not match.');

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const passwordHash = await bcrypt.hash(password, 12);
  const changed = await sequelize.transaction(async (transaction) => {
    const reset = await AdminPasswordReset.findOne({
      where: { tokenHash, expiresAt: { [Op.gt]: new Date() } },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!reset) return false;
    await AdminUser.update({ passwordHash }, { where: { id: reset.adminUserId }, transaction });
    await AdminPasswordReset.destroy({ where: { adminUserId: reset.adminUserId }, transaction });
    return true;
  });

  if (!changed) {
    return renderError(400, 'This password reset link is invalid or has expired. Request a new link to continue.', '');
  }
  return res.redirect('/admin/login?reset=1');
};

exports.login = async (req, res) => {
  const email = sanitizeEmail(req.body.email);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const admin = email ? await AdminUser.findOne({ where: { email } }) : null;
  const valid = admin
    ? await bcrypt.compare(password, admin.passwordHash)
    : await bcrypt.compare(password, '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidin');

  if (!admin || !valid) {
    return res.status(401).render('login', {
      layoutMode: 'app',
      authMode: 'login',
      adminMode: true,
      title: 'Administrator sign in',
      error: 'Incorrect administrator email or password.',
      email,
    });
  }

  await new Promise((resolve, reject) => {
    req.session.regenerate((err) => (err ? reject(err) : resolve()));
  });
  req.session.adminAuthenticated = true;
  req.session.adminId = admin.id;
  await new Promise((resolve, reject) => {
    req.session.save((err) => (err ? reject(err) : resolve()));
  });
  return res.redirect('/admin');
};

exports.logout = (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('sid');
    return res.redirect('/admin/login');
  });
};

exports.dashboard = async (req, res) => {
  if (req.session && !req.session.adminActionToken) req.session.adminActionToken = crypto.randomBytes(32).toString('hex');
  const parsedPage = Number.parseInt(req.query.page, 10);
  const requestedPage = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const [userCount, eventCount, guestCount, cardCount] = await Promise.all([
    User.count(),
    Event.count(),
    Guest.count(),
    Guest.count({ where: { generatedCardUrl: { [Op.ne]: null } } }),
  ]);
  const pageCount = Math.max(1, Math.ceil(userCount / PAGE_SIZE));
  const page = Math.min(requestedPage, pageCount);
  const users = await User.findAll({
    attributes: ['id', 'fullName', 'email', 'phone', 'smsCredits', 'whatsappCredits', 'signupMethod', 'lastSignInMethod', 'loginLockedUntil', 'loginPermanentlyLocked', 'createdAt'],
    order: [['createdAt', 'DESC'], ['id', 'DESC']],
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });

  const userIds = users.map((user) => user.id);
  const [events, packageRows] = await Promise.all([
    userIds.length ? Event.findAll({
        attributes: ['id', 'userId', 'category', 'eventName', 'eventDate', 'venue', 'venueAddress', 'status', 'accentColor', 'createdAt'],
        where: { userId: { [Op.in]: userIds } },
        order: [['eventDate', 'DESC'], ['id', 'DESC']],
      }) : [],
    userIds.length ? PackagePurchase.findAll({
      attributes: ['userId', 'packageCode', 'packageName', 'status', [fn('COUNT', col('id')), 'count']],
      where: { userId: { [Op.in]: userIds }, status: { [Op.in]: ['SUCCESS', 'GRANTED'] } },
      group: ['userId', 'packageCode', 'packageName', 'status'],
      order: [['packageName', 'ASC'], ['status', 'ASC']],
      raw: true,
    }) : [],
  ]);
  const packagesByUser = new Map(userIds.map((id) => [Number(id), []]));
  packageRows.forEach((row) => {
    packagesByUser.get(Number(row.userId)).push({
      code: row.packageCode, name: row.packageName, status: row.status, count: Number(row.count),
    });
  });
  const eventIds = events.map((event) => event.id);
  const groupedCount = (where = {}) =>
    eventIds.length
      ? Guest.findAll({
          attributes: ['eventId', [fn('COUNT', col('id')), 'count']],
          where: { eventId: { [Op.in]: eventIds }, ...where },
          group: ['eventId'],
          raw: true,
        })
      : [];
  const [guestRows, cardRows, attendedRows, invited] = await Promise.all([
    groupedCount(),
    groupedCount({ generatedCardUrl: { [Op.ne]: null } }),
    groupedCount({ attendanceStatus: 'ATTENDED' }),
    invitedCounts(eventIds),
  ]);
  const counts = new Map();
  for (const [rows, key] of [[guestRows, 'guests'], [cardRows, 'cards'], [attendedRows, 'attended']]) {
    rows.forEach((row) => {
      const eventId = Number(row.eventId);
      const item = counts.get(eventId) || { guests: 0, cards: 0, attended: 0 };
      item[key] = Number(row.count);
      counts.set(eventId, item);
    });
  }

  const eventsByUser = new Map(userIds.map((id) => [Number(id), []]));
  events.forEach((event) => {
    const stats = counts.get(Number(event.id)) || { guests: 0, cards: 0, attended: 0 };
    eventsByUser.get(Number(event.userId)).push({
      id: event.id,
      category: event.category,
      eventName: event.eventName,
      eventDate: formatDateTime(event.eventDate),
      venue: event.venue,
      venueAddress: event.venueAddress,
      status: event.status,
      accentColor: event.accentColor,
      createdAt: formatShortDateTime(event.createdAt),
      ...stats,
      invited: invited.get(Number(event.id)) || 0,
    });
  });

  const totalPages = Array.from({ length: pageCount }, (_, index) => index + 1);
  return res.render('admin-dashboard', {
    layoutMode: 'bare',
    title: 'Admin console',
    page,
    pageCount,
    totalPages,
    stats: { users: userCount, events: eventCount, guests: guestCount, cards: cardCount },
    users: users.map((user) => ({
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      smsCredits: user.smsCredits,
      whatsappCredits: user.whatsappCredits,
      signupMethod: user.signupMethod,
      lastSignInMethod: user.lastSignInMethod,
      loginLocked: Boolean(user.loginPermanentlyLocked || user.loginLockedUntil),
      loginPermanentlyLocked: Boolean(user.loginPermanentlyLocked),
      createdAt: formatShortDateTime(user.createdAt),
      purchasedPackages: packagesByUser.get(Number(user.id)) || [],
      events: eventsByUser.get(Number(user.id)) || [],
    })),
    packages,
    deleted: req.query.deleted === '1',
    unlocked: req.query.unlocked === '1',
    adminActionToken: req.session?.adminActionToken || '',
  });
};

exports.unlockUser = async (req, res) => {
  const expected = req.session?.adminActionToken;
  const supplied = typeof req.body.token === 'string' ? req.body.token : '';
  if (!/^[a-f0-9]{64}$/.test(expected || '') || !/^[a-f0-9]{64}$/.test(supplied) ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return res.status(403).render('error', { title: 'Unable to continue', message: 'Your request could not be verified. Reload the admin page and try again.' });
  }
  const id = Number(req.params.userId);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(404).render('error', { errorStatus: 404, title: 'Not found', message: 'Account not found.' });
  }
  const found = await sequelize.transaction(async (transaction) => {
    const user = await User.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user) return false;
    await user.update({ failedLoginCount: 0, loginLockedUntil: null, loginPermanentlyLocked: false }, { transaction });
    return true;
  });
  if (!found) return res.status(404).render('error', { errorStatus: 404, title: 'Not found', message: 'Account not found.' });
  const page = Number.parseInt(req.body.page, 10);
  return res.redirect(`/admin?page=${Number.isSafeInteger(page) && page > 0 ? page : 1}&unlocked=1`);
};

async function findEventForDeletion(req, res) {
  const id = Number(req.params.eventId);
  if (!Number.isInteger(id) || id < 1) {
    res.status(404).render('error', { errorStatus: 404, layoutMode: 'bare', title: 'Not found', message: 'That event could not be found.' });
    return null;
  }
  const event = await Event.findByPk(id, { include: [{ model: User, attributes: ['id', 'fullName', 'email'] }] });
  if (!event) {
    res.status(404).render('error', { errorStatus: 404, layoutMode: 'bare', title: 'Not found', message: 'That event could not be found.' });
    return null;
  }
  return event;
}

exports.confirmEventDeletion = async (req, res) => {
  const event = await findEventForDeletion(req, res);
  if (!event) return;
  const [guests, cards] = await Promise.all([
    Guest.count({ where: { eventId: event.id } }),
    Guest.count({ where: { eventId: event.id, generatedCardUrl: { [Op.ne]: null } } }),
  ]);
  const page = Number.parseInt(req.query.page, 10);
  return res.render('admin-event-delete', {
    layoutMode: 'bare',
    title: 'Confirm event deletion',
    event: {
      id: event.id,
      eventName: event.eventName,
      category: event.category,
      ownerName: event.User.fullName,
      ownerEmail: event.User.email,
      eventDate: formatDateTime(event.eventDate),
      venue: event.venue,
      venueAddress: event.venueAddress,
      guests,
      cards,
    },
    page: Number.isInteger(page) && page > 0 ? page : 1,
  });
};

exports.deleteEvent = async (req, res) => {
  const event = await findEventForDeletion(req, res);
  if (!event) return;
  if (await isEventBusy(event.id)) {
    return res.status(409).render('error', {
      layoutMode: 'bare',
      title: 'Event is busy',
      message: 'Wait for the current card or message job to finish before deleting this event.',
    });
  }
  await deleteEvent(event);
  const parsedPage = Number.parseInt(req.body.page, 10);
  const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  return res.redirect(`/admin?page=${page}&deleted=1`);
};
