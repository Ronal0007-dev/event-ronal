'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const pug = require('pug');
const express = require('express');
const { Op } = require('sequelize');
const { sequelize, User, Event, Guest, MessageJob, PackagePurchase } = require('../models');
const { invitedCounts } = require('../services/invitationStatsService');
const { reportData, generatePdf } = require('../services/eventReportService');
const events = require('../controllers/eventController');
const admin = require('../controllers/adminController');

const event = {
  id: 8, userId: 3, eventName: 'Celebration', category: 'birthday',
  eventDate: new Date('2027-01-02T10:00:00Z'), venue: 'Garden', venueAddress: 'Main Street',
  status: 'ACTIVE', accentColor: '#375534', createdAt: new Date('2026-01-01T10:00:00Z'),
};
const guest = (id, values = {}) => ({
  id, eventId: 8, guestName: `Guest ${id}`, phoneNumber: '255700000001',
  cardType: 'Single', smsStatus: 'NOT_SENT', whatsappStatus: 'NOT_SENT',
  attendanceStatus: 'INVITED', checkedInAt: null, ...values,
});

test('invited counts include historical successes and count each current guest once', async (t) => {
  let sql;
  let queryOptions;
  t.mock.method(sequelize, 'query', async (query, options) => {
    sql = query;
    queryOptions = options;
    return [{ eventId: 8, count: '2' }, { eventId: 9, count: '1' }];
  });
  assert.deepEqual(await invitedCounts([8, 9]), new Map([[8, 2], [9, 1]]));
  assert.deepEqual(queryOptions.replacements.eventIds, [8, 9]);
  assert.match(sql, /UNION/);
  assert.match(sql, /g\.smsStatus = 'SENT' OR g\.whatsappStatus = 'SENT'/);
  assert.match(sql, /j\.kind = 'INVITATION' AND j\.status = 'COMPLETED'/);
  assert.deepEqual(await invitedCounts([]), new Map());
});

test('user and admin dashboards show all events and their invited counts', async (t) => {
  const eventList = Array.from({ length: 51 }, (_, index) => ({ ...event, id: index + 1 }));
  t.mock.method(sequelize, 'query', async () => [{ eventId: 1, count: '1' }]);
  t.mock.method(User, 'findByPk', async () => ({ id: 3, fullName: 'Test User' }));
  t.mock.method(Event, 'findAll', async (query) => {
    assert.equal(query.limit, undefined);
    return eventList;
  });
  t.mock.method(Guest, 'findAll', async (query) => {
    if (!query.group) return [guest(1, { eventId: 1, smsStatus: 'SENT' })];
    if (query.where.attendanceStatus) return [{ eventId: 1, n: '1', count: '1' }];
    return [{ eventId: 1, n: '2', count: '2' }];
  });
  t.mock.method(MessageJob, 'findAll', async () => []);
  let userData;
  await events.dashboard({ session: { userId: 3 }, query: {} }, { render: (_view, values) => { userData = values; } });
  assert.equal(userData.events.length, 51);
  assert.equal(userData.events[0].invited, 1);
  assert.equal(userData.events[1].invited, 0);
  const userHtml = pug.renderFile(path.join(__dirname, '..', 'views', 'dashboard.pug'), userData);
  assert.match(userHtml, /1 invited/);
  assert.match(userHtml, /href="\/api\/events\/1\/report"/);

  t.mock.method(User, 'count', async () => 1);
  t.mock.method(Event, 'count', async () => 51);
  t.mock.method(Guest, 'count', async () => 2);
  t.mock.method(User, 'findAll', async () => [{ id: 3, fullName: 'Test User', createdAt: new Date() }]);
  t.mock.method(PackagePurchase, 'findAll', async () => []);
  let adminData;
  await admin.dashboard({ query: {} }, { render: (_view, values) => { adminData = values; } });
  assert.equal(adminData.stats.events, 51);
  assert.equal(adminData.users[0].events.length, 51);
  assert.equal(adminData.users[0].events[0].invited, 1);
  const adminHtml = pug.renderFile(path.join(__dirname, '..', 'views', 'admin-dashboard.pug'), adminData);
  assert.match(adminHtml, /1 invited/);
  assert.match(adminHtml, /href="\/api\/events\/1\/report"/);
  assert.match(adminHtml, /aria-label="Download report for Celebration" title="Download report"><i class="bi bi-file-earmark-pdf" aria-hidden="true"><\/i><\/a>/);
  assert.match(adminHtml, /aria-label="Manage Celebration" title="Manage event"><i class="bi bi-box-arrow-up-right" aria-hidden="true"><\/i><\/a>/);
  assert.match(adminHtml, /aria-label="Delete Celebration" title="Delete event"><i class="bi bi-trash3" aria-hidden="true"><\/i><\/a>/);
});

