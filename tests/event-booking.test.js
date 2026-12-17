'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const pug = require('pug');
const CardTemplate = require('../models/CardTemplate');
const Event = require('../models/Event');
const TicketTier = require('../models/TicketTier');
const Booking = require('../models/Booking');
const { sequelize, Guest, User, DeliveryLog, MessageJob } = require('../models');
const bookingController = require('../controllers/bookingController');
const eventController = require('../controllers/eventController');
const { initiateMobileMoneyPayment } = require('../services/splashPayService');
const { parseBookingDetails, formatBookingDetails } = require('../utils/bookingEventDetails');
const { renderTicket, ticketSvg } = require('../services/ticketGeneratorService');
const sharp = require('sharp');
const QRCode = require('qrcode');
const checkinController = require('../controllers/checkinController');

const bookingCategories = ['movie', 'sports-marathon', 'comedy-show', 'music-concert'];

test('booking categories are valid Event and CardTemplate values', () => {
  for (const category of bookingCategories) {
    assert.ok(CardTemplate.CATEGORIES.includes(category));
    assert.ok(Event.rawAttributes.category.values.includes(category));
  }
});

test('ticket inventory and booking amounts use BIGINT columns', () => {
  for (const field of ['price', 'capacity', 'soldCount', 'reservedCount']) {
    assert.equal(TicketTier.rawAttributes[field].type.key, 'BIGINT');
  }
  assert.equal(Booking.rawAttributes.amount.type.key, 'BIGINT');
  assert.equal(Event.rawAttributes.publicBookingToken.unique, true);
  assert.equal(Event.rawAttributes.description.type.key, 'TEXT');
  assert.equal(Event.rawAttributes.bookingDetails.type.key, 'JSON');
  assert.ok(Booking.rawAttributes.source.values.includes('COMPLIMENTARY'));
  assert.equal(Booking.rawAttributes.issuedByUserId.type.key, 'BIGINT');
  assert.equal(Booking.rawAttributes.issuedByAdminId.type.key, 'BIGINT');
});

test('ticket sales overview totals paid revenue per tier and names the best seller', async (t) => {
  const tiers = [
    { id: 1, name: 'Standard', price: 10000, capacity: 100, soldCount: 3, reservedCount: 0, active: true },
    { id: 2, name: 'VIP', price: 50000, capacity: 20, soldCount: 2, reservedCount: 1, active: true },
  ];
  t.mock.method(TicketTier, 'findAll', async () => tiers);
  t.mock.method(TicketTier, 'findByPk', async () => null);
  t.mock.method(sequelize, 'transaction', async (work) => work({ LOCK: {} }));
  t.mock.method(Booking, 'findAll', async () => [
    { ticketTierId: 1, source: 'SPLASHPAY', providerReference: 'x', amount: 10000 },
    { ticketTierId: 1, source: 'SPLASHPAY', providerReference: 'y', amount: 10000 },
    { ticketTierId: 1, source: 'COMPLIMENTARY', providerReference: null, amount: 0 },
    { ticketTierId: 2, source: 'SPLASHPAY', providerReference: 'z', amount: 50000 },
    { ticketTierId: 2, source: 'FREE', providerReference: 'LOCAL_TEST_PAYMENT', amount: 50000 },
  ]);
  t.mock.method(Booking, 'count', async () => 2);
  t.mock.method(Booking, 'findAndCountAll', async () => ({ rows: [], count: 0 }));
  let body;
  await bookingController.salesOverview(
    { event: { id: 9, category: 'music-concert' }, query: {} },
    { json: (value) => { body = value; return value; }, status() { return this; } },
  );
  assert.equal(body.summary.revenue, 70000);
  assert.equal(body.summary.paidTickets, 3);
  assert.equal(body.summary.complimentaryTickets, 1);
  assert.equal(body.summary.pendingPayments, 2);
  assert.equal(body.summary.bestSeller.name, 'Standard');
  assert.equal(body.summary.topRevenue.name, 'VIP');
  assert.equal(body.tiers.find((tier) => tier.name === 'VIP').revenue, 50000);
});

