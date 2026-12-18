'use strict';
const { Event, User } = require('../models');

const wantsJson = (req) => /^\/api(?:\/|\?|$)/.test(req.originalUrl) || req.xhr || (req.get('accept') || '').includes('application/json');

async function validUserSession(req) {
  if (!req.session?.userId) return false;
  const user = await User.findByPk(req.session.userId, { attributes: ['id', 'authVersion', 'loginPermanentlyLocked'] });
  const valid = Boolean(user && !user.loginPermanentlyLocked && Number(user.authVersion) === Number(req.session.authVersion || 0));
  if (!valid) {
    delete req.session.userId;
    delete req.session.authVersion;
  }
  return valid;
}

async function requireAuth(req, res, next) {
  if (await validUserSession(req)) return next();
  if (wantsJson(req)) return res.status(401).json({ ok: false, message: 'Please sign in again.' });
  return res.redirect('/login');
}

async function requireUserOrAdmin(req, res, next) {
  if (req.session?.adminAuthenticated || await validUserSession(req)) return next();
  if (wantsJson(req)) return res.status(401).json({ ok: false, message: 'Please sign in again.' });
  return res.redirect('/login');
}

async function redirectIfAuthed(req, res, next) {
  if (await validUserSession(req)) return res.redirect('/dashboard');
  return next();
}

/** Organizers can access their own events; authenticated admins can manage any event. */
async function loadAccessibleEvent(req, res, next) {
  const id = Number(req.params.eventId || req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return notFound(req, res);
  const where = req.session?.adminAuthenticated ? { id } : { id, userId: req.session.userId };
  const event = await Event.findOne({ where, include: [{ association: 'template' }] });
  if (!event) return notFound(req, res);
  req.event = event;
  return next();
}

function notFound(req, res) {
  if (wantsJson(req)) return res.status(404).json({ ok: false, message: 'Event not found.' });
  return res.status(404).render('error', { errorStatus: 404, title: 'Event not found', message: 'That event could not be found.' });
}

module.exports = { requireAuth, requireUserOrAdmin, redirectIfAuthed, loadAccessibleEvent, wantsJson };
