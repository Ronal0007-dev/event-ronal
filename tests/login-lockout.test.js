'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const bcrypt = require('bcryptjs');
const pug = require('pug');
const path = require('node:path');
const { sequelize, User, Event } = require('../models');
const auth = require('../controllers/authController');
const admin = require('../controllers/adminController');
const accountEmail = require('../services/accountEmailService');
const { requireAuth, requireUserOrAdmin, loadAccessibleEvent } = require('../middleware/auth');
const { migrateLoginLockout } = require('../scripts/migrateLoginLockout');
const checkin = require('../controllers/checkinController');

function response() {
  return {
    code: 200,
    status(code) { this.code = code; return this; },
    render(view, locals) { this.view = view; this.locals = locals; return this; },
    redirect(url) { this.location = url; return this; },
    json(value) { this.body = value; return this; },
  };
}

function session() {
  return { regenerate(callback) { callback(null); }, save(callback) { callback(null); } };
}

function mockAccount(t) {
  const user = {
    id: 7, email: 'user@example.test', emailVerified: true, passwordHash: 'stored',
    failedLoginCount: 0, loginLockedUntil: null, loginPermanentlyLocked: false, authVersion: 0,
    async update(values) { Object.assign(this, values); },
  };
  t.mock.method(User, 'findOne', async ({ where }) => {
    if (where.email !== undefined && where.email !== user.email) return null;
    if (where.googleId !== undefined && where.googleId !== user.googleId) return null;
    return user;
  });
  t.mock.method(User, 'findByPk', async (id) => Number(id) === user.id ? user : null);
  t.mock.method(bcrypt, 'compare', async (password) => password === 'correct');
  let queue = Promise.resolve();
  t.mock.method(sequelize, 'transaction', (work) => {
    const result = queue.then(() => work({ LOCK: { UPDATE: 'UPDATE' } }));
    queue = result.catch(() => {});
    return result;
  });
  t.mock.method(accountEmail, 'sendSignInNotification', async () => {});
  return user;
}

test('five concurrent failures lock for five minutes and a later failure requires an administrator', async (t) => {
  const user = mockAccount(t);
  let now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const alerts = [];
  t.mock.method(accountEmail, 'sendSecurityNotification', async (_user, permanent, recipient) => alerts.push([permanent, recipient]));
  const login = async (password) => {
    const res = response();
    await auth.login({ body: { email: user.email, password }, session: session() }, res);
    return res;
  };
  const attempts = await Promise.all(Array.from({ length: 5 }, () => login('wrong')));
  assert.deepEqual(attempts.map((res) => res.code), [401, 401, 401, 401, 429]);
  assert.equal(user.failedLoginCount, 5);
  assert.equal(user.loginLockedUntil.getTime(), now + 300000);
  assert.equal(attempts[4].locals.lockUntil, now + 300000);
  const html = pug.renderFile(path.join(__dirname, '..', 'views', 'login.pug'), {
    ...attempts[4].locals, googleAuthEnabled: false, layoutMode: 'app',
  });
  assert.match(html, /id="loginLockCountdown"[^>]*data-lock-seconds="300"/);
  assert.equal((await login('correct')).code, 429);
  now += 300000;
  assert.equal((await login('wrong')).code, 403);
  assert.equal(user.loginPermanentlyLocked, true);
  assert.equal(user.authVersion, 1);
  assert.equal((await login('correct')).code, 403);
  assert.deepEqual(alerts, [[false, 'user'], [false, 'admin'], [true, 'user'], [true, 'admin']]);
});

test('successful sign-in after the waiting period clears the lockout state', async (t) => {
  const user = mockAccount(t);
  user.failedLoginCount = 5;
  user.loginLockedUntil = new Date(Date.now() - 1);
  const req = { body: { email: user.email, password: 'correct' }, session: session() };
  const res = response();
  await auth.login(req, res);
  assert.equal(res.location, '/dashboard');
  assert.equal(user.failedLoginCount, 0);
  assert.equal(user.loginLockedUntil, null);
  assert.equal(req.session.authVersion, 0);
});

test('security email failures are surfaced without preventing the lock', async (t) => {
  const user = mockAccount(t);
  user.failedLoginCount = 4;
  const recipients = [];
  t.mock.method(accountEmail, 'sendSecurityNotification', async (_user, _permanent, recipient) => {
    recipients.push(recipient);
    if (recipient === 'user') throw new Error('test delivery failure');
  });
  const res = response();
  await auth.login({ body: { email: user.email, password: 'wrong' }, session: session() }, res);
  assert.equal(res.code, 429);
  assert.ok(user.loginLockedUntil);
  assert.match(res.locals.error, /notification could not be sent/);
  assert.deepEqual(recipients, ['user', 'admin']);
});