test('ticket events keep their type-specific information structured', () => {
  const samples = {
    movie: { movieTitle: 'The Great Film', language: 'English', rating: 'PG-13', runtime: '2h 10m' },
    'sports-marathon': { distance: '10 km', route: 'City centre', cutoffTime: '4 hours' },
    'comedy-show': { performers: 'A. Comedian', ageRestriction: '18+', showDuration: '90 minutes' },
    'music-concert': { performers: 'The Band', genre: 'Afro-pop', doorsOpen: '6:00 PM' },
  };
  for (const category of bookingCategories) {
    const parsed = parseBookingDetails(category, samples[category]);
    assert.equal(parsed.error, null);
    assert.ok(formatBookingDetails(category, parsed.details).length > 0);
  }
  assert.match(parseBookingDetails('movie', {}).error, /film title/i);
});

test('ticket renderer creates a landscape QR ticket with event-specific content', async () => {
  const input = {
    booking: { id: 17, reference: 'BOOKING-TEST', source: 'SPLASHPAY', amount: 35000 },
    guest: { guestName: 'Attendee Example', qrToken: 'a'.repeat(48) },
    event: {
      id: 4,
      category: 'movie',
      eventName: 'Outdoor Film Night',
      description: 'An evening screening under the stars.',
      bookingDetails: { movieTitle: 'The Great Film', language: 'English', rating: 'PG-13', runtime: '2h 10m' },
      eventDate: new Date('2027-06-15T16:00:00Z'),
      venue: 'Central Park',
      venueAddress: 'Dar es Salaam',
    },
    tier: { name: 'Premium' },
  };
  const svg = ticketSvg(input);
  for (const value of ['Outdoor Film Night', 'GREAT', 'PG-13', '2h 10m', 'Attendee Example', 'Premium']) {
    assert.ok(svg.includes(value), `ticket should include ${value}`);
  }
  const image = await renderTicket(input);
  const metadata = await sharp(image).metadata();
  assert.equal(metadata.width, 1800);
  assert.equal(metadata.height, 660);
});

test('ticket design and colour are saved for all booking categories', async (t) => {
  const saved = [];
  t.mock.method(Event, 'create', async (values) => {
    saved.push(values);
    return { id: saved.length };
  });
  const fields = {
    movie: { movieTitle: 'Film' },
    'sports-marathon': { distance: '10 km' },
    'comedy-show': { performers: 'Comedian' },
    'music-concert': { performers: 'Band' },
  };
  const submit = async (category, overrides = {}) => {
    const body = {
      category, eventName: 'Sample event', eventDate: '2027-06-15T19:00',
      venue: 'City Hall', ticketColor: '#0E4EB2', ticketDesign: 'spotlight',
      ...fields[category], ...overrides,
    };
    const res = {
      status(code) { this.code = code; return this; },
      json(value) { this.body = value; return this; },
    };
    await eventController.createEvent({ body, session: { userId: 1 } }, res);
    return res;
  };
  for (const category of bookingCategories) {
    const response = await submit(category);
    assert.equal(response.code, 201);
    assert.equal(saved.at(-1).accentColor, '#0e4eb2');
    assert.equal(saved.at(-1).bookingDetails.ticketDesign, 'spotlight');
  }
  assert.equal((await submit('movie', { ticketDesign: 'unknown' })).code, 422);
  assert.equal((await submit('movie', { ticketColor: 'red' })).code, 422);
  assert.equal(saved.length, 4);
});

