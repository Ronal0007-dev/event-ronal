'use strict';
const crypto = require('node:crypto');
const PDFDocument = require('pdfkit');
const { Op } = require('sequelize');
const { sequelize, Event, TicketTier, Booking, Guest } = require('../models');
const { normalizeTzPhone } = require('../utils/phone');
const { sanitizeText } = require('../utils/sanitizeInput');
const { formatDateTime } = require('../utils/format');
const { BOOKING_CATEGORIES, formatBookingDetails } = require('../utils/bookingEventDetails');
const { publicEventUrl, publicEventId } = require('../utils/publicEventUrl');
const { generateBookingTicket, renderTicket, TICKET_DESIGNS } = require('../services/ticketGeneratorService');
const { enqueueTicketMessage } = require('../services/messageQueueService');
const {
  getSplashPayConfig,
  getSplashPayWebhookSecret,
  initiateMobileMoneyPayment,
} = require('../services/splashPayService');

const HOLD_MINUTES = 20;
const LOCAL_TEST_PAYMENT = 'LOCAL_TEST_PAYMENT';
const TERMINAL_STATUSES = new Set(['CONFIRMED', 'FAILED', 'CANCELLED', 'EXPIRED', 'REVIEW']);
const CATEGORY_LABELS = {
  movie: 'Movies',
  'sports-marathon': 'Sports & marathons',
  'comedy-show': 'Comedy shows',
  'music-concert': 'Music concerts',
  education: 'Educational events',
  business: 'Business events',
};

function reference() {
  return `BOOKING-${crypto.randomUUID()}`;
}

function isLocalTestPayment(req) {
  return process.env.NODE_ENV === 'development' && process.env.TICKET_TEST_PAYMENTS === 'true';
}

function isTestBooking(booking) {
  return booking.source === 'FREE' && booking.providerReference === LOCAL_TEST_PAYMENT;
}

async function finishTestBooking(res, booking, wasExisting) {
  const bookingReference = booking.reference;
  try {
    const generated = await generateBookingTicket(booking.id, booking.eventId);
    if (!generated) throw new Error('The confirmed test ticket could not be generated.');
    booking = await Booking.findByPk(booking.id, { include: [{ association: 'guest' }] });
    if (!booking?.guest?.qrToken) throw new Error('The confirmed test booking has no ticket.');
  } catch (error) {
    console.error(`[tickets] test booking ${bookingReference} ticket generation failed:`, error.message);
    return res.status(503).json({
      ok: false,
      reference: bookingReference,
      message: 'Test booking recorded, but ticket generation failed. Retry this same booking to generate the ticket.',
    });
  }
  return res.status(wasExisting ? 200 : 201).json({
    ok: true,
    status: 'CONFIRMED',
    testPayment: true,
    whatsappStatus: booking.guest.whatsappStatus,
    reference: booking.reference,
    ticketUrl: `/c/${booking.guest.qrToken}`,
    message: 'Test payment successful. No money was charged.',
  });
}

function existingBookingResult(booking) {
  if (booking.status === 'CONFIRMED') {
    if (!booking.guest?.qrToken) throw new Error(`Confirmed booking ${booking.reference} has no linked QR ticket.`);
    return {
      httpStatus: 200,
      body: {
        ok: true,
        status: 'CONFIRMED',
        message: 'Your ticket is confirmed.',
        ticketUrl: `/c/${booking.guest?.qrToken}`,
        whatsappStatus: booking.guest.whatsappStatus,
        reference: booking.reference,
      },
    };
  }
  if (booking.status === 'PENDING' || booking.status === 'PROCESSING') {
    return {
      httpStatus: 202,
      body: {
        ok: true,
        status: booking.status,
        reference: booking.reference,
        message: 'This payment request is already in progress. Approve it on your phone.',
      },
    };
  }
  return {
    httpStatus: 409,
    body: { ok: false, message: 'This booking request has already ended. Refresh the page to start again.' },
  };
}

function safeProviderSummary(payload) {
  const data = payload?.data || {};
  return JSON.stringify({
    event: payload?.event || null,
    status: data.status || null,
    providerReference: data.provider_reference || null,
  }).slice(0, 1000);
}

