'use strict';
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { Event, User, Guest, DeliveryLog, PackagePurchase, Booking } = require('../models');
const payments = require('../controllers/paymentController');
const checkin = require('../controllers/checkinController');
const { loadAccessibleEvent } = require('../middleware/auth');

async function serve(t, app) {
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  return `http://127.0.0.1:${server.address().port}`;
}

function response() {
  return {
    code: 200,
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('every event-specific API route applies event ownership middleware', () => {
  const router = require('../routes/apiRoutes');
  const eventRoutes = router.stack.filter((layer) => layer.route?.path.startsWith('/events/:id'));
  assert.ok(eventRoutes.length > 0);
  for (const layer of eventRoutes) {
    assert.ok(layer.route.stack.some((handler) => handler.handle === loadAccessibleEvent), layer.route.path);
  }
});

test('real event API routes require ownership and return only selected delivery fields', async (t) => {
  t.mock.method(User, 'findByPk', async (id) => ({ id, authVersion: 0, loginPermanentlyLocked: false }));
  t.mock.method(Event, 'findOne', async ({ where }) =>
    where.id === 8 && (where.userId === 3 || where.userId === undefined) ? { id: 8, userId: 3 } : null);
  let logQuery;
  t.mock.method(DeliveryLog, 'findAll', async (query) => {
    logQuery = query;
    return [{ id: 1, guestId: 2, channel: 'SMS', status: 'SENT', sentAt: null, createdAt: null, providerResponse: 'private', eventId: 8 }];
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = req.headers['x-role'] === 'owner' ? { userId: 3 } :
      req.headers['x-role'] === 'other' ? { userId: 4 } :
        req.headers['x-role'] === 'admin' ? { adminAuthenticated: true } : {};
    next();
  });
  app.use('/api', require('../routes/apiRoutes'));
  const base = await serve(t, app);
  const request = (path, role, method = 'GET') => fetch(base + path, { method, headers: { 'x-role': role } });
  for (const [path, method] of [
    ['/api/events/8/delivery-logs', 'GET'],
    ['/api/events/8/guests', 'GET'],
    ['/api/events/8/ticket-tiers/9', 'DELETE'],
    ['/api/events/8/generate-cards', 'POST'],
    ['/api/events/8', 'DELETE'],
  ]) {
    assert.equal((await request(path, 'other', method)).status, 404);
    assert.equal((await request(path, 'none', method)).status, 401);
  }
  for (const role of ['owner', 'admin']) {
    const result = await request('/api/events/8/delivery-logs', role);
    assert.equal(result.status, 200);
    assert.deepEqual((await result.json()).logs[0], {
      id: 1, guestId: 2, channel: 'SMS', status: 'SENT', sentAt: null, createdAt: null,
    });
    assert.equal(logQuery.where.eventId, 8);
    assert.ok(!logQuery.attributes.includes('providerResponse'));
  }
});

test('purchase history is scoped to the signed-in user and omits payment internals', async (t) => {
  let query;
  t.mock.method(PackagePurchase, 'findAll', async (options) => {
    query = options;
    return [{
      packageName: 'Standard', amount: 10, smsCredits: 1, whatsappCredits: 1, status: 'SUCCESS',
      createdAt: null, userId: 2, phone: 'secret', providerResponse: 'secret', reference: 'secret',
    }];
  });
  const res = response();
  await payments.listPurchases({ session: { userId: 2 } }, res);
  assert.equal(query.where.userId, 2);
  assert.deepEqual(res.body.purchases[0], {
    packageName: 'Standard', amount: 10, smsCredits: 1, whatsappCredits: 1, status: 'SUCCESS', createdAt: null,
  });
});

test('scanner searches only within an accessible event', async (t) => {
  t.mock.method(Event, 'findOne', async ({ where }) => where.userId === 3 ? { id: 8, userId: 3 } : null);
  let guestQuery;
  t.mock.method(Guest, 'findOne', async (query) => { guestQuery = query; return null; });
  const token = 'a'.repeat(48);
  const res = response();
  await checkin.verify({ session: { userId: 3 }, body: { eventId: 8, token } }, res);
  assert.deepEqual(guestQuery.where, { qrToken: token, eventId: 8 });
  assert.equal(res.body.result, 'INVALID');
  guestQuery = null;
  const denied = response();
  await checkin.verify({ session: { userId: 4 }, body: { eventId: 8, token } }, denied);
  assert.equal(denied.code, 404);
  assert.equal(guestQuery, null);
});

test('API and booking status limits reject excess requests even without a session', async (t) => {
  t.mock.method(Booking, 'findOne', async () => null);
  const { app } = require('../app');
  const base = await serve(t, app);
  async function sendMany(path, count, options) {
    let responses = [];
    while (responses.length < count) {
      const batch = await Promise.all(Array.from({ length: Math.min(25, count - responses.length) }, () => fetch(base + path, options)));
      responses = responses.concat(batch);
    }
    return responses;
  }
  const api = await sendMany('/api/credits', 600);
  assert.ok(api.every((item) => item.status === 401));
  const limitedApi = await fetch(base + '/api/credits');
  assert.equal(limitedApi.status, 429);
  assert.match((await limitedApi.json()).message, /too many requests/i);
  assert.ok(limitedApi.headers.get('retry-after'));
  const booking = await sendMany('/booking/status/missing', 120);
  assert.ok(booking.every((item) => item.status === 404));
  assert.equal((await fetch(base + '/booking/status/missing')).status, 429);
  const webhookOptions = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' };
  const webhook = await sendMany('/webhooks/splashpay', 600, webhookOptions);
  assert.ok(webhook.every((item) => item.status === 401 || item.status === 503));
  assert.equal((await fetch(base + '/webhooks/splashpay', webhookOptions)).status, 429);
});

test('error pages are helpful and do not expose internal errors', async (t) => {
  const { app } = require('../app');
  const base = await serve(t, app);
  const missing = await fetch(base + '/this-page-does-not-exist');
  const notFound = await missing.text();
  assert.equal(missing.status, 404);
  assert.match(notFound, /404/);
  assert.match(notFound, /We couldn't find that page/);
  assert.match(notFound, /Back to home/);
  t.mock.method(Event, 'findAll', async () => { throw new Error('PRIVATE_DATABASE_FAILURE'); });
  const logged = [];
  t.mock.method(console, 'error', (error) => logged.push(error));
  const failed = await fetch(base + '/');
  const html = await failed.text();
  assert.equal(failed.status, 500);
  assert.match(html, /administrator is working/);
  assert.doesNotMatch(html, /PRIVATE_DATABASE_FAILURE|Server error/);
  assert.equal(logged.length, 1);
});