test('ticket previews use the chosen artwork and colour with a non-entry QR code', async (t) => {
  let qrPayload;
  const original = QRCode.toBuffer;
  t.mock.method(QRCode, 'toBuffer', async (content, options) => {
    qrPayload = content;
    return original(content, options);
  });
  const result = {
    status(code) { this.code = code; return this; },
    set() { return this; },
    type(type) { this.contentType = type; return this; },
    send(value) { this.body = value; return this; },
  };
  await bookingController.previewTicket({ params: { design: 'marquee' }, query: { color: '#0e4eb2' } }, result);
  assert.equal(result.contentType, 'jpeg');
  assert.equal((await sharp(result.body).metadata()).width, 1800);
  assert.equal(qrPayload, 'SAMPLE TICKET - NOT VALID FOR ENTRY');
  await bookingController.previewTicket({ params: { design: 'other' }, query: { color: '#0e4eb2' } }, result);
  assert.equal(result.code, 400);
  const input = {
    booking: { source: 'SAMPLE', reference: 'SAMPLE' },
    guest: { guestName: 'Example' },
    event: { category: 'movie', eventName: 'Example', eventDate: new Date('2027-01-01'), venue: 'Hall', bookingDetails: { ticketDesign: 'marquee' }, accentColor: '#0e4eb2' },
    tier: { name: 'VIP' },
  };
  const marquee = ticketSvg(input);
  assert.match(marquee, /#0e4eb2/i);
  assert.match(marquee, /SAMPLE - NOT VALID/);
  input.event.bookingDetails.ticketDesign = 'spotlight';
  assert.notEqual(ticketSvg(input), marquee);
  input.event.accentColor = '#375534';
  assert.match(ticketSvg(input), /#375534/);
});

test('editing a booking event saves its ticket design and colour', async (t) => {
  t.mock.method(MessageJob, 'count', async () => 0);
  t.mock.method(Event, 'findByPk', async () => null);
  const event = {
    id: 999, category: 'movie', accentColor: '#0f2a1d',
    bookingDetails: { movieTitle: 'Film', ticketDesign: 'classic' },
    async update(values) { Object.assign(this, values); },
  };
  const res = {
    status(code) { this.code = code; return this; },
    json(value) { this.body = value; return this; },
  };
  const body = {
    eventName: 'Movie night', movieTitle: 'Film', eventDate: '2027-06-15T19:00',
    venue: 'City Hall', ticketDesign: 'marquee', ticketColor: '#F4A261',
  };
  await eventController.updateEvent({ event, body }, res);
  assert.equal(res.body.ok, true);
  assert.equal(event.bookingDetails.ticketDesign, 'marquee');
  assert.equal(event.accentColor, '#f4a261');
  await new Promise((resolve) => setImmediate(resolve));
  body.ticketDesign = 'invalid';
  await eventController.updateEvent({ event, body }, res);
  assert.equal(res.code, 422);
  assert.equal(event.bookingDetails.ticketDesign, 'marquee');
});

test('public booking shows the selected ticket sample and colour', async (t) => {
  t.mock.method(Event, 'findOne', async () => ({
    id: 8, eventName: 'Concert', category: 'music-concert', eventDate: new Date('2027-06-15'),
    venue: 'Hall', publicBookingToken: 'token', accentColor: '#f4a261',
    bookingDetails: { ticketDesign: 'spotlight', performers: 'The Band' },
  }));
  t.mock.method(TicketTier, 'findAll', async () => []);
  let locals;
  await bookingController.showPublicBooking({ params: { token: 'token' }, headers: {}, socket: {} }, {
    render(_view, values) { locals = values; },
  });
  const html = pug.renderFile(path.join(__dirname, '..', 'views', 'public-booking.pug'), locals);
  assert.match(html, /\/ticket-preview\/spotlight\?color=%23f4a261/);
});

test('booking webhook dispatch only matches generated ticket references', () => {
  assert.equal(bookingController.isBookingReference('BOOKING-123'), true);
  assert.equal(bookingController.isBookingReference('DF-123'), false);
  assert.equal(bookingController.isBookingReference(undefined), false);
});

test('public ticket pricing requires a positive whole amount', () => {
  assert.equal(bookingController.isPaidTicketPrice(0), false);
  assert.equal(bookingController.isPaidTicketPrice('0'), false);
  assert.equal(bookingController.isPaidTicketPrice(1), true);
  assert.equal(bookingController.isPaidTicketPrice('10000'), true);
  assert.equal(bookingController.isPaidTicketPrice(1.5), false);
});

test('standard, VIP and custom ticket prices can be created and shown to attendees', async (t) => {
  const tiers = [];
  t.mock.method(TicketTier, 'create', async (values) => {
    const tier = { ...values, id: tiers.length + 1, soldCount: 0, reservedCount: 0, active: true };
    tiers.push(tier);
    return tier;
  });
  const event = { id: 8, category: 'music-concert', publicBookingToken: 'token' };
  for (const [name, price] of [['Standard', 10000], ['VIP', 25000], ['VIP I', 50000], ['VIP II', 75000]]) {
    let status;
    let result;
    const res = {
      status(value) { status = value; return this; },
      json(value) { result = value; return this; },
    };
    await bookingController.createTier({ event, body: { name, price: String(price), capacity: '20' } }, res);
    assert.equal(status, 201);
    assert.equal(result.tier.name, name);
    assert.equal(result.tier.price, price);
  }
  const html = pug.renderFile(path.join(__dirname, '..', 'views', 'public-booking.pug'), {
    title: 'Tickets',
    event: {
      name: 'Concert', category: 'Music concerts', description: '', details: [],
      date: 'Tomorrow', venue: 'Hall', address: '', token: 'token',
      tiers: tiers.map((tier) => ({ ...tier, available: tier.capacity })),
    },
  });
  for (const text of ['Standard', 'VIP I', 'VIP II', 'TSh 10,000', 'TSh 25,000', 'TSh 50,000', 'TSh 75,000']) {
    assert.ok(html.includes(text), `booking page should include ${text}`);
  }
});

test('test payments issue unpaid tickets once, retry generation, and never bypass in production', async (t) => {
  const keys = ['NODE_ENV', 'TICKET_TEST_PAYMENTS', 'SPLASHPAY_API_KEY', 'SPLASHPAY_API_SECRET', 'SPLASHPAY_WEBHOOK_SECRET'];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => keys.forEach((key) => {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }));
  Object.assign(process.env, {
    NODE_ENV: 'development', TICKET_TEST_PAYMENTS: 'true',
    SPLASHPAY_API_KEY: '', SPLASHPAY_API_SECRET: '', SPLASHPAY_WEBHOOK_SECRET: '',
  });
  const event = { id: 8, userId: 5, category: 'movie', publicBookingToken: 'token' };
  const tier = {
    id: 1, name: 'VIP', price: 25000, capacity: 1, soldCount: 0, reservedCount: 0,
    async increment(field) { this[field] += 1; },
  };
  let booking;
  let guest;
  const jobs = [];
  const owner = { whatsappCredits: 1, async decrement() { this.whatsappCredits -= 1; } };
  let failGeneration = true;
  t.mock.method(console, 'error', () => {});
  t.mock.method(Event, 'findOne', async () => event);
  t.mock.method(TicketTier, 'findOne', async () => tier);
  t.mock.method(Booking, 'findAll', async () => []);
  t.mock.method(User, 'findByPk', async () => owner);
  t.mock.method(DeliveryLog, 'create', async () => ({ id: 10 }));
  t.mock.method(MessageJob, 'create', async (values) => { jobs.push(values); return values; });
  t.mock.method(Booking, 'findOne', async ({ where }) => booking?.idempotencyKey === where.idempotencyKey ? booking : null);
  t.mock.method(sequelize, 'transaction', async (callback) => callback({ LOCK: { UPDATE: 'UPDATE' } }));
  t.mock.method(Booking, 'create', async (values) => {
    booking = {
      ...values, id: 1, event, ticketTier: tier,
      async update(valuesToUpdate) { Object.assign(this, valuesToUpdate); },
    };
    return booking;
  });
  t.mock.method(Guest, 'create', async (values) => {
    guest = { ...values, id: 3, generatedCardUrl: '/generated-tickets/ticket-8-1-0.jpg',
      async update(valuesToUpdate) { Object.assign(this, valuesToUpdate); } };
    booking.guest = guest;
    return guest;
  });
  t.mock.method(Booking, 'findByPk', async () => {
    if (failGeneration) throw new Error('test generation failure');
    return booking;
  });
  const send = async (overrides = {}) => {
    const req = {
      params: { token: 'token' },
      body: { name: 'Test Attendee', phone: '0712345678', whatsappNumber: '0755555555', tierId: '1', idempotencyKey: 'a'.repeat(32) },
      headers: { host: 'localhost:3000' },
      socket: { remoteAddress: '127.0.0.1' },
      ...overrides,
    };
    const res = {
      status(code) { this.code = code; return this; },
      json(body) { this.body = body; return this; },
    };
    await bookingController.reserve(req, res);
    return res;
  };
  let response;
  process.env.TICKET_TEST_PAYMENTS = 'false';
  response = await send();
  assert.equal(response.code, 503);
  process.env.TICKET_TEST_PAYMENTS = 'true';
  process.env.NODE_ENV = 'production';
  response = await send();
  assert.equal(response.code, 503);
  process.env.NODE_ENV = 'development';

  response = await send();
  assert.equal(response.code, 503);
  assert.match(response.body.message, /ticket generation failed/i);
  assert.equal(booking.source, 'FREE');
  assert.equal(booking.amount, 0);
  assert.equal(booking.paidAt, null);
  assert.equal(tier.soldCount, 1);
  assert.equal(tier.reservedCount, 0);
  assert.equal(booking.whatsappNumber, '255755555555');
  assert.equal(owner.whatsappCredits, 0);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].kind, 'TICKET');

  failGeneration = false;
  response = await send();
  assert.equal(response.code, 200);
  assert.equal(response.body.testPayment, true);
  assert.equal(response.body.ticketUrl, `/c/${guest.qrToken}`);
  assert.equal(tier.soldCount, 1);
  assert.equal(jobs.length, 1);
  assert.match(ticketSvg({ booking, guest, event: { ...event, eventName: 'Film', eventDate: new Date(), venue: 'Hall' }, tier }), /TEST TICKET - NO PAYMENT/);
  response = await send({ body: { name: 'Another Person', phone: '0712345678', whatsappNumber: '0755555555', tierId: '1', idempotencyKey: 'b'.repeat(32) } });
  assert.equal(response.code, 409);
  assert.match(response.body.message, /sold out/i);
});

