'use strict';
const { Guest, Event, Booking } = require('../models');
const { formatShortDateTime, formatDateTime } = require('../utils/format');
const { sanitizeText } = require('../utils/sanitizeInput');
const { resolveCardUrl } = require('../services/cardGeneratorService');
const { generateBookingTicket, isCurrentTicket } = require('../services/ticketGeneratorService');
const { formatBookingDetails } = require('../utils/bookingEventDetails');

const TOKEN_RE = /^(?:[0-9a-fA-F]{48}|[0-9a-fA-F-]{36})$/;
const TICKET_CATEGORY_LABELS = {
  movie: 'Movie screening',
  'sports-marathon': 'Sports & marathon',
  'comedy-show': 'Comedy show',
  'music-concert': 'Music concert',
  education: 'Educational event',
  business: 'Business event',
};

/** Accepts either a bare token or the full verification URL that is encoded in the QR. */
function extractToken(raw) {
  const value = sanitizeText(raw);
  const fromUrl = value.match(/\/verify-checkin\/([0-9a-fA-F]{48}|[0-9a-fA-F-]{36})(?:$|[/?#])/);
  const token = fromUrl ? fromUrl[1] : value;
  return TOKEN_RE.test(token) ? token.toLowerCase() : null;
}
exports.extractToken = extractToken;

function guestPayload(guest) {
  return {
    guestName: guest.guestName,
    cardType: guest.cardType,
    admits: guest.cardType === 'Double' ? 2 : 1,
    phoneTail: guest.phoneNumber.slice(-3),
  };
}

/**
 * POST /api/checkin/verify  { token, eventId }   (organiser or admin session required)
 * Marks the guest as ATTENDED atomically: only one concurrent scan can ever win.
 */
exports.verify = async (req, res) => {
  const eventId = Number(req.body.eventId);
  const token = extractToken(req.body.token);

  const event = Number.isSafeInteger(eventId) && eventId > 0
    ? await Event.findOne({ where: req.session?.adminAuthenticated ? { id: eventId } : { id: eventId, userId: req.session.userId } })
    : null;
  if (!event) return res.status(404).json({ ok: false, result: 'ERROR', message: 'Event not found.' });

  if (!token) return res.json({ ok: true, result: 'INVALID', message: 'Invalid ticket — this is not a ticket from this system.' });

  const guest = await Guest.findOne({ where: { qrToken: token, eventId: event.id } });
  if (!guest) return res.json({ ok: true, result: 'INVALID', message: 'This ticket is not valid for this event.' });

  const now = new Date();
  const [updated] = await Guest.update(
    { attendanceStatus: 'ATTENDED', checkedInAt: now },
    { where: { id: guest.id, attendanceStatus: 'INVITED' } }
  );

  if (updated === 1) {
    return res.json({
      ok: true,
      result: 'VALID',
      message: 'Welcome! Entry approved.',
      guest: guestPayload(guest),
      checkedInAt: now,
      checkedInAtText: formatShortDateTime(now),
    });
  }

  await guest.reload();
  return res.json({
    ok: true,
    result: 'ALREADY_SCANNED',
    message: 'Already checked in — do not admit again.',
    guest: guestPayload(guest),
    checkedInAt: guest.checkedInAt,
    checkedInAtText: formatShortDateTime(guest.checkedInAt),
  });
};

/** Undo a mistaken check-in (e.g. wrong person scanned). */
exports.undo = async (req, res) => {
  const eventId = Number(req.body.eventId);
  const token = extractToken(req.body.token);
  const event = Number.isSafeInteger(eventId) && eventId > 0
    ? await Event.findOne({ where: req.session?.adminAuthenticated ? { id: eventId } : { id: eventId, userId: req.session.userId } })
    : null;
  if (!event || !token) return res.status(404).json({ ok: false, message: 'Not found.' });
  const [updated] = await Guest.update(
    { attendanceStatus: 'INVITED', checkedInAt: null },
    { where: { qrToken: token, eventId: event.id } }
  );
  res.json({ ok: updated === 1 });
};

/**
 * GET /verify-checkin/:token — the URL inside every QR code.
 * Public and read-only: opening it in an ordinary phone camera never marks attendance.
 * Check-in happens only through the authenticated scanner.
 */
exports.publicVerifyPage = async (req, res) => {
  const token = extractToken(req.params.token);
  const guest = token ? await Guest.findOne({ where: { qrToken: token }, include: [{ model: Event, as: 'event' }] }) : null;
  if (!guest) {
    return res.status(404).render('verify', { title: 'Invalid ticket', layoutMode: 'bare', valid: false });
  }
  const isTicket = Boolean(guest.event.publicBookingToken);
  res.render('verify', {
    title: isTicket ? 'Ticket' : 'Invitation',
    layoutMode: 'bare',
    valid: true,
    guestName: guest.guestName,
    cardType: guest.cardType,
    eventName: guest.event.eventName,
    when: formatDateTime(guest.event.eventDate),
    venue: guest.event.venue,
    isTicket,
    isLoggedIn: Boolean(req.session?.userId),
    scannerLink: req.session?.userId && guest.event.userId === req.session.userId ? `/scanner/${guest.event.id}` : null,
  });
};

/** GET /c/:token — shareable page linked from the SMS: shows and lets the guest download their card. */
exports.publicCardPage = async (req, res) => {
  const token = extractToken(req.params.token);
  const guest = token ? await Guest.findOne({ where: { qrToken: token }, include: [{ model: Event, as: 'event' }] }) : null;
  if (!guest) return res.status(404).render('error', { errorStatus: 404, title: 'Not found', layoutMode: 'bare', message: 'This ticket or invitation link is not valid.' });
  const isTicket = Boolean(guest.event.publicBookingToken);
  const booking = isTicket
    ? await Booking.findOne({ where: { guestId: guest.id, status: 'CONFIRMED' } })
    : null;
  if (booking && !isCurrentTicket(guest.generatedCardUrl, booking, guest.event)) {
    if (!await generateBookingTicket(booking.id, guest.event.id)) {
      throw new Error(`Could not regenerate ticket for booking ${booking.reference}.`);
    }
    await guest.reload();
  }
  res.render('card', {
    title: `${isTicket ? 'Ticket' : 'Invitation'} · ${guest.event.eventName}`,
    layoutMode: 'bare',
    guestName: guest.guestName,
    eventName: guest.event.eventName,
    when: formatDateTime(guest.event.eventDate),
    venue: guest.event.venue,
    mapsLink: guest.event.mapsLink,
    isTicket,
    category: TICKET_CATEGORY_LABELS[guest.event.category] || guest.event.category,
    description: guest.event.description || '',
    details: formatBookingDetails(guest.event.category, guest.event.bookingDetails),
    tierName: booking?.tierName || '',
    cardUrl: await resolveCardUrl(guest.generatedCardUrl),
  });
};
