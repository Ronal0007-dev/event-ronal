'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sequelize, User, Event, Guest, Booking, TicketTier, MessageJob, DeliveryLog } = require('../models');
const { enqueueTicketMessage, drainQueue } = require('../services/messageQueueService');
const { migrateTicketMessaging } = require('../scripts/migrateTicketMessaging');
const bookingController = require('../controllers/bookingController');
const { sendTicket } = require('../services/notificationService');

test('no WhatsApp credits records failure without preventing the ticket', async (t) => {
  const logs = [];
  t.mock.method(User, 'findByPk', async () => ({ whatsappCredits: 0 }));
  t.mock.method(DeliveryLog, 'create', async (values) => { logs.push(values); });
  t.mock.method(MessageJob, 'create', async () => { throw new Error('Should not enqueue without credit'); });
  const guest = { id: 3, async update(values) { Object.assign(this, values); } };
  await enqueueTicketMessage({ event: { id: 8, userId: 5 }, guest, transaction: { LOCK: { UPDATE: 'UPDATE' } } });
  assert.equal(guest.whatsappStatus, 'FAILED');
  assert.equal(logs[0].status, 'FAILED');
  assert.match(logs[0].providerResponse, /insufficient/i);
});

test('ticket delivery does not report success for log mode or a local download link', async (t) => {
  const keys = ['WHATSAPP_PROVIDER', 'APP_URL'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => keys.forEach((key) => {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }));
  const guest = { guestName: 'Guest', qrToken: 'a'.repeat(48), generatedCardUrl: '/generated-tickets/test.jpg' };
  const event = { eventName: 'Concert' };
  const booking = { whatsappNumber: '255755555555' };
  process.env.WHATSAPP_PROVIDER = 'log';
  let result = await sendTicket(guest, event, booking);
  assert.equal(result.ok, false);
  assert.equal(result.response.retryable, false);
  process.env.WHATSAPP_PROVIDER = 'reawap';
  process.env.APP_URL = 'http://localhost:3000';
  result = await sendTicket(guest, event, booking);
  assert.equal(result.ok, false);
  assert.match(result.response.error, /publicly reachable HTTPS/);
  assert.equal(result.response.retryable, false);
});

test('verified payment queues one ticket message, including on repeated webhooks', async (t) => {
  const event = { id: 8, userId: 5, eventName: 'Concert' };
  const tier = {
    id: 2, reservedCount: 1, soldCount: 0,
    async increment(field) { this[field] += 1; },
    async decrement(field) { this[field] -= 1; },
  };
  const owner = { whatsappCredits: 1, async decrement() { this.whatsappCredits -= 1; } };
  const jobs = [];
  const booking = {
    id: 1, eventId: 8, ticketTierId: 2, reference: 'BOOKING-123', tierName: 'VIP',
    customerName: 'Guest', phoneNumber: '255712345678', whatsappNumber: '255755555555',
    status: 'PENDING', amount: 25000, currency: 'TZS', expiresAt: new Date(Date.now() + 60000),
    event, ticketTier: tier,
    async update(values) { Object.assign(this, values); },
  };
  t.mock.method(Booking, 'findOne', async () => booking);
  t.mock.method(Booking, 'findByPk', async () => booking);
  t.mock.method(TicketTier, 'findByPk', async () => tier);
  t.mock.method(Event, 'findByPk', async () => event);
  t.mock.method(User, 'findByPk', async () => owner);
  t.mock.method(Guest, 'create', async (values) => {
    const guest = { ...values, id: 3, generatedCardUrl: '/generated-tickets/ticket-8-1-0-v6.jpg',
      async update(changes) { Object.assign(this, changes); } };
    booking.guest = guest;
    return guest;
  });
  t.mock.method(DeliveryLog, 'create', async () => ({ id: 9 }));
  t.mock.method(MessageJob, 'create', async (values) => { jobs.push(values); });
  t.mock.method(sequelize, 'transaction', async (callback) => callback({ LOCK: { UPDATE: 'UPDATE' } }));
  const payload = { event: 'payment.success', data: { reference: booking.reference, status: 'success', amount: 25000, currency: 'TZS' } };
  await bookingController.processPaymentWebhook(payload);
  await bookingController.processPaymentWebhook(payload);
  assert.equal(booking.status, 'CONFIRMED');
  assert.equal(tier.soldCount, 1);
  assert.equal(tier.reservedCount, 0);
  assert.equal(owner.whatsappCredits, 0);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].kind, 'TICKET');
  assert.equal(booking.guest.whatsappStatus, 'PENDING');
});