test('locked accounts cannot bypass the lock with Google sign-in', async (t) => {
  const user = mockAccount(t);
  user.loginPermanentlyLocked = true;
  user.googleId = 'google-id';
  t.mock.method(globalThis, 'fetch', async (url) => ({
    ok: true, async json() {
      return String(url).includes('/token') ? { access_token: 'test-token' }
        : { sub: 'google-id', email: user.email, email_verified: true, name: 'Example User' };
    },
  }));
  const old = [process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET];
  process.env.GOOGLE_CLIENT_ID = 'test-client';
  process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
  t.after(() => {
    for (const [key, value] of [['GOOGLE_CLIENT_ID', old[0]], ['GOOGLE_CLIENT_SECRET', old[1]]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  const req = { session: { ...session(), googleOAuthState: 'state' }, query: { state: 'state', code: 'code' } };
  const res = response();
  await auth.googleAuthCallback(req, res);
  assert.equal(res.code, 403);
  assert.equal(req.session.userId, undefined);
});

test('administrator unlock requires a valid session token and does not revive old sessions', async (t) => {
  const user = mockAccount(t);
  user.failedLoginCount = 5;
  user.loginPermanentlyLocked = true;
  user.authVersion = 1;
  const token = 'a'.repeat(64);
  const req = { session: { adminActionToken: token }, params: { userId: '7' }, body: { token: 'bad', page: '2' } };
  const denied = response();
  await admin.unlockUser(req, denied);
  assert.equal(denied.code, 403);
  assert.equal(user.loginPermanentlyLocked, true);
  req.body.token = token;
  const unlocked = response();
  await admin.unlockUser(req, unlocked);
  assert.equal(unlocked.location, '/admin?page=2&unlocked=1');
  assert.equal(user.failedLoginCount, 0);
  assert.equal(user.loginPermanentlyLocked, false);
  assert.equal(user.authVersion, 1);
  const stale = { session: { userId: user.id, authVersion: 0 }, originalUrl: '/api/events/1', get: () => '' };
  const staleRes = response();
  await requireUserOrAdmin(stale, staleRes, () => assert.fail('old session must not be accepted'));
  assert.equal(staleRes.code, 401);
  assert.equal(stale.session.userId, undefined);
});

test('unlock endpoint rejects non-admin and unverified requests', async (t) => {
  const user = mockAccount(t);
  user.loginPermanentlyLocked = true;
  const token = 'b'.repeat(64);
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    req.session = req.headers['x-role'] === 'admin' ? { adminAuthenticated: true, adminActionToken: token } : { userId: 7 };
    res.render = (_view, values) => res.json(values);
    next();
  });
  app.use(require('../routes/webRoutes'));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const url = `http://127.0.0.1:${server.address().port}/admin/users/7/unlock`;
  const post = (role, value) => fetch(url, {
    method: 'POST', headers: { 'x-role': role }, body: new URLSearchParams({ token: value }), redirect: 'manual',
  });
  assert.equal((await post('user', token)).status, 302);
  assert.equal((await post('admin', 'bad')).status, 403);
  assert.equal(user.loginPermanentlyLocked, true);
  assert.equal((await post('admin', token)).status, 302);
  assert.equal(user.loginPermanentlyLocked, false);
});

test('changing event IDs cannot bypass owner checks for pages, APIs or scanners', async (t) => {
  t.mock.method(User, 'findByPk', async (id) => ({ id, authVersion: 0, loginPermanentlyLocked: false }));
  t.mock.method(Event, 'findOne', async ({ where }) =>
    where.id === 8 && (where.userId === 3 || where.userId === undefined) ? { id: 8, userId: 3 } : null);
  const app = express();
  app.use((req, res, next) => {
    req.session = req.headers['x-role'] === 'owner' ? { userId: 3 } :
      req.headers['x-role'] === 'other' ? { userId: 4 } :
        req.headers['x-role'] === 'admin' ? { adminAuthenticated: true } : {};
    res.render = (_view, values) => res.json(values);
    next();
  });
  app.get('/events/:id', requireAuth, loadAccessibleEvent, (_req, res) => res.json({ ok: true }));
  app.get('/scanner/:eventId', requireUserOrAdmin, loadAccessibleEvent, (_req, res) => res.json({ ok: true }));
  app.get('/api/events/:id', requireUserOrAdmin, loadAccessibleEvent, (_req, res) => res.json({ ok: true }));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const url of ['/events/8', '/scanner/8', '/api/events/8']) {
    assert.equal((await fetch(base + url, { headers: { 'x-role': 'other' }, redirect: 'manual' })).status, 404);
    assert.equal((await fetch(base + url, { headers: { 'x-role': 'owner' }, redirect: 'manual' })).status, 200);
  }
  assert.equal((await fetch(`${base}/api/events/8`, { headers: { 'x-role': 'admin' } })).status, 200);
  assert.equal((await fetch(`${base}/api/events/9007199254740992`, { headers: { 'x-role': 'admin' } })).status, 404);
  assert.equal((await fetch(`${base}/api/events/8`)).status, 401);
  const denied = response();
  await checkin.verify({ body: { eventId: 8, token: 'a'.repeat(48) }, session: { userId: 4 } }, denied);
  assert.equal(denied.code, 404);
});

test('lockout migration adds only missing columns and rejects incompatible definitions', async (t) => {
  const query = sequelize.getQueryInterface();
  const columns = {};
  const types = { failedLoginCount: 'INT UNSIGNED', loginLockedUntil: 'DATETIME', loginPermanentlyLocked: 'TINYINT(1)', authVersion: 'INT UNSIGNED' };
  t.mock.method(query, 'describeTable', async () => columns);
  t.mock.method(query, 'addColumn', async (_table, name, definition) => {
    columns[name] = { type: types[name], allowNull: definition.allowNull, defaultValue: definition.defaultValue };
  });
  await migrateLoginLockout();
  assert.equal(Object.keys(columns).length, 4);
  await migrateLoginLockout();
  columns.authVersion.type = 'VARCHAR(10)';
  await assert.rejects(migrateLoginLockout(), /Unexpected users\.authVersion/);
});
