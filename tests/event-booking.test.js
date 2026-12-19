'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { Op } = require('sequelize');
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
const { verificationUrl } = require('../services/cardGeneratorService');
const sharp = require('sharp');
const QRCode = require('qrcode');
const checkinController = require('../controllers/checkinController');

const bookingCategories = ['movie', 'sports-marathon', 'comedy-show', 'music-concert', 'education', 'business'];

function mockCategorySchema(t, categories = CardTemplate.CATEGORIES) {
  const type = `ENUM(${categories.map((category) => `'${category}'`).join(',')})`;
  t.mock.method(sequelize.getQueryInterface(), 'describeTable', async () => ({ category: { type } }));
}

test('public event discovery limits the landing page and filters paginated events', async (t) => {
  const sample = {
    id: 1, eventName: 'Open Air Concert', category: 'music-concert', eventDate: new Date('2027-06-15T16:00:00Z'),
    venue: 'City Hall', venueAddress: 'Dar es Salaam', bookingDetails: { eventCover: '/uploads/cover.jpg' }, publicBookingToken: 'public-token',
  };
  let landingQuery;
  t.mock.method(Event, 'findAll', async (query) => { landingQuery = query; return [sample]; });
  let landing;
  await eventController.landing({ session: {} }, { render: (_view, values) => { landing = values; } });
  assert.equal(landingQuery.limit, 5);
  assert.equal(landingQuery.where.status, 'ACTIVE');
  assert.deepEqual(landingQuery.where.category[Op.in], bookingCategories);
  assert.equal(landingQuery.where.publicBookingToken[Op.ne], null);
  const home = pug.renderFile(path.join(__dirname, '..', 'views', 'landing.pug'), landing);
  assert.match(home, /href="\/e\/open-air-concert-1"/);
  assert.match(home, /class="discover-strip" role="region" aria-label="Latest events" tabindex="0"/);
  assert.match(home, /src="\/uploads\/cover.jpg"/);
  assert.match(home, /class="discover-card discover-card-horizontal"/);
  assert.match(home, /class="discover-date-badge"[^>]*>[\s\S]*?<strong>15<\/strong><small>Jun<\/small>/);
  assert.match(home, /City Hall, Dar es Salaam/);
  assert.match(home, /href="\/discover"/);

  let query;
  t.mock.method(Event, 'findAndCountAll', async (options) => { query = options; return { rows: [sample], count: 25 }; });
  for (const [filter, operator, direction] of [['upcoming', Op.gte, 'ASC'], ['past', Op.lt, 'DESC']]) {
    let locals;
    await eventController.discover({ query: { filter, page: '2' } }, { render: (_view, values) => { locals = values; } });
    assert.ok(query.where.eventDate[operator] instanceof Date);
    assert.equal(query.order[0][1], direction);
    assert.equal(query.offset, 12);
    assert.equal(locals.pages, 3);
    const html = pug.renderFile(path.join(__dirname, '..', 'views', 'discover.pug'), locals);
    assert.match(html, /href="\/e\/open-air-concert-1"/);
    assert.match(html, /filter=.*page=3/);
  }
  await eventController.discover({ query: {} }, { render: () => {} });
  assert.equal(query.order[0][0], 'createdAt');
  assert.equal(query.limit, 12);
});

test('landing event date badges use East Africa time and support events without covers', async (t) => {
  const sample = {
    id: 2, eventName: 'Midnight Film', category: 'movie', eventDate: new Date('2027-01-31T22:30:00Z'),
    venue: 'Cinema', bookingDetails: {}, publicBookingToken: 'token',
  };
  t.mock.method(Event, 'findAll', async () => [sample]);
  let locals;
  await eventController.landing({ session: {} }, { render: (_view, values) => { locals = values; } });
  const html = pug.renderFile(path.join(__dirname, '..', 'views', 'landing.pug'), locals);
  assert.match(html, /class="discover-cover-placeholder"/);
  assert.match(html, /class="discover-date-badge"[^>]*>[\s\S]*?<strong>1<\/strong><small>Feb<\/small>/);
  assert.match(html, /Monday, 1 February 2027, 01:30/);
});

test('landing showcases ticket samples for ticketed event categories', async (t) => {
  t.mock.method(Event, 'findAll', async () => []);
  let locals;
  await eventController.landing({ session: {} }, { render: (_view, values) => { locals = values; } });
  const html = pug.renderFile(path.join(__dirname, '..', 'views', 'landing.pug'), locals);
  for (const category of bookingCategories.slice(0, 4)) {
    assert.match(html, new RegExp(`<a class="strip-ticket-card"[^>]*><img src="/img/showcase/${category}-ticket\\.jpg"`));
    assert.ok(!html.includes(`/img/showcase/${category}.jpg?v=4`));
    const image = await sharp(path.join(__dirname, '..', 'public', 'img', 'showcase', `${category}-ticket.jpg`)).metadata();
    assert.equal(image.width, 1800);
    assert.equal(image.height, 660);
  }
  assert.match(html, /class="strip-ticket-stack"[^>]*>[\s\S]*?music-concert-ticket\.jpg[\s\S]*?movie-ticket\.jpg[\s\S]*?class="strip-ticket-stack"[^>]*>[\s\S]*?comedy-show-ticket\.jpg[\s\S]*?sports-marathon-ticket\.jpg/);
  assert.match(html, /category=education/);
  assert.match(html, /category=business/);
  assert.doesNotMatch(html, /Tickets for every kind of event/);
  assert.match(html, /\/img\/showcase\/birthday\.jpg\?v=4/);
});