for (const credits of [1, 0]) {
  test(`complimentary issuance ${credits ? 'queues one WhatsApp message even on retry' : 'keeps the ticket available when credits are unavailable'}`, async (t) => {
    const event = { id: 8, userId: 5, category: 'music-concert', eventName: 'Concert' };
    const tier = { id: 2, name: 'VIP', capacity: 5, soldCount: 0, reservedCount: 0,
      async increment(field) { this[field] += 1; } };
    const owner = { whatsappCredits: credits, async decrement() { this.whatsappCredits -= 1; } };
    const jobs = [];
    const logs = [];
    let booking;
    t.mock.method(TicketTier, 'findOne', async () => tier);
    t.mock.method(Booking, 'findAll', async () => []);
    t.mock.method(Booking, 'findOne', async () => booking || null);
    t.mock.method(Booking, 'create', async (values) => {
      booking = { ...values, id: 1, event, ticketTier: tier, async update(changes) { Object.assign(this, changes); } };
      return booking;
    });
    t.mock.method(Booking, 'findByPk', async () => booking);
    t.mock.method(Guest, 'create', async (values) => {
      const guest = { ...values, id: 3, whatsappStatus: 'NOT_SENT', generatedCardUrl: '/generated-tickets/ticket-8-1-0-v6.jpg',
        async update(changes) { Object.assign(this, changes); } };
      booking.guest = guest;
      return guest;
    });
    t.mock.method(User, 'findByPk', async () => owner);
    t.mock.method(DeliveryLog, 'create', async (values) => { logs.push(values); return { id: 9 }; });
    t.mock.method(MessageJob, 'create', async (values) => { jobs.push(values); });
    t.mock.method(sequelize, 'transaction', async (callback) => callback({ LOCK: { UPDATE: 'UPDATE' } }));
    const response = () => ({ status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } });
    const req = { event, session: { userId: 5 }, body: { name: 'Guest', phone: '0712345678', tierId: '2', idempotencyKey: 'a'.repeat(32) } };
    const first = response();
    await bookingController.issueComplimentaryTicket(req, first);
    const retry = response();
    await bookingController.issueComplimentaryTicket(req, retry);
    assert.equal(first.code, 201);
    assert.equal(retry.code, 200);
    assert.equal(booking.whatsappNumber, '255712345678');
    assert.equal(tier.soldCount, 1);
    assert.equal(jobs.length, credits);
    assert.equal(logs.length, 1);
    assert.equal(booking.guest.whatsappStatus, credits ? 'PENDING' : 'FAILED');
    assert.match(first.body.message, credits ? /queued/ : /failed/);
    assert.equal(first.body.ticketUrl, `/c/${booking.guest.qrToken}`);
  });
}

