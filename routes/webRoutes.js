'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const { requireAuth, requireUserOrAdmin, redirectIfAuthed, loadAccessibleEvent } = require('../middleware/auth');
const auth = require('../controllers/authController');
const admin = require('../controllers/adminController');
const { requireAdmin, redirectIfAdmin } = require('../middleware/adminAuth');
const events = require('../controllers/eventController');
const checkin = require('../controllers/checkinController');
const contact = require('../controllers/contactController');
const bookings = require('../controllers/bookingController');

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).render('error', { title: 'Too many attempts', message: 'Too many attempts. Please wait a few minutes and try again.' }),
});
const passwordResetRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).render('forgot-password', {
      title: 'Reset your password',
      error: 'Too many reset requests. Please try again in an hour.',
      success: null,
      email: String(req.body.email || ''),
    }),
});
const confirmationResendLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).render('resend-confirmation', {
    title: 'Resend confirmation', email: '', error: 'Too many requests. Please try again in an hour.', success: null,
  }),
});
const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).render('reset-password', {
      title: 'Choose a new password',
      token: '',
      error: 'Too many password reset attempts. Request a new link and try again later.',
    }),
});
const adminPasswordResetRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).render('forgot-password', {
      layoutMode: 'app',
      adminMode: true,
      title: 'Reset administrator password',
      error: 'Too many reset requests. Please try again in an hour.',
      success: null,
      email: String(req.body.email || ''),
    }),
});
const adminPasswordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) =>
    res.status(429).render('reset-password', {
      layoutMode: 'app',
      adminMode: true,
      title: 'Reset administrator password',
      token: '',
      error: 'Too many password reset attempts. Request a new link and try again later.',
    }),
});
const contactFormLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) =>
    res.status(429).json({ ok: false, message: 'Too many contact submissions. Please try again in an hour.' }),
});
const publicBookingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) =>
    res.status(429).json({ ok: false, message: 'Too many booking attempts. Please wait a few minutes and try again.' }),
});
const ticketPreviewLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});
const bookingStatusLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { ok: false, message: 'Too many requests. Please wait a moment and try again.' },
});

router.get('/', events.landing);
router.get('/discover', events.discover);
router.post('/contact', contactFormLimiter, contact.submit);
router.get('/template-preview/:key', events.previewDesign);
router.get('/ticket-preview/:design', ticketPreviewLimiter, bookings.previewTicket);
router.get('/e/:slug', bookings.showPublicBooking);
router.get('/book/:token', bookings.showPublicBooking);
router.post('/book/:token/reservations', publicBookingLimiter, bookings.reserve);
router.get('/booking/status/:reference', bookingStatusLimiter, bookings.status);

// Auth
router.get('/login', redirectIfAuthed, auth.showLogin);
router.post('/login', authLimiter, auth.login);
router.get('/register', redirectIfAuthed, auth.showRegister);
router.post('/register', authLimiter, auth.register);
router.get('/resend-confirmation', auth.showResendConfirmation);
router.post('/resend-confirmation', confirmationResendLimiter, auth.resendConfirmation);
router.use('/confirm-email', (_req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  next();
});
router.get('/confirm-email', authLimiter, auth.showConfirmEmail);
router.post('/confirm-email', authLimiter, auth.confirmEmail);
router.get('/auth/google', auth.startGoogleAuth);
router.get('/auth/google/callback', auth.googleAuthCallback);
router.get('/forgot-password', auth.showForgotPassword);
router.post('/forgot-password', passwordResetRequestLimiter, auth.requestPasswordReset);
router.get('/reset-password', (req, res, next) => {
  res.set('Referrer-Policy', 'no-referrer');
  next();
}, auth.showResetPassword);
router.post('/reset-password', passwordResetLimiter, auth.resetPassword);
router.post('/logout', auth.logout);

// Administrator console
const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).render('login', {
    layoutMode: 'app',
    authMode: 'login',
    adminMode: true,
    title: 'Administrator sign in',
    error: 'Too many sign-in attempts. Please wait a few minutes and try again.',
    email: '',
  }),
});
router.get('/admin/login', redirectIfAdmin, admin.showLogin);
router.post('/admin/login', redirectIfAdmin, adminLoginLimiter, admin.login);
router.get('/admin/forgot-password', admin.showForgotPassword);
router.post('/admin/forgot-password', adminPasswordResetRequestLimiter, admin.requestPasswordReset);
router.get('/admin/reset-password', (req, res, next) => {
  res.set('Referrer-Policy', 'no-referrer');
  next();
}, admin.showResetPassword);
router.post('/admin/reset-password', adminPasswordResetLimiter, admin.resetPassword);
router.post('/admin/logout', requireAdmin, admin.logout);
router.get('/admin', requireAdmin, admin.dashboard);
router.post('/admin/users/:userId/unlock', requireAdmin, admin.unlockUser);
router.get('/admin/events/:eventId/manage', requireAdmin, loadAccessibleEvent, events.showEvent);
router.get('/admin/events/:eventId/delete', requireAdmin, admin.confirmEventDeletion);
router.post('/admin/events/:eventId/delete', requireAdmin, admin.deleteEvent);

// Organiser pages
router.get('/dashboard', requireAuth, events.dashboard);
router.post('/account/profile', requireAuth, auth.updateProfile);
router.post('/account/invitation-contact', requireAuth, auth.updateInvitationContact);
router.get('/events/:id', requireAuth, loadAccessibleEvent, events.showEvent);
router.get('/scanner/:eventId', requireUserOrAdmin, loadAccessibleEvent, events.showScanner);

// Public pages (linked from QR codes / SMS)
router.get('/verify-checkin/:token', checkin.publicVerifyPage);
router.get('/c/:token', checkin.publicCardPage);

module.exports = router;