test('dashboard identifies events with invalid categories without failing to render', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(User, 'findByPk', async () => ({ id: 3, fullName: 'Test User' }));
  t.mock.method(Event, 'findAll', async () => [{ ...event, category: '', publicBookingToken: 'token' }]);
  t.mock.method(Guest, 'findAll', async () => []);
  t.mock.method(sequelize, 'query', async () => []);
  let locals;
  await events.dashboard({ session: { userId: 3 }, query: {} }, { render: (_view, values) => { locals = values; } });
  assert.equal(locals.events[0].categoryNeedsAttention, true);
  const html = pug.renderFile(path.join(__dirname, '..', 'views', 'dashboard.pug'), locals);
  assert.match(html, /This event needs administrator attention/);
});

test('report data covers historical invitations, delivery and check-in', () => {
  const data = reportData(event, [
    guest(1, { honorific: 'Dr.', guestName: 'Zoë', smsStatus: 'FAILED', attendanceStatus: 'ATTENDED', checkedInAt: new Date('2027-01-02T10:00:00Z') }),
    guest(2),
  ], new Set([1]));
  assert.equal(data.total, 2);
  assert.equal(data.invited, 1);
  assert.equal(data.attended, 1);
  assert.equal(data.rows[0].name, 'Dr. Zoë');
  assert.equal(data.rows[0].sms, 'FAILED');
  assert.equal(data.rows[0].invited, true);
  assert.equal(data.rows[0].checkin, 'Checked in');
  assert.notEqual(data.rows[0].checkedInAt, '-');
  assert.equal(data.rows[1].checkin, 'Not checked in');
  assert.equal(data.rows[1].checkedInAt, '-');
});

test('event reports include ticket capacity and verified paid revenue when available', () => {
  const data = reportData({
    ...event,
    ticketSales: {
      grossRevenue: 50000,
      tiers: [{ name: 'Early bird', price: 25000, sold: 2, reserved: 1, available: 7 }],
    },
  }, [], new Set());
  assert.equal(data.ticketSales.grossRevenue, 50000);
  assert.equal(data.ticketSales.tiers[0].sold, 2);
});

test('PDF reports handle no guests, long names, unsupported characters and multiple pages', async () => {
  const empty = await generatePdf(reportData(event, [], new Set()));
  assert.equal(empty.subarray(0, 5).toString(), '%PDF-');
  const guests = Array.from({ length: 100 }, (_, index) =>
    guest(index + 1, { guestName: index === 0 ? `${'Long name '.repeat(10)}😀` : `Guest ${index + 1}` }));
  const pdf = await generatePdf(reportData(event, guests, new Set()));
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.length > empty.length);
  assert.ok((pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length > 1);
});

test('report route authorizes owners and admins and denies other users', async (t) => {
  t.mock.method(User, 'findByPk', async (id) => ({ id, authVersion: 0, loginPermanentlyLocked: false }));
  t.mock.method(Event, 'findOne', async ({ where }) =>
    where.id === event.id && (where.userId === event.userId || where.userId === undefined) ? event : null);
  t.mock.method(sequelize, 'query', async () => [{ eventId: event.id, count: '1' }]);
  t.mock.method(Guest, 'count', async ({ where }) => (where.attendanceStatus === 'ATTENDED' ? 0 : 1));
  t.mock.method(Guest, 'findAll', async ({ where }) => (where.id[Op.gt] < 1 ? [guest(1, { smsStatus: 'SENT' })] : []));
  t.mock.method(MessageJob, 'findAll', async () => []);
  const app = express();
  app.use((req, _res, next) => {
    req.session = req.headers['x-role'] === 'owner' ? { userId: 3 }
      : req.headers['x-role'] === 'other' ? { userId: 4 }
      : req.headers['x-role'] === 'admin' ? { adminAuthenticated: true } : {};
    next();
  });
  app.use('/api', require('../routes/apiRoutes'));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const url = `http://127.0.0.1:${server.address().port}/api/events/8/report`;
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(url, { headers: { 'x-role': 'other' } })).status, 404);
  for (const role of ['owner', 'admin']) {
    const response = await fetch(url, { headers: { 'x-role': role } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^application\/pdf/);
    assert.match(response.headers.get('content-disposition'), /event-8-report\.pdf/);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  }
});