for (const [provider, accepted] of [['reawap', true], ['reawap', false], ['whatsbox', true], ['whatsbox', false]]) {
  test(`ticket queue with ${provider} ${accepted ? 'sends the image and link to WhatsApp' : 'refunds credit when the provider rejects delivery'}`, async (t) => {
    const keys = ['WHATSAPP_PROVIDER', 'REAWAP_API_KEY', 'WHATSBOX_API_KEY', 'WHATSBOX_CHANNEL_ID', 'WHATSBOX_TICKET_TEMPLATE', 'APP_URL', 'MESSAGE_LANG'];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    t.after(() => keys.forEach((key) => {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }));
    Object.assign(process.env, {
      WHATSAPP_PROVIDER: provider, REAWAP_API_KEY: 'test-key', WHATSBOX_API_KEY: 'test-key',
      WHATSBOX_CHANNEL_ID: 'test-channel', WHATSBOX_TICKET_TEMPLATE: 'ticket_test',
      APP_URL: 'https://tickets.example', MESSAGE_LANG: 'en',
    });
    const event = { id: 8, userId: 5, eventName: 'Concert' };
    const guest = {
      id: 3, guestName: 'Guest', phoneNumber: '255712345678', qrToken: 'a'.repeat(48),
      generatedCardUrl: '/generated-tickets/ticket-8-1-0-v6.jpg',
      async reload() {},
    };
    const booking = {
      id: 1, eventId: 8, source: 'SPLASHPAY', status: 'CONFIRMED', whatsappNumber: '255755555555',
      event, guest, ticketTier: { id: 2 },
    };
    const job = {
      id: 7, eventId: 8, guestId: 3, userId: 5, deliveryLogId: 9, channel: 'WHATSAPP', kind: 'TICKET',
      status: 'QUEUED', attempts: 0, maxAttempts: 1, reservedCredit: true,
      async update(values) { Object.assign(this, values); },
    };
    let request;
    let refundCount = 0;
    let deliveryStatus;
    t.mock.method(global, 'fetch', async (_url, options) => {
      request = options;
      return {
        ok: accepted, status: accepted ? 202 : 400,
        text: async () => JSON.stringify(accepted ? { id: 'provider-id', direction: 'outbound', status: 'queued' } : { error: 'Rejected' }),
      };
    });
    t.mock.method(MessageJob, 'findAll', async () => []);
    t.mock.method(MessageJob, 'findOne', async () => job.status === 'QUEUED' ? job : null);
    t.mock.method(MessageJob, 'update', async () => { job.status = 'PROCESSING'; job.attempts += 1; return [1]; });
    t.mock.method(MessageJob, 'findByPk', async () => job);
    t.mock.method(Event, 'findByPk', async () => event);
    t.mock.method(Guest, 'findByPk', async () => guest);
    t.mock.method(Guest, 'update', async (values) => { Object.assign(guest, values); });
    t.mock.method(Booking, 'findOne', async () => booking);
    t.mock.method(Booking, 'findByPk', async () => booking);
    t.mock.method(DeliveryLog, 'update', async (values) => { deliveryStatus = values.status; });
    t.mock.method(User, 'update', async () => { refundCount += 1; });
    t.mock.method(sequelize, 'transaction', async (callback) => callback({ LOCK: { UPDATE: 'UPDATE' } }));
    await drainQueue();
    const payload = JSON.parse(request.body);
    assert.equal(payload.to, '+255755555555');
    if (provider === 'reawap') {
      assert.equal(payload.type, 'image');
      assert.equal(payload.mediaUrl, 'https://tickets.example/generated-tickets/ticket-8-1-0-v6.jpg');
      assert.match(payload.text, /https:\/\/tickets\.example\/c\/a{48}/);
      assert.equal(request.headers['Idempotency-Key'], 'event-invite-7');
    } else {
      assert.equal(payload.template_name, 'ticket_test');
      assert.equal(payload.channel_id, 'test-channel');
      assert.deepEqual(payload.components, [
        { type: 'HEADER', parameters: [{ type: 'image', image: { link: 'https://tickets.example/generated-tickets/ticket-8-1-0-v6.jpg' } }] },
        { type: 'BODY', parameters: ['Guest', 'Concert', `https://tickets.example/c/${'a'.repeat(48)}`].map((text) => ({ type: 'text', text })) },
      ]);
    }
    assert.equal(job.status, accepted ? 'COMPLETED' : 'FAILED');
    assert.equal(guest.whatsappStatus, accepted ? 'SENT' : 'FAILED');
    assert.equal(deliveryStatus, accepted ? 'SENT' : 'FAILED');
    assert.equal(refundCount, accepted ? 0 : 1);
  });
}

test('ticket messaging migration is additive, repeatable and rejects unexpected schemas', async (t) => {
  const tables = {
    bookings: {},
    message_jobs: { kind: { type: "ENUM('INVITATION','THANK_YOU')" } },
  };
  const operations = [];
  const query = {
    async describeTable(name) { return tables[name]; },
    async changeColumn(table, column) {
      operations.push(`${table}.${column}`);
      tables.message_jobs.kind.type = "ENUM('INVITATION','THANK_YOU','TICKET')";
    },
    async addColumn(table, column) {
      operations.push(`${table}.${column}`);
      tables.bookings.whatsappNumber = { type: 'VARCHAR(15)' };
    },
  };
  t.mock.method(sequelize, 'getQueryInterface', () => query);
  await migrateTicketMessaging();
  await migrateTicketMessaging();
  assert.deepEqual(operations, ['message_jobs.kind', 'bookings.whatsappNumber']);
  tables.message_jobs.kind.type = "ENUM('INVITATION','OTHER')";
  await assert.rejects(migrateTicketMessaging(), /unexpected message_jobs\.kind/i);
  assert.equal(operations.length, 2);
});