function isValidEmail(email) {
  return !email || (email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
}

function availability(tier) {
  return Math.max(0, Number(tier.capacity) - Number(tier.soldCount) - Number(tier.reservedCount));
}

function isPaidTicketPrice(value) {
  const price = Number(value);
  return Number.isSafeInteger(price) && price >= 1;
}

function tierPayload(tier) {
  return {
    id: tier.id,
    name: tier.name,
    price: Number(tier.price),
    capacity: Number(tier.capacity),
    sold: Number(tier.soldCount),
    reserved: Number(tier.reservedCount),
    available: availability(tier),
    active: tier.active,
  };
}

exports.previewTicket = async (req, res) => {
  const design = req.params.design;
  const color = sanitizeText(req.query.color).toLowerCase();
  const category = BOOKING_CATEGORIES.has(req.query.category) ? req.query.category : 'music-concert';
  const format = ['png', 'pdf'].includes(req.query.format) ? req.query.format : 'jpeg';
  if (!TICKET_DESIGNS.includes(design) || !/^#[0-9a-f]{6}$/.test(color)) {
    return res.status(400).send('Invalid ticket preview design or colour.');
  }
  const input = {
    booking: { source: 'SAMPLE', amount: 0, reference: 'SAMPLE' },
    guest: { guestName: 'Sample Attendee', qrToken: '' },
    event: {
      category, eventName: 'Your Event Name', description: 'An unforgettable live experience.',
      bookingDetails: { ticketDesign: design, performers: 'Featured performers', distance: '10 km run', movieTitle: 'Feature film', topic: 'Featured topic', speakers: 'Guest speakers' },
      eventDate: new Date('2027-06-15T16:00:00Z'), venue: 'Your venue', venueAddress: 'Your city', accentColor: color,
    },
    tier: { name: 'Standard' },
  };
  res.set('Cache-Control', 'public, max-age=86400');
  if (format === 'pdf') {
    const png = await renderTicket(input, { format: 'png', scale: 2 });
    const doc = new PDFDocument({ size: [1800 * 0.75, 660 * 0.75], margin: 0 });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    await new Promise((resolve) => {
      doc.on('end', resolve);
      doc.image(png, 0, 0, { width: 1800 * 0.75, height: 660 * 0.75 });
      doc.end();
    });
    return res.type('application/pdf').send(Buffer.concat(chunks));
  }
  const image = await renderTicket(input, { format, scale: format === 'png' ? 2 : 1 });
  return res.type(format).send(image);
};

exports.showPublicBooking = async (req, res) => {
  const id = req.params.slug ? publicEventId(req.params.slug) : null;
  if (req.params.slug && !id) {
    return res.status(404).render('error', { errorStatus: 404, title: 'Event not found', message: 'This booking page is unavailable.' });
  }
  const event = await Event.findOne({
    where: id
      ? { id, publicBookingToken: { [Op.ne]: null }, status: 'ACTIVE' }
      : { publicBookingToken: req.params.token, status: 'ACTIVE' },
    include: [{ association: 'template' }],
  });
  if (!event || !BOOKING_CATEGORIES.has(event.category)) {
    return res.status(404).render('error', { errorStatus: 404, title: 'Event not found', message: 'This booking page is unavailable.' });
  }
  await expireOutstandingHolds(event.id);
  const ticketTiers = await TicketTier.findAll({
    where: { eventId: event.id, active: true, price: { [Op.gt]: 0 } },
    order: [['id', 'ASC']],
  });
  const tiers = ticketTiers.map(tierPayload);
  return res.render('public-booking', {
    title: `Tickets · ${event.eventName}`,
    testPayment: isLocalTestPayment(req),
    event: {
      name: event.eventName,
      category: CATEGORY_LABELS[event.category],
      description: event.description || '',
      details: formatBookingDetails(event.category, event.bookingDetails),
      date: formatDateTime(event.eventDate),
      venue: event.venue,
      address: event.venueAddress,
      cover: event.bookingDetails?.eventCover || null,
      mapsLink: event.mapsLink || null,
      token: event.publicBookingToken,
      ticketDesign: event.bookingDetails?.ticketDesign || 'classic',
      ticketColor: event.accentColor,
      ticketCategory: event.category,
      tiers,
    },
  });
};

exports.listTiers = async (req, res) => {
  await expireOutstandingHolds(req.event.id);
  const requestedPage = Number(req.query?.ticketPage);
  const pageSize = 10;
  const [tiers, reviews, totalTickets] = await Promise.all([
    TicketTier.findAll({ where: { eventId: req.event.id }, order: [['id', 'ASC']] }),
    Booking.findAll({
      where: { eventId: req.event.id, status: 'REVIEW' },
      attributes: ['reference', 'tierName', 'customerName', 'phoneNumber', 'amount', 'createdAt'],
      order: [['createdAt', 'DESC']],
      limit: 50,
    }),
    Booking.count({ where: { eventId: req.event.id, status: 'CONFIRMED' } }),
  ]);
  const pages = Math.max(1, Math.ceil(totalTickets / pageSize));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, pages) : 1;
  const tickets = await Booking.findAll({
    where: { eventId: req.event.id, status: 'CONFIRMED' },
    include: [{ association: 'guest' }],
    order: [['createdAt', 'DESC'], ['id', 'DESC']],
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  return res.json({
    ok: true,
    tiers: tiers.map(tierPayload),
    reviews: reviews.map((booking) => ({
      reference: booking.reference,
      tierName: booking.tierName,
      customerName: booking.customerName,
      phoneNumber: booking.phoneNumber,
      amount: Number(booking.amount),
      createdAt: booking.createdAt,
    })),
    tickets: tickets.map((booking) => ({
      reference: booking.reference,
      name: booking.customerName,
      phone: booking.phoneNumber,
      tierName: booking.tierName,
      source: isTestBooking(booking) ? 'TEST' : booking.source,
      attendanceStatus: booking.guest?.attendanceStatus || 'INVITED',
      whatsappStatus: booking.guest?.whatsappStatus || 'NOT_SENT',
      ticketUrl: booking.guest?.qrToken ? `/c/${booking.guest.qrToken}` : null,
      createdAt: booking.createdAt,
    })),
    ticketPagination: { page, pageSize, pages, total: totalTickets },
    bookingUrl: req.event.publicBookingToken ? publicEventUrl(req.event) : null,
  });
};

exports.salesOverview = async (req, res) => {
  if (!BOOKING_CATEGORIES.has(req.event.category)) {
    return res.status(409).json({ ok: false, message: 'Sales reports are only available for ticket events.' });
  }
  await expireOutstandingHolds(req.event.id);
  const eventId = req.event.id;
  const tierFilter = Number.isSafeInteger(Number(req.query.tierId)) && Number(req.query.tierId) > 0 ? Number(req.query.tierId) : null;
  const search = sanitizeText(req.query.q).slice(0, 80);
  const page = Math.max(1, Math.min(10000, Number.parseInt(req.query.page, 10) || 1));
  const pageSize = 20;

  const where = { eventId, status: 'CONFIRMED' };
  if (tierFilter) where.ticketTierId = tierFilter;
  if (search) {
    const like = `${search.replace(/[\\%_]/g, '\\$&')}%`;
    where[Op.or] = [{ customerName: { [Op.like]: like } }, { phoneNumber: { [Op.like]: like } }];
  }

  const [tiers, confirmed, pending, attendees] = await Promise.all([
    TicketTier.findAll({ where: { eventId }, order: [['id', 'ASC']] }),
    Booking.findAll({
      where: { eventId, status: 'CONFIRMED' },
      attributes: ['ticketTierId', 'source', 'providerReference', 'amount'],
      raw: true,
    }),
    Booking.count({ where: { eventId, status: { [Op.in]: ['PENDING', 'PROCESSING'] } } }),
    Booking.findAndCountAll({
      where,
      include: [{ association: 'guest', required: false }],
      order: [['createdAt', 'DESC']],
      limit: pageSize,
      offset: (page - 1) * pageSize,
      distinct: true,
    }),
  ]);

  const stats = new Map(tiers.map((tier) => [String(tier.id), { paid: 0, revenue: 0, complimentary: 0, test: 0 }]));
  const totals = { paid: 0, revenue: 0, complimentary: 0, test: 0 };
  for (const row of confirmed) {
    const entry = stats.get(String(row.ticketTierId));
    const kind = row.source === 'COMPLIMENTARY' ? 'complimentary'
      : row.source === 'FREE' && row.providerReference === LOCAL_TEST_PAYMENT ? 'test'
        : 'paid';
    for (const target of [entry, totals]) {
      if (!target) continue;
      target[kind] += 1;
      if (kind === 'paid') target.revenue += Number(row.amount);
    }
  }

  const tierRows = tiers.map((tier) => {
    const entry = stats.get(String(tier.id));
    const capacity = Number(tier.capacity);
    const issued = entry.paid + entry.complimentary + entry.test;
    return {
      id: tier.id,
      name: tier.name,
      price: Number(tier.price),
      capacity,
      active: tier.active,
      paid: entry.paid,
      complimentary: entry.complimentary,
      test: entry.test,
      revenue: entry.revenue,
      reserved: Number(tier.reservedCount),
      available: availability(tier),
      soldPercent: capacity ? Math.round((issued / capacity) * 100) : 0,
    };
  });
  const bestSeller = [...tierRows].filter((tier) => tier.paid > 0).sort((a, b) => b.paid - a.paid || b.revenue - a.revenue)[0] || null;
  const topRevenue = [...tierRows].filter((tier) => tier.revenue > 0).sort((a, b) => b.revenue - a.revenue)[0] || null;
  const capacity = tierRows.reduce((sum, tier) => sum + tier.capacity, 0);

  return res.json({
    ok: true,
    summary: {
      revenue: totals.revenue,
      paidTickets: totals.paid,
      complimentaryTickets: totals.complimentary,
      testTickets: totals.test,
      pendingPayments: pending,
      capacity,
      available: tierRows.reduce((sum, tier) => sum + tier.available, 0),
      currency: 'TZS',
      bestSellerId: bestSeller?.id ?? null,
      bestSeller: bestSeller ? { name: bestSeller.name, tickets: bestSeller.paid, share: totals.paid ? Math.round((bestSeller.paid / totals.paid) * 100) : 0 } : null,
      topRevenue: topRevenue ? { name: topRevenue.name, revenue: topRevenue.revenue } : null,
    },
    tiers: tierRows,
    attendees: attendees.rows.map((booking) => ({
      reference: booking.reference,
      name: booking.customerName,
      phone: booking.phoneNumber,
      email: booking.email,
      whatsappNumber: booking.whatsappNumber,
      whatsappStatus: booking.guest?.whatsappStatus || 'NOT_SENT',
      ticketUrl: booking.guest?.qrToken ? `/c/${booking.guest.qrToken}` : null,
      tierName: booking.tierName,
      amount: Number(booking.amount),
      type: isTestBooking(booking) ? 'TEST' : booking.source === 'COMPLIMENTARY' ? 'COMPLIMENTARY' : 'PAID',
      attendanceStatus: booking.guest?.attendanceStatus || 'INVITED',
      purchasedAt: booking.paidAt || booking.createdAt,
    })),
    page,
    pageSize,
    total: attendees.count,
  });
};

exports.createTier = async (req, res) => {
  if (!BOOKING_CATEGORIES.has(req.event.category)) return res.status(409).json({ ok: false, message: 'Ticket tiers are only available for booking events.' });
  const name = sanitizeText(req.body?.name);
  const price = Number(sanitizeText(req.body?.price));
  const capacity = Number(sanitizeText(req.body?.capacity));
  if (name.length < 2 || name.length > 80) return res.status(422).json({ ok: false, message: 'Tier name must be 2–80 characters.' });
  if (!isPaidTicketPrice(price)) return res.status(422).json({ ok: false, message: 'Public ticket price must be a whole amount of at least TSh 1. Issue complimentary tickets from the event dashboard.' });
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 10000000) return res.status(422).json({ ok: false, message: 'Capacity must be between 1 and 10,000,000 tickets.' });
  try {
    const tier = await TicketTier.create({ eventId: req.event.id, name, price, capacity });
    return res.status(201).json({ ok: true, tier: tierPayload(tier), bookingUrl: publicEventUrl(req.event) });
  } catch (error) {
    if (error.name === 'SequelizeUniqueConstraintError') return res.status(409).json({ ok: false, message: 'A ticket tier with that name already exists.' });
    throw error;
  }
};

exports.issueComplimentaryTicket = async (req, res) => {
  if (!BOOKING_CATEGORIES.has(req.event.category)) {
    return res.status(409).json({ ok: false, message: 'Complimentary tickets are only available for ticket events.' });
  }
  const name = sanitizeText(req.body?.name);
  const phone = normalizeTzPhone(sanitizeText(req.body?.phone));
  const email = sanitizeText(req.body?.email).toLowerCase();
  const tierId = Number(sanitizeText(req.body?.tierId));
  const idempotencyKey = sanitizeText(req.body?.idempotencyKey);
  if (name.length < 2 || name.length > 255) return res.status(422).json({ ok: false, message: 'Enter the full attendee name, with spaces between names.' });
  if (!phone) return res.status(422).json({ ok: false, message: 'Enter a valid Tanzanian phone number.' });
  if (!isValidEmail(email)) return res.status(422).json({ ok: false, message: 'Enter a valid email address or leave it blank.' });
  if (!Number.isSafeInteger(tierId) || tierId < 1) return res.status(422).json({ ok: false, message: 'Choose a ticket tier.' });
  if (!/^[a-f0-9-]{32,36}$/i.test(idempotencyKey)) return res.status(422).json({ ok: false, message: 'Refresh the form and try again.' });

  let booking = await Booking.findOne({ where: { idempotencyKey }, include: [{ association: 'guest' }] });
  const wasExisting = Boolean(booking);
  if (booking) {
    if (Number(booking.eventId) !== Number(req.event.id) || booking.source !== 'COMPLIMENTARY') {
      return res.status(409).json({ ok: false, message: 'This complimentary ticket request has already been used.' });
    }
    if (booking.status !== 'CONFIRMED' || !booking.guest) {
      return res.status(409).json({ ok: false, message: 'This ticket request is not in a state that can be issued.' });
    }
  } else {
    try {
      booking = await sequelize.transaction(async (transaction) => {
        const tier = await TicketTier.findOne({
          where: { id: tierId, eventId: req.event.id, active: true },
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        if (!tier) throw Object.assign(new Error('Choose an active ticket tier.'), { status: 409 });
        await expireTierHolds(tier, transaction, new Date());
        if (availability(tier) < 1) throw Object.assign(new Error('This ticket tier has no remaining capacity.'), { status: 409 });
        const created = await Booking.create({
          eventId: req.event.id,
          ticketTierId: tier.id,
          tierName: tier.name,
          customerName: name,
          phoneNumber: phone,
          whatsappNumber: phone,
          email: email || null,
          amount: 0,
          currency: 'TZS',
          status: 'CONFIRMED',
          source: 'COMPLIMENTARY',
          issuedByUserId: req.session?.adminAuthenticated ? null : req.session.userId,
          issuedByAdminId: req.session?.adminAuthenticated ? req.session.adminId : null,
          reference: reference(),
          idempotencyKey,
          expiresAt: null,
          paidAt: null,
        }, { transaction });
        await tier.increment('soldCount', { transaction });
        const guest = await createTicketGuest(created, req.event, transaction);
        await enqueueTicketMessage({ event: req.event, guest, transaction });
        return created;
      });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ ok: false, message: error.message });
      if (error.name === 'SequelizeUniqueConstraintError') {
        return res.status(409).json({ ok: false, message: 'This complimentary ticket request has already been used.' });
      }
      throw error;
    }
  }

  try {
    if (!await generateBookingTicket(booking.id, req.event.id)) throw new Error('The confirmed complimentary ticket could not be generated.');
  } catch (error) {
    console.error(`[tickets] complimentary booking ${booking.reference} ticket generation failed:`, error.message);
    return res.status(503).json({
      ok: false,
      reference: booking.reference,
      message: 'The ticket was recorded, but its image could not be generated yet. Retry this same form submission to finish ticket generation.',
    });
  }
  booking = await Booking.findByPk(booking.id, { include: [{ association: 'guest' }] });
  if (!booking?.guest?.qrToken) throw new Error(`Complimentary booking ${booking?.reference || 'unknown'} has no linked QR ticket.`);
  return res.status(wasExisting ? 200 : 201).json({
    ok: true,
    reference: booking.reference,
    ticketUrl: `/c/${booking.guest.qrToken}`,
    whatsappStatus: booking.guest.whatsappStatus,
    message: booking.guest.whatsappStatus === 'PENDING'
      ? 'Complimentary ticket issued. WhatsApp delivery is queued.'
      : booking.guest.whatsappStatus === 'FAILED'
        ? 'Complimentary ticket issued, but WhatsApp delivery failed. Check the organiser’s WhatsApp credits and delivery logs.'
        : booking.guest.whatsappStatus === 'SENT'
          ? 'Complimentary ticket issued. WhatsApp accepted the message; delivery is not guaranteed.'
          : 'Complimentary ticket issued. No WhatsApp message was queued for this ticket.',
  });
};

exports.updateTier = async (req, res) => {
  const tierId = Number(req.params.tierId);
  if (!Number.isSafeInteger(tierId) || tierId < 1) return res.status(404).json({ ok: false, message: 'Ticket tier not found.' });
  const name = sanitizeText(req.body?.name);
  const price = Number(sanitizeText(req.body?.price));
  const capacity = Number(sanitizeText(req.body?.capacity));
  const active = typeof req.body?.active === 'boolean' ? req.body.active : undefined;
  if (name.length < 2 || name.length > 80) return res.status(422).json({ ok: false, message: 'Tier name must be 2–80 characters.' });
  if (!isPaidTicketPrice(price)) return res.status(422).json({ ok: false, message: 'Public ticket price must be a whole amount of at least TSh 1. Issue complimentary tickets from the event dashboard.' });
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 10000000) return res.status(422).json({ ok: false, message: 'Capacity must be between 1 and 10,000,000 tickets.' });
  try {
    await expireOutstandingHolds(req.event.id);
    const tier = await sequelize.transaction(async (transaction) => {
      const current = await TicketTier.findOne({
        where: { id: tierId, eventId: req.event.id },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!current) throw Object.assign(new Error('Ticket tier not found.'), { status: 404 });
      if (capacity < Number(current.soldCount) + Number(current.reservedCount)) {
        throw Object.assign(new Error('Capacity cannot be lower than sold and reserved tickets.'), { status: 409 });
      }
      await current.update({ name, price, capacity, ...(active === undefined ? {} : { active }) }, { transaction });
      return current;
    });
    return res.json({ ok: true, tier: tierPayload(tier) });
  } catch (error) {
    if (error.name === 'SequelizeUniqueConstraintError') return res.status(409).json({ ok: false, message: 'A ticket tier with that name already exists.' });
    if (error.status) return res.status(error.status).json({ ok: false, message: error.message });
    throw error;
  }
};

exports.deactivateTier = async (req, res) => {
  const tier = await TicketTier.findOne({ where: { id: req.params.tierId, eventId: req.event.id } });
  if (!tier) return res.status(404).json({ ok: false, message: 'Ticket tier not found.' });
  await tier.update({ active: false });
  return res.json({ ok: true });
};

async function expireTierHolds(tier, transaction, now) {
  const expired = await Booking.findAll({
    where: {
      ticketTierId: tier.id,
      status: { [Op.in]: ['PENDING', 'PROCESSING'] },
      expiresAt: { [Op.lte]: now },
    },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!expired.length) return;
  await Booking.update(
    { status: 'EXPIRED' },
    { where: { id: { [Op.in]: expired.map((booking) => booking.id) } }, transaction }
  );
  await tier.decrement('reservedCount', { by: expired.length, transaction });
  await tier.reload({ transaction });
}

async function expireOutstandingHolds(eventId) {
  const tierIds = await TicketTier.findAll({ where: { eventId }, attributes: ['id'], raw: true });
  for (const { id } of tierIds) {
    await sequelize.transaction(async (transaction) => {
      const tier = await TicketTier.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (tier) await expireTierHolds(tier, transaction, new Date());
    });
  }
}

async function createTicketGuest(booking, event, transaction) {
  const guest = await Guest.create({
    eventId: event.id,
    guestName: booking.customerName,
    phoneNumber: booking.phoneNumber,
    cardType: 'Single',
    qrToken: crypto.randomBytes(24).toString('hex'),
  }, { transaction });
  await booking.update({ guestId: guest.id }, { transaction });
  return guest;
}

exports.reserve = async (req, res) => {
  const name = sanitizeText(req.body?.name);
  const phone = normalizeTzPhone(sanitizeText(req.body?.phone));
  const whatsappNumber = normalizeTzPhone(sanitizeText(req.body?.whatsappNumber));
  const email = sanitizeText(req.body?.email).toLowerCase();
  const tierId = Number(sanitizeText(req.body?.tierId));
  const idempotencyKey = sanitizeText(req.body?.idempotencyKey);
  if (name.length < 2 || name.length > 255) return res.status(422).json({ ok: false, message: 'Enter your full name, with spaces between names.' });
  if (!phone) return res.status(422).json({ ok: false, message: 'Enter a valid Tanzanian phone number.' });
  if (!whatsappNumber) return res.status(422).json({ ok: false, message: 'Enter a valid Tanzanian WhatsApp number.' });
  if (!isValidEmail(email)) return res.status(422).json({ ok: false, message: 'Enter a valid email address or leave it blank.' });
  if (!Number.isSafeInteger(tierId) || tierId < 1) return res.status(422).json({ ok: false, message: 'Choose an available ticket tier.' });
  if (!/^[a-f0-9-]{32,36}$/i.test(idempotencyKey)) return res.status(422).json({ ok: false, message: 'Refresh the page and try your booking again.' });
  const event = await Event.findOne({
    where: { publicBookingToken: req.params.token, status: 'ACTIVE' },
    include: [{ association: 'template' }],
  });
  if (!event || !BOOKING_CATEGORIES.has(event.category)) return res.status(404).json({ ok: false, message: 'This booking page is unavailable.' });
  const existing = await Booking.findOne({
    where: { idempotencyKey },
    include: [{ association: 'guest' }],
  });
  if (existing) {
    if (Number(existing.eventId) !== Number(event.id)) return res.status(409).json({ ok: false, message: 'This booking request has already been used.' });
    if (isTestBooking(existing) && existing.status === 'CONFIRMED') return finishTestBooking(res, existing, true);
    if ((existing.status === 'PENDING' || existing.status === 'PROCESSING') && existing.expiresAt <= new Date()) {
      await releaseBooking(existing, 'EXPIRED');
      await existing.reload({ include: [{ association: 'guest' }] });
    }
    const result = existingBookingResult(existing);
    return res.status(result.httpStatus).json(result.body);
  }

  const testPayment = isLocalTestPayment(req);
  const config = testPayment ? null : getSplashPayConfig();
  const webhookSecret = testPayment ? null : getSplashPayWebhookSecret();
  let booking;
  try {
    const result = await sequelize.transaction(async (transaction) => {
      const tier = await TicketTier.findOne({
        where: { id: tierId, eventId: event.id, active: true },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!tier) throw Object.assign(new Error('That ticket tier is no longer available.'), { status: 409 });
      await expireTierHolds(tier, transaction, new Date());
      if (availability(tier) < 1) throw Object.assign(new Error('This ticket tier is sold out.'), { status: 409 });
      if (!isPaidTicketPrice(tier.price)) {
        throw Object.assign(new Error('Public tickets require payment. Contact the event organiser if you need a complimentary ticket.'), { status: 409 });
      }
      if (!testPayment && (!config || !webhookSecret)) {
        throw Object.assign(new Error('Mobile money ticket payments are not configured. Please contact the event organiser.'), { status: 503 });
      }

      booking = await Booking.create({
        eventId: event.id,
        ticketTierId: tier.id,
        tierName: tier.name,
        customerName: name,
        phoneNumber: phone,
        whatsappNumber,
        email: email || null,
        amount: testPayment ? 0 : Number(tier.price),
        currency: 'TZS',
        status: testPayment ? 'CONFIRMED' : 'PENDING',
        source: testPayment ? 'FREE' : 'SPLASHPAY',
        providerReference: testPayment ? LOCAL_TEST_PAYMENT : null,
        reference: reference(),
        idempotencyKey,
        expiresAt: testPayment ? null : new Date(Date.now() + HOLD_MINUTES * 60 * 1000),
        paidAt: null,
      }, { transaction });
      if (testPayment) {
        await tier.increment('soldCount', { transaction });
        const guest = await createTicketGuest(booking, event, transaction);
        await enqueueTicketMessage({ event, guest, transaction });
      } else {
        await tier.increment('reservedCount', { transaction });
      }
      return { tier };
    });

    if (testPayment) return finishTestBooking(res, booking, false);

    try {
      const payment = await initiateMobileMoneyPayment({
        config,
        amount: booking.amount,
        reference: booking.reference,
        idempotencyKey: booking.idempotencyKey,
        phone,
        customerName: name,
        customerEmail: email || undefined,
        metadata: { booking_id: booking.id, event_id: event.id, ticket_tier_id: result.tier.id },
      });
      await booking.update({ providerResponse: safeProviderSummary({ event: payment.data?.code, data: payment.data?.data }) });
      if (!payment.ok) {
        await releaseBooking(booking, 'FAILED');
        console.error(`[bookings] SplashPay initiation rejected for ${booking.reference} (HTTP ${payment.status}, code ${payment.data?.code || 'unknown'}).`);
        return res.status(502).json({ ok: false, message: 'We could not start that payment. Your ticket is not confirmed; please try again.' });
      }
      return res.status(202).json({
        ok: true,
        status: 'PENDING',
        reference: booking.reference,
        message: `Approve the TSh ${Number(booking.amount).toLocaleString('en-US')} payment on your phone. The ticket is confirmed only after payment verification.`,
      });
    } catch (error) {
      if (error.status) throw error;
      await releaseBooking(booking, 'FAILED');
      console.error(`[bookings] SplashPay request failed for ${booking.reference}: ${error.message}`);
      return res.status(502).json({ ok: false, message: 'We could not reach the payment service. Your ticket is not confirmed; please try again.' });
    }
  } catch (error) {
    const duplicate = await Booking.findOne({ where: { idempotencyKey }, include: [{ association: 'guest' }] });
    if (duplicate && Number(duplicate.eventId) === Number(event.id)) {
      if (isTestBooking(duplicate) && duplicate.status === 'CONFIRMED') return finishTestBooking(res, duplicate, true);
      const result = existingBookingResult(duplicate);
      return res.status(result.httpStatus).json(result.body);
    }
    if (error.status) return res.status(error.status).json({ ok: false, message: error.message });
    if (error.name === 'SequelizeUniqueConstraintError') return res.status(409).json({ ok: false, message: 'This booking request has already been used.' });
    throw error;
  }
};

async function releaseBooking(booking, status) {
  await sequelize.transaction(async (transaction) => {
    const tier = await TicketTier.findByPk(booking.ticketTierId, { transaction, lock: transaction.LOCK.UPDATE });
    const current = await Booking.findByPk(booking.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!current || TERMINAL_STATUSES.has(current.status)) return;
    if (tier) {
      await tier.decrement('reservedCount', { transaction });
    }
    await current.update({ status }, { transaction });
  });
}

exports.status = async (req, res) => {
  const booking = await Booking.findOne({
    where: { reference: req.params.reference },
    include: [{ association: 'event' }, { association: 'guest' }],
  });
  if (!booking) return res.status(404).json({ ok: false, message: 'Booking not found.' });
  if (booking.status === 'CONFIRMED' && !booking.guest?.qrToken) {
    throw new Error(`Confirmed booking ${booking.reference} has no linked QR ticket.`);
  }
  if (booking.status === 'PENDING' || booking.status === 'PROCESSING') {
    const expired = booking.expiresAt && booking.expiresAt <= new Date();
    if (expired) await releaseBooking(booking, 'EXPIRED');
    await booking.reload({ include: [{ association: 'event' }, { association: 'guest' }] });
  }
  return res.json({
    ok: true,
    status: booking.status,
    eventName: booking.event.eventName,
    tierName: booking.tierName,
    amount: Number(booking.amount),
    testPayment: isTestBooking(booking),
    whatsappStatus: booking.guest?.whatsappStatus || 'NOT_SENT',
    ticketUrl: booking.status === 'CONFIRMED' && booking.guest ? `/c/${booking.guest.qrToken}` : null,
  });
};

exports.processPaymentWebhook = async (payload) => {
  const data = payload?.data;
  if (!data || typeof data.reference !== 'string' || !data.reference.startsWith('BOOKING-')) {
    throw Object.assign(new Error('Unknown booking payment reference.'), { status: 404 });
  }
  const mapping = {
    'payment.success': 'CONFIRMED',
    'payment.in_progress': 'PROCESSING',
    'payment.pending': 'PENDING',
    'payment.failed': 'FAILED',
    'payment.rejected': 'FAILED',
    'payment.cancelled': 'CANCELLED',
    'payment.user_cancelled': 'CANCELLED',
    'payment.expired': 'EXPIRED',
  };
  const nextStatus = mapping[payload.event];
  if (!nextStatus) throw Object.assign(new Error('Unsupported booking payment event.'), { status: 400 });
  if (nextStatus === 'CONFIRMED' && (data.status !== 'success' || data.currency !== 'TZS' || !Number.isFinite(Number(data.amount)))) {
    throw Object.assign(new Error('Invalid booking payment details.'), { status: 400 });
  }
  const initial = await Booking.findOne({ where: { reference: data.reference } });
  if (!initial) throw Object.assign(new Error('Unknown booking payment reference.'), { status: 404 });
  await sequelize.transaction(async (transaction) => {
    const tier = await TicketTier.findByPk(initial.ticketTierId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!tier) throw Object.assign(new Error('Booking ticket tier no longer exists.'), { status: 404 });
    const booking = await Booking.findByPk(initial.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!booking) throw Object.assign(new Error('Booking not found.'), { status: 404 });
    if (nextStatus === 'CONFIRMED' && (Number(data.amount) !== Number(booking.amount) || data.currency !== booking.currency)) {
      throw Object.assign(new Error('Payment amount or currency does not match the booking.'), { status: 400 });
    }
    if (booking.status === 'CONFIRMED' || booking.status === 'REVIEW') return;
    if (nextStatus === 'CONFIRMED') {
      if (TERMINAL_STATUSES.has(booking.status)) {
        await booking.update({ status: 'REVIEW', providerResponse: safeProviderSummary(payload) }, { transaction });
        return;
      }
      if (booking.status === 'EXPIRED' || !booking.expiresAt || booking.expiresAt <= new Date()) {
        if (booking.status === 'PENDING' || booking.status === 'PROCESSING') {
          await tier.decrement('reservedCount', { transaction });
        }
        await booking.update({ status: 'REVIEW', providerResponse: safeProviderSummary(payload) }, { transaction });
        return;
      }
      const event = await Event.findByPk(booking.eventId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
        include: [{ association: 'template' }],
      });
      if (!event) throw Object.assign(new Error('Booking event no longer exists.'), { status: 404 });
      await tier.decrement('reservedCount', { transaction });
      await tier.increment('soldCount', { transaction });
      await booking.update({
        status: 'CONFIRMED',
        paidAt: new Date(),
        providerReference: data.provider_reference ? String(data.provider_reference).slice(0, 100) : null,
        providerResponse: safeProviderSummary(payload),
      }, { transaction });
      const guest = await createTicketGuest(booking, event, transaction);
      if (booking.whatsappNumber) await enqueueTicketMessage({ event, guest, transaction });
      return;
    }
    if (TERMINAL_STATUSES.has(booking.status)) return;
    if (nextStatus === 'FAILED' || nextStatus === 'CANCELLED' || nextStatus === 'EXPIRED') {
      await tier.decrement('reservedCount', { transaction });
    }
    await booking.update({
      status: nextStatus,
      providerReference: data.provider_reference ? String(data.provider_reference).slice(0, 100) : booking.providerReference,
      providerResponse: safeProviderSummary(payload),
    }, { transaction });
  });
  if (nextStatus === 'CONFIRMED') {
    const confirmed = await Booking.findByPk(initial.id);
    if (confirmed?.status === 'CONFIRMED') await generateBookingTicket(confirmed.id, initial.eventId);
  }
};

exports.isBookingReference = (value) => typeof value === 'string' && value.startsWith('BOOKING-');
exports.isPaidTicketPrice = isPaidTicketPrice;