test('landing navigation retains section links and the invitation card hero', async (t) => {
  t.mock.method(Event, 'findAll', async () => []);
  let locals;
  await eventController.landing({ session: {} }, { render: (_view, values) => { locals = values; } });
  const html = pug.renderFile(path.join(__dirname, '..', 'views', 'landing.pug'), locals);
  assert.match(html, /<details class="nav-more">/);
  assert.match(html, /<details class="mobile-nav">/);
  assert.match(html, /aria-label="More navigation links"/);
  assert.match(html, /id="landingThemeToggle"[^>]*aria-label="Dark theme"/);
  for (const section of ['latest-events', 'how', 'occasions', 'packages', 'about', 'delivery', 'contact']) {
    assert.match(html, new RegExp(`href="#${section}"`));
    assert.match(html, new RegExp(`id="${section}"`));
  }
  assert.match(html, /class="hero-stack"/);
  for (const card of ['birthday', 'graduation', 'wedding']) {
    assert.match(html, new RegExp(`/img/showcase/${card}\\.jpg\\?v=4`));
  }
  assert.match(html, /SAMPLE — ADMIT 2/);
  assert.match(html, /href="#how"[^>]*>See how it works/);
});

test('ticket event cover uploads can be created, replaced and removed', async (t) => {
  mockCategorySchema(t);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'event-cover-test-'));
  const files = ['first.png', 'next.png', 'bad.png'].map((name) => path.join(dir, name));
  t.after(async () => {
    for (const file of files) {
      try { await fs.unlink(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    await fs.rmdir(dir);
  });
  for (const file of files.slice(0, 2)) {
    await sharp({ create: { width: 4, height: 4, channels: 3, background: '#375534' } }).png().toFile(file);
  }
  await fs.writeFile(files[2], 'not an image');
  let created;
  t.mock.method(Event, 'create', async (values) => { created = values; return { id: 1 }; });
  const file = (index) => ({ path: files[index], filename: `${path.basename(dir)}-${path.basename(files[index])}`, mimetype: 'image/png' });
  const body = { category: 'movie', eventName: 'Film night', movieTitle: 'Film', eventDate: '2027-06-15T19:00', venue: 'City Hall' };
  const response = () => ({ status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } });
  const createRes = response();
  await eventController.createEvent({ body, files: { eventCover: [file(0)] }, session: { userId: 1 } }, createRes);
  assert.equal(createRes.code, 201);
  assert.equal(created.bookingDetails.eventCover, `/uploads/${path.basename(dir)}-first.png`);
  const invalidRes = response();
  await eventController.createEvent({ body, files: { eventCover: [file(2)] }, session: { userId: 1 } }, invalidRes);
  assert.equal(invalidRes.code, 422);
  await assert.rejects(fs.stat(files[2]), { code: 'ENOENT' });

  t.mock.method(MessageJob, 'count', async () => 0);
  t.mock.method(Event, 'findByPk', async () => null);
  const event = { id: 999, category: 'movie', accentColor: '#0f2a1d', bookingDetails: { movieTitle: 'Film', ticketLogo: '/uploads/logo.png' }, async update(values) { Object.assign(this, values); } };
  await eventController.updateEvent({ event, body, files: { eventCover: [file(1)] } }, response());
  assert.equal(event.bookingDetails.eventCover, `/uploads/${path.basename(dir)}-next.png`);
  assert.equal(event.bookingDetails.ticketLogo, '/uploads/logo.png');
  await new Promise((resolve) => setImmediate(resolve));
  await eventController.updateEvent({ event, body }, response());
  assert.equal(event.bookingDetails.eventCover, `/uploads/${path.basename(dir)}-next.png`);
  await new Promise((resolve) => setImmediate(resolve));
  await eventController.updateEvent({ event, body: { ...body, removeEventCover: 'true' } }, response());
  assert.equal(event.bookingDetails.eventCover, undefined);
  await new Promise((resolve) => setImmediate(resolve));
});

