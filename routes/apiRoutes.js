'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const { requireAuth, requireUserOrAdmin, loadAccessibleEvent } = require('../middleware/auth');
const { backgroundUpload, storeImages, guestListUpload } = require('../middleware/upload');
const events = require('../controllers/eventController');
const guests = require('../controllers/guestController');
const checkin = require('../controllers/checkinController');
const payments = require('../controllers/paymentController');
const reports = require('../controllers/eventReportController');
const bookings = require('../controllers/bookingController');

const router = express.Router();
router.use(requireUserOrAdmin);

// Scanning can be rapid at a busy gate, so this limit is generous
const scanLimiter = rateLimit({ windowMs: 60 * 1000, limit: 240, standardHeaders: 'draft-7', legacyHeaders: false, message: { ok: false, result: 'ERROR', message: 'Too many scans, slow down a little.' } });
const paymentLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false, message: { ok: false, message: 'Too many payment requests. Please wait before trying again.' } });
const requireAdminApi = (req, res, next) => {
  if (req.session?.adminAuthenticated) return next();
  return res.status(401).json({ ok: false, message: 'Administrator sign in required.' });
};

// Templates & events
router.get('/templates', requireAuth, events.listTemplates);
router.post('/events', requireAuth, backgroundUpload.fields([{ name: 'customBackground', maxCount: 1 }, { name: 'ticketLogo', maxCount: 1 }, { name: 'eventCover', maxCount: 1 }]), storeImages, events.createEvent);
router.patch(
  '/events/:id',
  loadAccessibleEvent,
  backgroundUpload.fields([{ name: 'customBackground', maxCount: 1 }, { name: 'personalLogo', maxCount: 1 }, { name: 'ticketLogo', maxCount: 1 }, { name: 'eventCover', maxCount: 1 }]),
  storeImages,
  events.updateEvent
);
router.delete('/events/:id', loadAccessibleEvent, events.deleteEvent);
router.patch('/events/:id/appearance', loadAccessibleEvent, events.updateAppearance);
router.get('/events/:id/canvas-design', loadAccessibleEvent, events.getCanvasDesign);
router.put('/events/:id/canvas-design', loadAccessibleEvent, events.saveCanvasDesign);
router.delete('/events/:id/canvas-design', loadAccessibleEvent, events.deleteCanvasDesign);
router.get('/events/:id/stats', loadAccessibleEvent, events.stats);
router.get('/events/:id/report', loadAccessibleEvent, reports.download);
router.get('/events/:id/ticket-tiers', loadAccessibleEvent, bookings.listTiers);
router.get('/events/:id/ticket-sales', loadAccessibleEvent, bookings.salesOverview);
router.post('/events/:id/ticket-tiers', loadAccessibleEvent, bookings.createTier);
router.post('/events/:id/complimentary-tickets', loadAccessibleEvent, bookings.issueComplimentaryTicket);
router.put('/events/:id/ticket-tiers/:tierId', loadAccessibleEvent, bookings.updateTier);
router.delete('/events/:id/ticket-tiers/:tierId', loadAccessibleEvent, bookings.deactivateTier);

// Guests
router.get('/events/:id/guests', loadAccessibleEvent, guests.list);
router.post('/events/:id/guests', loadAccessibleEvent, guests.add);
router.post('/events/:id/guests/bulk', loadAccessibleEvent, guestListUpload.single('file'), guests.bulkUpload);
router.get('/events/:id/guests/export', loadAccessibleEvent, guests.exportCsv);
router.delete('/events/:id/guests/:guestId', loadAccessibleEvent, guests.remove);

// Cards & delivery
router.post('/events/:id/generate-cards', loadAccessibleEvent, guests.generateCards);
router.post('/events/:id/send', loadAccessibleEvent, guests.sendInvitations);
router.post('/events/:id/thank-you', loadAccessibleEvent, guests.sendThankYou);
router.get('/events/:id/credits', loadAccessibleEvent, guests.eventCredits);
router.get('/events/:id/delivery-logs', loadAccessibleEvent, guests.deliveryLogs);
router.get('/credits', requireAuth, guests.credits);
router.get('/packages', requireAuth, payments.listPackages);
router.get('/payments', requireAuth, payments.listPurchases);
router.post('/payments', requireAuth, paymentLimiter, payments.initiate);
router.post('/admin/users/:userId/packages', requireAdminApi, payments.grantPackage);

// Gate check-in
router.post('/checkin/verify', scanLimiter, checkin.verify);
router.post('/checkin/undo', scanLimiter, checkin.undo);

module.exports = router;
