'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const { Op } = require('sequelize');
const { sequelize, User } = require('../models');
const auth = require('../controllers/authController');
const emailService = require('../services/accountEmailService');
const { migrateEmailConfirmation } = require('../scripts/migrateEmailConfirmation');

function configure(t, values) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function response() {
  return {
    code: 200,
    status(code) { this.code = code; return this; },
    render(view, locals) { this.view = view; this.locals = locals; return this; },
    redirect(url) { this.location = url; return this; },
  };
}

function session() {
  return {
    regenerate(callback) { callback(null); },
    save(callback) { callback(null); },
  };
}

function userStore(t) {
  let user;
  t.mock.method(User, 'create', async (values) => {
    user = { id: 5, ...values, async update(changes) { Object.assign(this, changes); } };
    return user;
  });
  t.mock.method(User, 'findOne', async ({ where }) => {
    if (!user) return null;
    if (where.email !== undefined && where.email !== user.email) return null;
    if (where.googleId !== undefined && where.googleId !== user.googleId) return null;
    if (where.emailVerified !== undefined && where.emailVerified !== user.emailVerified) return null;
    if (where.emailVerificationTokenHash !== undefined && where.emailVerificationTokenHash !== user.emailVerificationTokenHash) return null;
    if (where.emailVerificationExpiresAt && !(user.emailVerificationExpiresAt > where.emailVerificationExpiresAt[Op.gt])) return null;
    return user;
  });
  t.mock.method(sequelize, 'transaction', async (work) => work({ LOCK: { UPDATE: 'UPDATE' } }));
  return { get: () => user };
}

const smtp = { SMTP_HOST: 'mail.example.test', SMTP_FROM: 'noreply@example.test', SMTP_PORT: '587', SMTP_USER: '', SMTP_PASS: '' };
const registration = { fullName: 'Example User', email: 'person@example.test', password: 'attacker-password' };

test('confirmation blocks sign-in, consumes the token, and replaces the registration password', async (t) => {
  configure(t, smtp);
  const store = userStore(t);
  let token;
  let ownerFails = true;
  let loginFails = false;
  let ownerEmails = 0;
  let loginEmails = 0;
  t.mock.method(emailService, 'sendConfirmationEmail', async (_user, value) => { token = value; });
  t.mock.method(emailService, 'sendRegistrationNotification', async () => {
    ownerEmails++;
    if (ownerFails) throw new Error('test delivery failure');
  });
  t.mock.method(emailService, 'sendSignInNotification', async () => {
    loginEmails++;
    if (loginFails) throw new Error('test delivery failure');
  });

  const createRes = response();
  const signupSession = session();
  await auth.register({ body: registration, session: signupSession }, createRes);
  const user = store.get();
  assert.equal(createRes.view, 'confirmation-sent');
  assert.equal(signupSession.userId, undefined);
  assert.equal(user.emailVerified, false);
  assert.equal(user.emailVerificationTokenHash, crypto.createHash('sha256').update(token).digest('hex'));
  assert.notEqual(user.emailVerificationTokenHash, token);

  const blocked = response();
  await auth.login({ body: { email: user.email, password: registration.password }, session: session() }, blocked);
  assert.equal(blocked.code, 403);
  assert.equal(loginEmails, 0);

  const expiredAt = user.emailVerificationExpiresAt;
  user.emailVerificationExpiresAt = new Date(Date.now() - 1000);
  const expired = response();
  await auth.showConfirmEmail({ query: { token } }, expired);
  assert.equal(expired.code, 400);
  user.emailVerificationExpiresAt = expiredAt;
  const preview = response();
  await auth.showConfirmEmail({ query: { token } }, preview);
  assert.equal(preview.code, 200);
  assert.equal(user.emailVerified, false);

  const confirmed = response();
  await auth.confirmEmail({ body: { token, password: 'owner-password', confirmPassword: 'owner-password' } }, confirmed);
  assert.equal(confirmed.locals.success, true);
  assert.match(confirmed.locals.warning, /retried/);
  assert.equal(user.emailVerified, true);
  assert.equal(user.emailVerificationTokenHash, null);
  assert.equal(await bcrypt.compare('attacker-password', user.passwordHash), false);
  assert.equal(await bcrypt.compare('owner-password', user.passwordHash), true);
  const reused = response();
  await auth.confirmEmail({ body: { token, password: 'other-password', confirmPassword: 'other-password' } }, reused);
  assert.equal(reused.code, 400);

  ownerFails = false;
  loginFails = true;
  const loginSession = session();
  const loginRes = response();
  await auth.login({ body: { email: user.email, password: 'owner-password' }, session: loginSession }, loginRes);
  assert.equal(loginRes.location, '/dashboard');
  assert.equal(loginSession.userId, user.id);
  assert.match(loginSession.accountEmailWarning, /sign-in notification email could not be sent/i);
  assert.equal(user.registrationNoticePending, false);
  assert.equal(ownerEmails, 2);
  assert.equal(loginEmails, 1);
  loginFails = false;
  await auth.login({ body: { email: user.email, password: 'owner-password' }, session: session() }, response());
  assert.equal(loginEmails, 2);
  assert.equal(ownerEmails, 2);
});