test('event creation accepts a cover and ticket logo together through the multipart route', async (t) => {
  mockCategorySchema(t);
  const express = require('express');
  const app = express();
  app.use((req, _res, next) => { req.session = { userId: 1 }; next(); });
  app.use('/api', require('../routes/apiRoutes'));
  app.use((error, _req, res, _next) => res.status(500).json({ message: error.message }));
  let created;
  t.mock.method(User, 'findByPk', async (id) => ({ id, authVersion: 0, loginPermanentlyLocked: false }));
  t.mock.method(Event, 'create', async (values) => { created = values; return { id: 1 }; });
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    for (const url of [created?.bookingDetails?.eventCover, created?.bookingDetails?.ticketLogo].filter(Boolean)) {
      await fs.unlink(path.join(__dirname, '..', 'public', 'uploads', path.basename(url)));
    }
  });
  const image = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#375534' } }).png().toBuffer();
  const form = new FormData();
  for (const [key, value] of Object.entries({ category: 'movie', eventName: 'Film night', movieTitle: 'Film', eventDate: '2027-06-15T19:00', venue: 'City Hall' })) form.append(key, value);
  form.append('eventCover', new Blob([image], { type: 'image/png' }), 'cover.png');
  form.append('ticketLogo', new Blob([image], { type: 'image/png' }), 'logo.png');
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/events`, { method: 'POST', body: form });
  assert.equal(response.status, 201);
  assert.match(created.bookingDetails.eventCover, /^\/uploads\/bg-[a-f0-9]+\.png$/);
  assert.match(created.bookingDetails.ticketLogo, /^\/uploads\/bg-[a-f0-9]+\.png$/);
});

test('ticket event dashboards organize attendee records and ticket management', () => {
  const textStyle = { font: 'editorial', size: 22, format: 'as-entered', weight: 'regular' };
  for (const category of bookingCategories) {
    const event = {
      id: 1, eventName: 'Sample event', category, bookingToken: 'sample', bookingUrl: '/e/sample-event-1',
      accentColor: '#375534', meta: { label: 'Event' }, when: 'June 2027', venue: 'Hall',
      bookingDetails: { eventCover: '/uploads/event-cover.jpg' }, bookingDetailsRows: [],
      typographySettings: { title: textStyle, eventName: textStyle, details: textStyle },
    };
    const html = pug.renderFile(path.join(__dirname, '..', 'views', 'event-details.pug'), {
      title: event.eventName, event, adminMode: false, templates: [], swatches: [],
      smsProvider: 'log', waProvider: 'log', currentUserId: 1,
    });
    assert.match(html, /<header class="event-head has-cover"[^>]*><img src="\/uploads\/event-cover\.jpg" alt="Cover for Sample event">/);
    assert.match(html, /<div class="event-head-details"><h1>Sample event<\/h1>[\s\S]*?<\/header><div class="frame" id="eventPage"[\s\S]*?<div class="event-actions"[^>]*>[\s\S]*?Edit event[\s\S]*?Delete event[\s\S]*?Open gate scanner[\s\S]*?Export CSV[\s\S]*?Download PDF report/);
    assert.match(html, /id="publicBookingAddress" href="\/e\/sample-event-1"/);
    assert.match(html, /id="issuedTicketPager"[^>]*hidden/);
    assert.match(html, /id="issuedTicketPrev"/);
    assert.match(html, /id="issuedTicketNext"/);
    for (const id of ['salesDashboard', 'salesAttendeeSection', 'ticketOptionsSection', 'complimentarySection', 'issuedTicketsSection']) {
      assert.match(html, new RegExp(`id="${id}"`));
      assert.match(html, new RegExp(`href="#${id}"`));
    }
    assert.match(html, /id="attendeeDetailsModal"[^>]*aria-labelledby="attendeeDetailsTitle"/);
    for (const id of ['attendeeDetailName', 'attendeeDetailTier', 'attendeeDetailPhone', 'attendeeDetailEmail', 'attendeeDetailWhatsApp', 'attendeeDetailDelivery', 'attendeeDetailTicket', 'attendeeDetailReference', 'attendeeDetailPaymentType', 'attendeeDetailAmount', 'attendeeDetailDate', 'attendeeDetailAttendance']) {
      assert.match(html, new RegExp(`id="${id}"`));
    }
    assert.match(html, category === 'sports-marathon' ? /Add a race distance/ : /Add a ticket price/);
  }
});

test('ticket event details omit the cover when none is uploaded', () => {
  const textStyle = { font: 'editorial', size: 22, format: 'as-entered', weight: 'regular' };
  const event = {
    id: 1, eventName: 'Sample event', category: 'movie', bookingToken: 'sample', bookingUrl: '/e/sample-event-1',
    accentColor: '#375534', meta: { label: 'Event' }, when: 'June 2027', venue: 'Hall',
    bookingDetails: {}, bookingDetailsRows: [],
    typographySettings: { title: textStyle, eventName: textStyle, details: textStyle },
  };
  const html = pug.renderFile(path.join(__dirname, '..', 'views', 'event-details.pug'), {
    title: event.eventName, event, adminMode: false, templates: [], swatches: [],
    smsProvider: 'log', waProvider: 'log', currentUserId: 1,
  });
  assert.doesNotMatch(html, /class="event-head has-cover"/);
});

test('short public event links and legacy links open the same active booking page', async (t) => {
  const express = require('express');
  const { publicEventUrl } = require('../utils/publicEventUrl');
  const event = {
    id: 8, eventName: 'Café Concert', category: 'music-concert', status: 'ACTIVE',
    eventDate: new Date('2027-06-15'), venue: 'Hall', publicBookingToken: 'legacy-token',
    bookingDetails: {}, accentColor: '#375534',
  };
  assert.equal(publicEventUrl(event), '/e/cafe-concert-8');
  assert.equal(publicEventUrl({ id: 9, eventName: '🎵' }), '/e/event-9');
  assert.ok(publicEventUrl({ id: 10, eventName: 'a'.repeat(160) }).length < 60);
  t.mock.method(Event, 'findOne', async ({ where }) => {
    const matchesId = where.id === String(event.id);
    const matchesToken = where.publicBookingToken === event.publicBookingToken;
    return where.status === event.status && event.publicBookingToken && (matchesId || matchesToken) ? event : null;
  });
  t.mock.method(TicketTier, 'findAll', async () => []);
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.session = {};
    res.render = (view, values) => res.json({ view, ...values });
    next();
  });
  app.use(require('../routes/webRoutes'));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const route of ['/e/cafe-concert-8', '/e/old-name-8', '/book/legacy-token']) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.event.name, event.eventName);
    assert.equal(body.event.token, 'legacy-token');
  }
  for (const route of ['/e/concert-0', '/e/concert-18446744073709551616', '/e/concert-9', `/e/${'a'.repeat(70)}-8`]) {
    assert.equal((await fetch(base + route)).status, 404);
  }
  const reservation = await fetch(base + '/book/legacy-token/reservations', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(reservation.status, 422);
  event.status = 'CANCELLED';
  assert.equal((await fetch(base + '/e/cafe-concert-8')).status, 404);
  event.status = 'ACTIVE';
  event.category = 'wedding';
  assert.equal((await fetch(base + '/e/cafe-concert-8')).status, 404);
  event.category = 'music-concert';
  event.publicBookingToken = null;
  assert.equal((await fetch(base + '/e/cafe-concert-8')).status, 404);
});

test('issued ticket QR codes identify the attendee and are accepted by the scanner', async (t) => {
  const token = 'a'.repeat(48);
  const original = QRCode.toBuffer;
  let scanned;
  t.mock.method(QRCode, 'toBuffer', async (content, options) => {
    scanned = content;
    return original(content, options);
  });
  const guest = { id: 8, eventId: 4, guestName: 'Attendee Example', qrToken: token, phoneNumber: '255712345678', cardType: 'Single' };
  t.mock.method(Event, 'findOne', async () => ({ id: 4 }));
  t.mock.method(Guest, 'findOne', async ({ where }) => where.qrToken === token ? guest : null);
  t.mock.method(Guest, 'update', async () => [1]);
  const input = {
    booking: { id: 17, reference: 'BOOKING-TEST', source: 'SPLASHPAY', amount: 35000 },
    guest,
    event: { id: 4, eventName: 'Sample event', eventDate: new Date('2027-06-15T16:00:00Z'), venue: 'Hall', bookingDetails: {} },
    tier: { name: 'Standard' },
  };
  for (const category of bookingCategories) {
    input.event.category = category;
    await renderTicket(input);
    assert.equal(scanned, verificationUrl(token));
    let response;
    await checkinController.verify(
      { body: { token: scanned, eventId: 4 }, session: { userId: 1 } },
      { json(value) { response = value; return this; } },
    );
    assert.equal(response.result, 'VALID');
  }
  guest.qrToken = '';
  await assert.rejects(renderTicket(input), /valid attendee QR token/);
});

test('opening an old ticket link regenerates the ticket before displaying it', async (t) => {
  const fs = require('fs/promises');
  const objectStorage = require('../services/objectStorageService');
  const token = 'b'.repeat(48);
  const event = {
    id: 4, category: 'movie', publicBookingToken: 'public', eventName: 'Film',
    eventDate: new Date('2027-06-15T16:00:00Z'), venue: 'Hall', bookingDetails: {},
  };
  const guest = {
    id: 8, qrToken: token, guestName: 'Attendee', event,
    generatedCardUrl: '/generated-tickets/ticket-4-17-0-v3.jpg',
    async update(values) { Object.assign(this, values); },
    async reload() {},
  };
  const booking = {
    id: 17, eventId: 4, status: 'CONFIRMED', source: 'COMPLIMENTARY',
    reference: 'BOOKING-TEST', tierName: 'Standard', event, guest, ticketTier: { id: 1 },
  };
  let written;
  t.mock.method(Guest, 'findOne', async () => guest);
  t.mock.method(Booking, 'findOne', async () => booking);
  t.mock.method(Booking, 'findByPk', async () => booking);
  t.mock.method(objectStorage, 'isEnabled', () => false);
  t.mock.method(fs, 'mkdir', async () => {});
  t.mock.method(fs, 'writeFile', async (file, buffer) => { written = { file, buffer }; });
  t.mock.method(fs, 'unlink', async () => {});
  let result;
  await checkinController.publicCardPage(
    { params: { token } },
    { render(view, locals) { result = { view, locals }; } },
  );
  assert.ok(written.buffer.length > 0);
  assert.match(result.locals.cardUrl, /ticket-4-17-0-v8\.jpg$/);
  assert.equal(result.view, 'card');
});

test('booking categories are valid Event and CardTemplate values', () => {
  for (const category of bookingCategories) {
    assert.ok(CardTemplate.CATEGORIES.includes(category));
    assert.ok(Event.rawAttributes.category.values.includes(category));
  }
});

test('outdated category schema refuses new categories without saving an invalid event', async (t) => {
  mockCategorySchema(t, CardTemplate.CATEGORIES.filter((category) => !['education', 'business'].includes(category)));
  const saved = [];
  t.mock.method(Event, 'create', async (values) => { saved.push(values); return { id: 8 }; });
  const errors = [];
  t.mock.method(console, 'error', (message) => errors.push(message));
  const response = () => ({
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  });
  const submit = async (category, extra = {}) => {
    const res = response();
    await eventController.createEvent({
      session: { userId: 3 },
      body: { category, eventName: 'Sample event', eventDate: '2027-06-15T19:00', venue: 'City Hall', ...extra },
    }, res);
    return res;
  };
  for (const category of ['education', 'business']) {
    const res = await submit(category);
    assert.equal(res.code, 503);
    assert.match(res.body.message, /temporarily unavailable/i);
  }
  assert.equal(saved.length, 0);
  assert.equal(errors.length, 2);
  assert.equal((await submit('movie', { movieTitle: 'Film' })).code, 201);
  assert.equal(saved[0].category, 'movie');
});

test('an event with an invalid stored category shows a helpful error', async (t) => {
  t.mock.method(console, 'error', () => {});
  const result = {
    status(code) { this.code = code; return this; },
    render(view, locals) { this.view = view; this.locals = locals; return this; },
  };
  await eventController.showEvent({ event: { id: 19, category: '' } }, result);
  assert.equal(result.code, 409);
  assert.equal(result.view, 'error');
  assert.match(result.locals.message, /contact the administrator/i);
});

test('educational and business events support creation, editing and ticket artwork', async (t) => {
  mockCategorySchema(t);
  const saved = [];
  t.mock.method(Event, 'create', async (values) => { saved.push(values); return { id: 8 }; });
  t.mock.method(Event, 'findByPk', async () => null);
  t.mock.method(MessageJob, 'count', async () => 0);
  const response = () => ({
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  });
  for (const category of ['education', 'business']) {
    const body = {
      category, eventName: 'Professional Forum', eventDate: '2027-06-15T19:00', venue: 'City Hall',
      topic: 'Leadership', speakers: 'Guest speaker', eventFormat: 'Workshop',
      ticketDesign: 'corporate', ticketColor: '#375534',
    };
    const created = response();
    await eventController.createEvent({ body, session: { userId: 3 } }, created);
    assert.equal(created.code, 201);
    assert.match(saved.at(-1).publicBookingToken, /^[a-f0-9]{64}$/);
    assert.deepEqual(saved.at(-1).bookingDetails, { topic: 'Leadership', speakers: 'Guest speaker', eventFormat: 'Workshop', ticketDesign: 'corporate' });
    const event = { ...saved.at(-1), id: 8, async update(values) { Object.assign(this, values); } };
    const updated = response();
    await eventController.updateEvent({ event, body: { ...body, topic: 'New topic' } }, updated);
    assert.equal(updated.body.ok, true);
    assert.equal(event.bookingDetails.topic, 'New topic');
    const svg = ticketSvg({
      booking: { source: 'SAMPLE', reference: 'SAMPLE' },
      guest: { guestName: 'Guest' }, event: { ...event, eventDate: new Date(), bookingDetails: event.bookingDetails },
      tier: { name: 'Standard' },
    });
    assert.match(svg, category === 'education' ? />EDUCATION</ : />BUSINESS</);
    assert.match(svg, /New topic/);
    assert.equal(parseBookingDetails(category, {}).error, null);
    assert.match(parseBookingDetails(category, { topic: 'x'.repeat(161) }).error, /topic/i);
    await new Promise((resolve) => setImmediate(resolve));
  }
});

test('educational and business events use public booking and ticket tiers', async (t) => {
  const guestController = require('../controllers/guestController');
  let event;
  t.mock.method(Event, 'findOne', async () => event);
  t.mock.method(TicketTier, 'findAll', async () => []);
  t.mock.method(TicketTier, 'create', async (values) => ({ ...values, id: 2, soldCount: 0, reservedCount: 0, active: true }));
  const response = () => ({
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
    render(view, locals) { this.view = view; this.locals = locals; return this; },
  });
  for (const category of ['education', 'business']) {
    event = {
      id: 8, eventName: 'Professional Forum', category, status: 'ACTIVE', publicBookingToken: 'token',
      eventDate: new Date('2027-06-15'), venue: 'City Hall', bookingDetails: { topic: 'Leadership' },
    };
    const tier = response();
    await bookingController.createTier({ event, body: { name: 'Standard', price: '10000', capacity: '20' } }, tier);
    assert.equal(tier.code, 201);
    assert.equal(tier.body.tier.price, 10000);
    const publicPage = response();
    await bookingController.showPublicBooking({ params: { token: 'token' }, headers: {}, socket: {} }, publicPage);
    assert.equal(publicPage.view, 'public-booking');
    assert.equal(publicPage.locals.event.ticketCategory, category);
    assert.equal(publicPage.locals.event.details[0].value, 'Leadership');
    const invitation = response();
    await guestController.add({ event, body: {} }, invitation);
    assert.equal(invitation.code, 409);
  }
});

test('ticket category migration preserves existing enum values and rejects unexpected schemas', async (t) => {
  const { migrateTicketCategories } = require('../scripts/migrateTicketCategories');
  const query = sequelize.getQueryInterface();
  const old = bookingCategories.slice(0, 4);
  const prior = CardTemplate.CATEGORIES.filter((category) => !['education', 'business'].includes(category));
  const enumType = (values) => `ENUM(${values.map((value) => `'${value}'`).join(',')})`;
  const columns = {
    events: { category: { type: enumType(prior), allowNull: false, defaultValue: null } },
    card_templates: { category: { type: enumType(prior), allowNull: false, defaultValue: null } },
  };
  assert.ok(old.every((category) => prior.includes(category)));
  const changes = [];
  t.mock.method(sequelize, 'getDialect', () => 'mysql');
  t.mock.method(query, 'describeTable', async (table) => columns[table]);
  t.mock.method(query, 'changeColumn', async (table, field, definition) => {
    changes.push([table, field]);
    columns[table].category.type = enumType(definition.type.values);
  });
  await migrateTicketCategories();
  assert.deepEqual(changes, [['events', 'category'], ['card_templates', 'category']]);
  await migrateTicketCategories();
  assert.equal(changes.length, 2);
  columns.card_templates.category.type = "ENUM('unexpected')";
  await assert.rejects(migrateTicketCategories(), /card_templates\.category/);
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

test('issued tickets are paginated by event, newest first, with ten per page', async (t) => {
  const bookings = Array.from({ length: 23 }, (_, index) => ({
    id: 23 - index, eventId: 9, status: 'CONFIRMED', reference: `BOOKING-${23 - index}`,
    customerName: `Guest ${23 - index}`, phoneNumber: '255700000001', tierName: 'Standard',
    source: 'SPLASHPAY', guest: { qrToken: 'a'.repeat(48), attendanceStatus: 'INVITED', whatsappStatus: 'SENT' },
  }));
  bookings.push({ id: 100, eventId: 10, status: 'CONFIRMED' }, { id: 101, eventId: 9, status: 'PENDING' });
  t.mock.method(TicketTier, 'findAll', async () => []);
  t.mock.method(Booking, 'count', async ({ where }) => bookings.filter((b) => b.eventId === where.eventId && b.status === where.status).length);
  t.mock.method(Booking, 'findAll', async (query) => {
    if (query.where.status === 'REVIEW') return [];
    assert.deepEqual(query.order, [['createdAt', 'DESC'], ['id', 'DESC']]);
    assert.equal(query.limit, 10);
    return bookings.filter((b) => b.eventId === query.where.eventId && b.status === query.where.status)
      .slice(query.offset, query.offset + query.limit);
  });
  const event = { id: 9, eventName: 'Concert', publicBookingToken: 'token' };
  const run = async (ticketPage) => {
    let result;
    await bookingController.listTiers({ event, query: { ticketPage } }, { json: (body) => { result = body; } });
    return result;
  };
  for (const [input, page, count, first] of [['1', 1, 10, 'BOOKING-23'], ['2', 2, 10, 'BOOKING-13'], ['999', 3, 3, 'BOOKING-3'], ['invalid', 1, 10, 'BOOKING-23']]) {
    const result = await run(input);
    assert.deepEqual(result.ticketPagination, { page, pageSize: 10, pages: 3, total: 23 });
    assert.equal(result.tickets.length, count);
    assert.equal(result.tickets[0].reference, first);
    assert.equal(result.tickets[0].ticketUrl, `/c/${'a'.repeat(48)}`);
  }
  event.id = 11;
  const empty = await run('2');
  assert.deepEqual(empty.ticketPagination, { page: 1, pageSize: 10, pages: 1, total: 0 });
  assert.deepEqual(empty.tickets, []);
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
  t.mock.method(Booking, 'findAndCountAll', async () => ({
    rows: [
      { reference: 'BOOKING-1', customerName: 'Amina Example', phoneNumber: '255700000001', email: 'amina@example.test',
        whatsappNumber: '255700000002', tierName: 'Standard', amount: 10000, source: 'SPLASHPAY',
        guest: { qrToken: 'a'.repeat(48), whatsappStatus: 'SENT', attendanceStatus: 'ATTENDED' } },
      { reference: 'BOOKING-2', customerName: 'Guest', phoneNumber: '255700000003', tierName: 'VIP', amount: 0, source: 'COMPLIMENTARY', guest: null },
    ],
    count: 2,
  }));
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
  assert.equal(body.attendees[0].email, 'amina@example.test');
  assert.equal(body.attendees[0].whatsappNumber, '255700000002');
  assert.equal(body.attendees[0].whatsappStatus, 'SENT');
  assert.equal(body.attendees[0].ticketUrl, `/c/${'a'.repeat(48)}`);
  assert.equal(body.attendees[1].ticketUrl, null);
});

test('attendee search uses indexed prefixes and returns at most 20 results per page', async (t) => {
  t.mock.method(TicketTier, 'findAll', async () => []);
  t.mock.method(Booking, 'findAll', async () => []);
  t.mock.method(Booking, 'count', async () => 0);
  let query;
  t.mock.method(Booking, 'findAndCountAll', async (options) => {
    query = options;
    return { rows: [], count: 40 };
  });
  let body;
  await bookingController.salesOverview(
    { event: { id: 9, category: 'movie' }, query: { q: 'Ami_%', page: '2' } },
    { json(value) { body = value; return this; } },
  );
  assert.equal(query.limit, 20);
  assert.equal(query.offset, 20);
  assert.equal(body.pageSize, 20);
  assert.deepEqual(query.where[Op.or], [
    { customerName: { [Op.like]: 'Ami\\_\\%%' } },
    { phoneNumber: { [Op.like]: 'Ami\\_\\%%' } },
  ]);
  assert.ok(Booking.options.indexes.some((index) => index.fields.join(',') === 'eventId,status,customerName'));
  assert.ok(Booking.options.indexes.some((index) => index.fields.join(',') === 'eventId,status,phoneNumber'));
});

test('ticket events keep their type-specific information structured', () => {
  const samples = {
    movie: { movieTitle: 'The Great Film', language: 'English', rating: 'PG-13', runtime: '2h 10m' },
    'sports-marathon': { distance: '10 km', route: 'City centre', cutoffTime: '4 hours' },
    'comedy-show': { performers: 'A. Comedian', ageRestriction: '18+', showDuration: '90 minutes' },
    'music-concert': { performers: 'The Band', genre: 'Afro-pop', doorsOpen: '6:00 PM' },
    education: { topic: 'Digital skills', speakers: 'Facilitator', eventFormat: 'Workshop' },
    business: { topic: 'Entrepreneurship', speakers: 'Business leader', eventFormat: 'Conference' },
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
  for (const value of ['The Great Film', 'PG-13', '2h 10m', 'Attendee Example', 'Premium']) {
    assert.ok(svg.includes(value), `ticket should include ${value}`);
  }
  const image = await renderTicket(input);
  const metadata = await sharp(image).metadata();
  assert.equal(metadata.width, 1800);
  assert.equal(metadata.height, 660);
});

test('movie tickets headline the film title and other tickets retain the event name', () => {
  const input = {
    booking: { id: 17, reference: 'BOOKING-TEST', source: 'SAMPLE' },
    guest: { guestName: 'Attendee' },
    event: {
      id: 4, category: 'movie', eventName: 'Festival Night',
      description: 'A special screening.',
      bookingDetails: { movieTitle: 'Feature Film', language: 'English', rating: 'PG-13', runtime: '2 hours' }, venue: 'City Hall',
    },
    tier: { name: 'Standard' },
  };
  const heading = (svg) => [...svg.matchAll(/<text x="920"[^>]*font-size="(?!22")[^"]+"[^>]*>([^<]*)<\/text>/g)]
    .map((match) => match[1]).join(' ');
  const movie = ticketSvg(input);
  assert.match(movie, /<title>Feature Film - event ticket<\/title>/);
  assert.equal(heading(movie), 'FEATURE FILM');
  assert.match(movie, /data-ticket-artwork="movie"/);
  assert.doesNotMatch(movie, /data-ticket-detail="(?:Film title|About the event)"/);
  for (const label of ['Language', 'Age rating', 'Runtime']) {
    assert.ok(movie.includes(`data-ticket-detail="${label}"`));
  }
  input.event.bookingDetails.movieTitle = '';
  assert.equal(heading(ticketSvg(input)), 'FESTIVAL NIGHT');
  input.event.category = 'music-concert';
  input.event.bookingDetails.movieTitle = 'Feature Film';
  const music = ticketSvg(input);
  assert.equal(heading(music), 'FESTIVAL NIGHT');
  assert.match(music, /data-ticket-detail="About the event"/);
});

test('ticket details wrap long words and shorten dense content without hiding fields', async () => {
  const topic = 'Learning'.repeat(10);
  const speakers = 'Facilitator'.repeat(7);
  const input = {
    booking: { id: 17, reference: 'BOOKING-TEST', source: 'SAMPLE', amount: 0 },
    guest: { guestName: 'Attendee Example' },
    event: {
      category: 'education', eventName: 'Educational workshop', eventDate: new Date('2027-06-15T16:00:00Z'),
      venue: 'City Hall', bookingDetails: { topic, speakers, eventFormat: 'Workshop' },
    },
    tier: { name: 'Standard' },
  };
  const detailValues = (svg) => Object.fromEntries([...svg.matchAll(/<g data-ticket-detail="([^"]+)">([\s\S]*?)<\/g>/g)].map((match) => [
    match[1], [...match[2].matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].slice(1).map((text) => text[1]).join(''),
  ]));
  const values = detailValues(ticketSvg(input));
  assert.equal(values.Topic, topic);
  assert.equal(values['Speakers or facilitators'], speakers);
  assert.equal(values.Format, 'Workshop');
  input.event.bookingDetails = { topic: 'W'.repeat(160), speakers: 'W'.repeat(255), eventFormat: 'W'.repeat(80) };
  input.event.description = 'D'.repeat(2000);
  const svg = ticketSvg(input);
  const dense = detailValues(svg);
  assert.match(svg, /<g data-ticket-artwork="education"[^>]*>[\s\S]*?<path/);
  for (const label of ['Topic', 'Speakers or facilitators', 'Format', 'About the event']) {
    assert.ok(dense[label].length > 1, `${label} remains visible`);
  }
  assert.ok(Object.values(dense).some((value) => value.endsWith('…')));
  const image = await renderTicket(input);
  const metadata = await sharp(image).metadata();
  assert.equal(metadata.width, 1800);
  assert.equal(metadata.height, 660);
});

test('ticket design and colour are saved for all booking categories', async (t) => {
  mockCategorySchema(t);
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
  assert.equal(saved.length, bookingCategories.length);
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
    bookingDetails: { ticketDesign: 'spotlight', performers: 'The Band', eventCover: '/uploads/cover.png' },
  }));
  t.mock.method(TicketTier, 'findAll', async () => []);
  let locals;
  await bookingController.showPublicBooking({ params: { token: 'token' }, headers: {}, socket: {} }, {
    render(_view, values) { locals = values; },
  });
  const html = pug.renderFile(path.join(__dirname, '..', 'views', 'public-booking.pug'), locals);
  assert.match(html, /\/ticket-preview\/spotlight\?color=%23f4a261/);
  assert.match(html, /src="\/uploads\/cover.png"/);
  assert.match(html, /class="public-event-hero"/);
  assert.match(html, /class="frame public-event-hero-content"[\s\S]*?<h1>Concert<\/h1>/);
  assert.match(html, /class="public-event-hero-details"[^>]*>[\s\S]*?<h1>Concert<\/h1>/);
  assert.match(html, /class="public-ticket-panel"/);
});

test('public event brief highlights the available details for each event category', () => {
  const cases = [
    ['movie', 'The screening', { movieTitle: 'The Great Film', language: 'English', rating: 'PG-13', runtime: '2h 10m' }],
    ['sports-marathon', 'Race &amp; sport details', { distance: '21 km', route: 'Coastal Road', cutoffTime: '4 hours' }],
    ['comedy-show', 'On the bill', { performers: 'A. Comedian', ageRestriction: '18+', showDuration: '90 minutes' }],
    ['music-concert', 'The lineup', { performers: 'The Band', genre: 'Afro-pop', doorsOpen: '6:00 PM' }],
    ['education', 'What you will learn', { topic: 'Digital skills', speakers: 'A. Facilitator', eventFormat: 'Workshop' }],
    ['business', 'About the event', { topic: 'Entrepreneurship', speakers: 'A. Speaker', eventFormat: 'Conference' }],
  ];
  const event = {
    name: 'Sample event', category: 'Event', description: 'Join us for the event.',
    date: 'Tomorrow', venue: 'Hall', address: '', token: 'token', tiers: [],
  };
  for (const [category, heading, details] of cases) {
    const formatted = formatBookingDetails(category, details);
    const html = pug.renderFile(path.join(__dirname, '..', 'views', 'public-booking.pug'), {
      title: 'Tickets', event: { ...event, ticketCategory: category, details: formatted },
    });
    assert.match(html, new RegExp(`<h2 id="publicEventDetailsTitle">${heading}</h2>`));
    assert.match(html, new RegExp(`<div class="public-event-detail is-featured"><dt>${formatted[0].label}</dt><dd>${formatted[0].value}</dd></div>`));
    for (const { label, value } of formatted) {
      assert.ok(html.includes(`<dt>${label}</dt><dd>${value}</dd>`));
    }
    assert.match(html, /Join us for the event\./);
  }
  const render = (values) => pug.renderFile(path.join(__dirname, '..', 'views', 'public-booking.pug'), {
    title: 'Tickets', event: { ...event, ticketCategory: 'movie', ...values },
  });
  assert.doesNotMatch(render({ description: '', details: [] }), /public-event-brief/);
  assert.match(render({ details: [] }), /class="public-event-brief"[^>]*>[\s\S]*Join us for the event/);
  const partial = render({ description: '', details: formatBookingDetails('movie', { movieTitle: 'Film' }) });
  assert.match(partial, /<dt>Film title<\/dt><dd>Film<\/dd>/);
  assert.doesNotMatch(partial, /<dt>Language<\/dt>/);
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
  const event = { id: 8, eventName: 'Concert', category: 'music-concert', publicBookingToken: 'token' };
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
    assert.equal(result.bookingUrl, '/e/concert-8');
  }
  const html = pug.renderFile(path.join(__dirname, '..', 'views', 'public-booking.pug'), {
    title: 'Tickets',
    event: {
      name: 'Concert', category: 'Music concerts', description: '', details: [],
      date: 'Tomorrow', venue: 'Hall', address: '', token: 'token',
      tiers: tiers.map((tier) => ({ ...tier, available: tier.capacity })),
    },
  });
  assert.doesNotMatch(html, /class="public-event-hero"/);
  assert.match(html, /<h1>Concert<\/h1>/);
  assert.match(html, /id="publicBookingForm"/);
  for (const text of ['Standard', 'VIP I', 'VIP II', 'TSh 10,000', 'TSh 25,000', 'TSh 50,000', 'TSh 75,000']) {
    assert.ok(html.includes(text), `booking page should include ${text}`);
  }
});

test('test payments issue unpaid tickets once, retry generation, and never bypass in production', async (t) => {
  t.mock.method(fs, 'mkdir', async () => {});
  t.mock.method(fs, 'writeFile', async () => {});
  t.mock.method(fs, 'unlink', async () => {});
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
    for (const [category, expected, details] of [
      ['education', 'education', { topic: 'A'.repeat(160), speakers: 'B'.repeat(255), eventFormat: 'Workshop' }],
      ['business', 'business', { topic: 'Business', speakers: 'Speaker' }],
      ['music-concert', 'music', { performers: 'Artist' }],
      ['comedy-show', 'comedy', { performers: 'Comedian' }],
      ['movie', 'movie', { movieTitle: 'Film' }],
      ['sports-marathon', 'running', { distance: '10 km' }],
      ['sports-marathon', 'football', { distance: 'Football' }],
      ['sports-marathon', 'basketball', { distance: 'Basketball' }],
      ['sports-marathon', 'boxing', { distance: 'Boxing' }],
      ['sports-marathon', 'cycling', { distance: 'Cycling' }],
    ]) {
      assert.match(ticketSvg(base(category, design, details)), new RegExp(`<g data-ticket-artwork="${expected}"[^>]*>`));
    }
  }
  assert.equal(sportKey({ category: 'sports-marathon', bookingDetails: { distance: 'Boxing night' } }), 'boxing');
  assert.equal(sportKey({ category: 'sports-marathon', bookingDetails: { distance: '10 km' } }), 'running');
  assert.notEqual(ticketSvg(base('movie', 'classic')), ticketSvg(base('comedy-show', 'classic')));
});