test('check-in accepts legacy UUID and new 48-character QR tokens', () => {
  const legacyToken = '123e4567-e89b-12d3-a456-426614174000';
  const ticketToken = 'a'.repeat(48);
  assert.equal(checkinController.extractToken(legacyToken), legacyToken);
  assert.equal(checkinController.extractToken(`https://events.example/verify-checkin/${ticketToken}`), ticketToken);
});

test('SplashPay accepts booking customer details and booking metadata without a user account', async (t) => {
  let request;
  t.mock.method(global, 'fetch', async (_url, options) => {
    request = options;
    return { ok: true, status: 200, json: async () => ({ code: 'PAYMENT_INITIATED' }) };
  });
  const result = await initiateMobileMoneyPayment({
    config: { baseUrl: 'https://payments.example.test' },
    amount: 25000,
    reference: 'BOOKING-reference',
    idempotencyKey: 'booking-key',
    phone: '255712345678',
    customerName: 'Test Attendee',
    metadata: { booking_id: 17, event_id: 4, ticket_tier_id: 2 },
  });
  assert.equal(result.ok, true);
  const payload = JSON.parse(request.body);
  assert.equal(payload.customer_name, 'Test Attendee');
  assert.equal(payload.phone, '255712345678');
  assert.deepEqual(payload.metadata, { booking_id: 17, event_id: 4, ticket_tier_id: 2 });
  assert.equal(request.headers['Idempotency-Key'], 'booking-key');
});

test('every ticket design keeps the master layout, adapts art to the event and shows the admission number', async () => {
  const { TICKET_DESIGNS: designs, sportKey } = require('../services/ticketDesignService');
  const base = (category, design, bookingDetails = {}) => ({
    booking: { id: 5, reference: 'REF', source: 'SPLASHPAY', amount: 1000 },
    guest: { guestName: 'Guest', qrToken: 'a'.repeat(48) },
    event: { category, eventName: 'Show', eventDate: new Date('2027-01-01'), venue: 'Hall', accentColor: '#0e4eb2', bookingDetails: { ticketDesign: design, ...bookingDetails } },
    tier: { name: 'VIP I' },
  });
  for (const design of designs) {
    const svg = ticketSvg(base('music-concert', design));
    assert.match(svg, /ADMISSION NO\. 0000 0000 0005/);
    assert.match(svg, /M1230 66V594/);
  }
  assert.equal(sportKey({ category: 'sports-marathon', bookingDetails: { distance: 'Boxing night' } }), 'boxing');
  assert.equal(sportKey({ category: 'sports-marathon', bookingDetails: { distance: '10 km' } }), 'running');
  assert.notEqual(ticketSvg(base('movie', 'classic')), ticketSvg(base('comedy-show', 'classic')));
});