test('failed delivery can be retried with a new confirmation link', async (t) => {
  configure(t, smtp);
  const store = userStore(t);
  let deliveryFails = true;
  let token;
  t.mock.method(emailService, 'sendConfirmationEmail', async (_user, value) => {
    token = value;
    if (deliveryFails) throw new Error('test delivery failure');
  });
  const signup = response();
  await auth.register({ body: registration, session: session() }, signup);
  assert.equal(signup.code, 503);
  assert.equal(store.get().emailVerified, false);
  const oldToken = token;
  deliveryFails = false;
  const resend = response();
  await auth.resendConfirmation({ body: { email: registration.email } }, resend);
  assert.equal(resend.code, 200);
  assert.notEqual(token, oldToken);
  const oldLink = response();
  await auth.showConfirmEmail({ query: { token: oldToken } }, oldLink);
  assert.equal(oldLink.code, 400);
  const newLink = response();
  await auth.showConfirmEmail({ query: { token } }, newLink);
  assert.equal(newLink.code, 200);
  const unknown = response();
  await auth.resendConfirmation({ body: { email: 'unknown@example.test' } }, unknown);
  assert.equal(unknown.locals.success, resend.locals.success);
});

test('email registration is unavailable when SMTP is not configured', async (t) => {
  configure(t, { ...smtp, SMTP_HOST: '' });
  const store = userStore(t);
  const res = response();
  await auth.register({ body: registration, session: session() }, res);
  assert.equal(res.code, 503);
  assert.equal(store.get(), undefined);
});

test('verified Google sign-in invalidates an unconfirmed registration password', async (t) => {
  configure(t, { ...smtp, GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret', GOOGLE_CALLBACK_URL: 'http://localhost/callback' });
  const store = userStore(t);
  let notificationCount = 0;
  t.mock.method(emailService, 'sendConfirmationEmail', async () => {});
  t.mock.method(emailService, 'sendRegistrationNotification', async () => { notificationCount++; });
  t.mock.method(emailService, 'sendSignInNotification', async (_user, method) => assert.equal(method, 'GOOGLE'));
  t.mock.method(globalThis, 'fetch', async (url) => ({
    ok: true,
    async json() {
      return String(url).includes('/token')
        ? { access_token: 'test-access-token' }
        : { sub: 'google-id', email: registration.email, email_verified: true, name: registration.fullName };
    },
  }));
  await auth.register({ body: registration, session: session() }, response());
  const user = store.get();
  const googleSession = session();
  googleSession.googleOAuthState = 'state';
  const res = response();
  await auth.googleAuthCallback({ session: googleSession, query: { state: 'state', code: 'code' } }, res);
  assert.equal(res.location, '/dashboard');
  assert.equal(user.emailVerified, true);
  assert.equal(user.emailVerificationTokenHash, null);
  assert.equal(await bcrypt.compare(registration.password, user.passwordHash), false);
  assert.equal(notificationCount, 1);
  assert.equal(user.registrationNoticePending, false);
});

test('a new Google account requires a verified profile and notifies owner and user', async (t) => {
  configure(t, { ...smtp, GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret', GOOGLE_CALLBACK_URL: 'http://localhost/callback' });
  const store = userStore(t);
  let verified = false;
  const recipients = [];
  t.mock.method(emailService, 'sendRegistrationNotification', async (user) => recipients.push(`owner:${user.email}`));
  t.mock.method(emailService, 'sendSignInNotification', async (user) => recipients.push(`user:${user.email}`));
  t.mock.method(globalThis, 'fetch', async (url) => ({
    ok: true,
    async json() {
      return String(url).includes('/token')
        ? { access_token: 'test-access-token' }
        : { sub: 'google-id', email: registration.email, email_verified: verified, name: registration.fullName };
    },
  }));
  const run = async () => {
    const googleSession = session();
    googleSession.googleOAuthState = 'state';
    const res = response();
    await auth.googleAuthCallback({ session: googleSession, query: { state: 'state', code: 'code' } }, res);
    return res;
  };
  assert.equal((await run()).location, '/login?google=failed');
  assert.equal(store.get(), undefined);
  verified = true;
  assert.equal((await run()).location, '/dashboard');
  assert.equal(store.get().emailVerified, true);
  assert.deepEqual(recipients, [`owner:${registration.email}`, `user:${registration.email}`]);
});

test('existing verified accounts can sign in and receive an activity email', async (t) => {
  const user = {
    id: 8, email: registration.email, emailVerified: true, registrationNoticePending: false,
    passwordHash: await bcrypt.hash('existing-password', 12),
    async update(values) { Object.assign(this, values); },
  };
  t.mock.method(User, 'findOne', async () => user);
  t.mock.method(sequelize, 'transaction', async (work) => work({ LOCK: { UPDATE: 'UPDATE' } }));
  t.mock.method(emailService, 'sendRegistrationNotification', async () => assert.fail('Existing accounts are not new registrations'));
  let method;
  t.mock.method(emailService, 'sendSignInNotification', async (_user, value) => { method = value; });
  const res = response();
  await auth.login({ body: { email: user.email, password: 'existing-password' }, session: session() }, res);
  assert.equal(res.location, '/dashboard');
  assert.equal(method, 'PASSWORD');
});

test('confirmation routes render the form and disable caching without consuming GET links', async (t) => {
  configure(t, smtp);
  userStore(t);
  let token;
  t.mock.method(emailService, 'sendConfirmationEmail', async (_user, value) => { token = value; });
  t.mock.method(emailService, 'sendRegistrationNotification', async () => {});
  const express = require('express');
  const app = express();
  app.set('view engine', 'pug');
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    req.session = session();
    Object.assign(res.locals, { layoutMode: 'app', googleAuthEnabled: false, adminAuthenticated: false, currentUserId: null });
    next();
  });
  app.use(require('../routes/webRoutes'));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}`;
  const created = await fetch(`${base}/register`, { method: 'POST', body: new URLSearchParams(registration) });
  assert.equal(created.status, 200);
  assert.match(await created.text(), /Confirmation email sent/);
  for (let i = 0; i < 2; i++) {
    const page = await fetch(`${base}/confirm-email?token=${token}`);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    assert.match(await page.text(), /Confirm your account/);
  }
  const confirmed = await fetch(`${base}/confirm-email`, {
    method: 'POST', body: new URLSearchParams({ token, password: 'owner-password', confirmPassword: 'owner-password' }),
  });
  assert.equal(confirmed.status, 200);
  assert.match(await confirmed.text(), /Email confirmed/);
  assert.equal((await fetch(`${base}/confirm-email?token=${token}`)).status, 400);
});

test('account emails use configured SMTP recipients and surface rejection', async (t) => {
  configure(t, { ...smtp, NODE_ENV: 'test', APP_URL: 'https://events.example.test', REGISTRATION_NOTIFICATION_EMAIL: 'owner@example.test' });
  const messages = [];
  let rejected = false;
  t.mock.method(nodemailer, 'createTransport', () => ({
    async sendMail(message) { messages.push(message); return { accepted: rejected ? [] : [message.to] }; },
    close() {},
  }));
  const user = { fullName: 'Example User', email: 'person@example.test', signupMethod: 'PASSWORD' };
  await emailService.sendConfirmationEmail(user, 'token');
  await emailService.sendRegistrationNotification(user);
  await emailService.sendSignInNotification(user, 'PASSWORD');
  await emailService.sendSecurityNotification(user, false, 'user');
  await emailService.sendSecurityNotification(user, true, 'admin');
  assert.equal(messages[0].to, user.email);
  assert.match(messages[0].text, /https:\/\/events\.example\.test\/confirm-email\?token=token/);
  assert.equal(messages[1].to, 'owner@example.test');
  assert.match(messages[1].text, /person@example\.test/);
  assert.equal(messages[2].to, user.email);
  assert.match(messages[2].text, /signed in/);
  assert.equal(messages[3].to, user.email);
  assert.match(messages[3].text, /five minutes/);
  assert.equal(messages[4].to, 'owner@example.test');
  assert.match(messages[4].text, /administrator unlocks/);
  rejected = true;
  await assert.rejects(emailService.sendSignInNotification(user, 'PASSWORD'), /did not accept/);
  process.env.NODE_ENV = 'production';
  process.env.APP_URL = 'http://localhost:3000';
  await assert.rejects(emailService.sendConfirmationEmail(user, 'token'), /publicly reachable HTTPS/);
});

test('confirmation migration preserves existing users, is repeatable and rejects incompatible columns', async (t) => {
  const query = sequelize.getQueryInterface();
  const columns = {};
  const indexes = [];
  const added = [];
  t.mock.method(query, 'describeTable', async () => columns);
  t.mock.method(query, 'showIndex', async () => indexes);
  t.mock.method(query, 'addColumn', async (_table, name, definition) => {
    added.push({ name, definition });
    const type = definition.type.key === 'BOOLEAN' ? 'TINYINT(1)' : definition.type.key === 'STRING' ? 'VARCHAR(64)' : 'DATETIME';
    columns[name] = { type, allowNull: definition.allowNull, defaultValue: definition.defaultValue };
  });
  t.mock.method(query, 'changeColumn', async (_table, name, definition) => { columns[name].defaultValue = definition.defaultValue; });
  t.mock.method(query, 'addIndex', async (_table, fields, options) => {
    indexes.push({ name: options.name, unique: options.unique, fields: fields.map((attribute) => ({ attribute })) });
  });
  await migrateEmailConfirmation();
  await migrateEmailConfirmation();
  assert.equal(added.length, 4);
  assert.equal(added.find((column) => column.name === 'emailVerified').definition.defaultValue, true);
  assert.equal(columns.emailVerified.defaultValue, false);
  assert.equal(indexes.length, 1);
  columns.emailVerified.defaultValue = '1';
  await migrateEmailConfirmation();
  assert.equal(columns.emailVerified.defaultValue, false);
  columns.emailVerified.type = 'VARCHAR(20)';
  await assert.rejects(migrateEmailConfirmation(), /Unexpected users\.emailVerified/);
});
