'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const notifications = require('../services/notificationService');
const { sendWhatsBoxTemplate, validTemplateParameter } = require('../services/whatsBoxService');
const guestController = require('../controllers/guestController');
const { sequelize, User, Guest, MessageJob, DeliveryLog } = require('../models');
const path = require('node:path');
const pug = require('pug');

test('WhatsBox sends invitation, ticket, and thank-you templates with their required variables', async (t) => {
  const config = {
    WHATSAPP_PROVIDER: 'whatsbox', WHATSBOX_API_KEY: 'test-key', WHATSBOX_CHANNEL_ID: 'test-channel',
    WHATSBOX_INVITATION_TEMPLATE: 'invite_test', WHATSBOX_TICKET_TEMPLATE: 'ticket_test',
    WHATSBOX_THANK_YOU_TEMPLATE: 'thanks_test', APP_URL: 'https://events.example.test', MESSAGE_LANG: 'en',
  };
  for (const [key, value] of Object.entries(config)) {
    const previous = process.env[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
    process.env[key] = value;
  }
  const requests = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    requests.push({ url, options, body: JSON.parse(options.body) });
    return { ok: true, status: 200, text: async () => '{"id":"queued-id"}' };
  });
  const guest = { guestName: 'Amina', phoneNumber: '255712345678', qrToken: 'a'.repeat(48), cardType: 'Double', generatedCardUrl: '/card.jpg' };
  const event = { eventName: 'Celebration', eventDate: new Date('2027-07-18T13:00:00Z'), venue: 'Hall', mapsLink: 'https://maps.example.test' };
  assert.equal((await notifications.send('WHATSAPP', guest, event)).ok, true);
  assert.equal((await notifications.sendTicket(guest, event, { whatsappNumber: '255755555555' })).ok, true);
  assert.equal((await notifications.sendText('WHATSAPP', guest.phoneNumber, 'Thank you, Amina!')).ok, true);
  for (const request of requests) {
    assert.equal(request.url, 'https://api.whatsbox.io/messages/template');
    assert.equal(request.options.headers['x-api-key'], 'test-key');
    assert.equal(request.body.channel_id, 'test-channel');
  }
  assert.equal(requests[0].body.to, '+255712345678');
  assert.equal(requests[0].body.template_name, 'invite_test');
  assert.deepEqual(requests[0].body.components[0], { type: 'HEADER', parameters: [{ type: 'image', image: { link: 'https://events.example.test/card.jpg' } }] });
  assert.deepEqual(requests[0].body.components[1].parameters.map((p) => p.text), ['Amina', 'Celebration', 'Sunday, 18 July 2027, 16:00', 'Hall - https://maps.example.test', 'Double (2)']);
  assert.equal(requests[1].body.to, '+255755555555');
  assert.equal(requests[1].body.template_name, 'ticket_test');
  assert.deepEqual(requests[1].body.components[0], { type: 'HEADER', parameters: [{ type: 'image', image: { link: 'https://events.example.test/card.jpg' } }] });
  assert.deepEqual(requests[1].body.components[1].parameters.map((p) => p.text), ['Amina', 'Celebration', `https://events.example.test/c/${'a'.repeat(48)}`]);
  assert.equal(requests[2].body.template_name, 'thanks_test');
  assert.deepEqual(requests[2].body.components, []);
});

test('WhatsBox rejects invalid configuration and does not report unaccepted messages as sent', async (t) => {
  const old = Object.fromEntries(['WHATSAPP_PROVIDER', 'WHATSBOX_API_KEY', 'WHATSBOX_CHANNEL_ID', 'WHATSBOX_THANK_YOU_TEMPLATE'].map((key) => [key, process.env[key]]));
  t.after(() => Object.entries(old).forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; }));
  Object.assign(process.env, { WHATSAPP_PROVIDER: 'whatsbox', WHATSBOX_API_KEY: '', WHATSBOX_CHANNEL_ID: 'channel', WHATSBOX_THANK_YOU_TEMPLATE: 'thanks' });
  let calls = 0;
  t.mock.method(global, 'fetch', async () => {
    calls += 1;
    return { ok: true, status: 200, text: async () => '{}' };
  });
  let result = await notifications.sendText('WHATSAPP', '255712345678', 'Thank you');
  assert.equal(result.ok, false);
  assert.equal(result.response.retryable, false);
  assert.equal(calls, 0);
  process.env.WHATSBOX_API_KEY = 'test-key';
  result = await sendWhatsBoxTemplate({
    to: '255712345678', templateEnv: 'WHATSBOX_THANK_YOU_TEMPLATE', parameters: ['Thank you\nagain'],
  });
  assert.equal(result.ok, false);
  assert.equal(calls, 0);
  result = await notifications.sendText('WHATSAPP', '255712345678', 'Thank you');
  assert.equal(result.ok, false);
  assert.equal(calls, 1);
  assert.equal(validTemplateParameter('One    two'), false);
  assert.equal(validTemplateParameter('a'.repeat(1001)), false);
  result = await sendWhatsBoxTemplate({
    to: '255712345678', templateEnv: 'WHATSBOX_THANK_YOU_TEMPLATE',
    imageUrl: 'http://example.test/card.jpg', parameters: ['Hello'],
  });
  assert.equal(result.ok, false);
  assert.equal(result.response.retryable, false);
  assert.equal(calls, 1);
});

test('WhatsBox thank-you queues no custom text while SMS retains the personalised message', async (t) => {
  const keys = ['WHATSAPP_PROVIDER', 'WHATSBOX_API_KEY', 'WHATSBOX_CHANNEL_ID', 'WHATSBOX_THANK_YOU_TEMPLATE'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => Object.entries(previous).forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; }));
  Object.assign(process.env, { WHATSAPP_PROVIDER: 'whatsbox', WHATSBOX_API_KEY: 'test-key', WHATSBOX_CHANNEL_ID: 'channel', WHATSBOX_THANK_YOU_TEMPLATE: 'thanks' });
  const user = { smsCredits: 5, whatsappCredits: 5, async update(values) { Object.assign(this, values); } };
  const jobs = [];
  t.mock.method(User, 'findByPk', async () => user);
  t.mock.method(Guest, 'count', async () => 1);
  t.mock.method(Guest, 'findAll', async () => [{ id: 2, guestName: 'Amina' }]);
  t.mock.method(MessageJob, 'count', async () => 0);
  t.mock.method(MessageJob, 'create', async (values) => { jobs.push(values); });
  t.mock.method(DeliveryLog, 'create', async () => ({ id: jobs.length + 1 }));
  t.mock.method(sequelize, 'transaction', async (callback) => callback({ LOCK: { UPDATE: 'UPDATE' } }));
  const response = () => ({ status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } });
  const event = { id: 1, userId: 1, category: 'wedding', eventName: 'Celebration' };
  const whatsapp = response();
  await guestController.sendThankYou({ event, body: { channel: 'WHATSAPP' } }, whatsapp);
  assert.equal(whatsapp.code, 202);
  assert.equal(jobs[0].message, null);
  const both = response();
  await guestController.sendThankYou({ event, body: { channel: 'BOTH', message: 'Thank you,\n{{name}}!' } }, both);
  assert.equal(both.code, 202);
  assert.equal(jobs[1].message, 'Thank you,\nAmina!');
  assert.equal(jobs[2].message, null);
  const invalid = response();
  await guestController.sendThankYou({ event, body: { channel: 'BOTH' } }, invalid);
  assert.equal(invalid.code, 422);
});

test('thank-you form shows the fixed WhatsBox template and keeps SMS text separate', () => {
  const textStyle = { font: 'editorial', size: 22, format: 'as-entered', weight: 'regular' };
  const event = {
    id: 1, eventName: 'Sample event', category: 'movie', bookingToken: 'sample',
    bookingUrl: '/e/sample-event-1', accentColor: '#375534', meta: { label: 'Event' },
    when: 'June 2027', venue: 'Hall', bookingDetails: {}, bookingDetailsRows: [],
    typographySettings: { title: textStyle, eventName: textStyle, details: textStyle },
  };
  const html = pug.renderFile(path.join(__dirname, '..', 'views', 'event-details.pug'), {
    title: event.eventName, event, adminMode: false, templates: [], swatches: [],
    smsProvider: 'log', waProvider: 'whatsbox', currentUserId: 1,
  });
  assert.match(html, /data-whatsbox="true"/);
  assert.match(html, /WhatsApp uses the fixed approved template/);
  assert.match(html, /Thank you for choosing Digify, Thank you for your guidance/);
  assert.match(html, /Your SMS message/);
  assert.match(html, /<textarea[^>]*id="thankYouMessage"[^>]*disabled/);
});

test('missing WhatsBox templates are reported before queueing invitations or thank-you messages', async (t) => {
  const keys = ['WHATSAPP_PROVIDER', 'WHATSBOX_API_KEY', 'WHATSBOX_CHANNEL_ID', 'WHATSBOX_INVITATION_TEMPLATE', 'WHATSBOX_THANK_YOU_TEMPLATE'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => Object.entries(previous).forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; }));
  Object.assign(process.env, {
    WHATSAPP_PROVIDER: 'whatsbox', WHATSBOX_API_KEY: 'test-key', WHATSBOX_CHANNEL_ID: 'channel',
    WHATSBOX_INVITATION_TEMPLATE: '', WHATSBOX_THANK_YOU_TEMPLATE: '',
  });
  const response = () => ({ status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } });
  const invitation = response();
  await guestController.sendInvitations({ event: { category: 'wedding' }, body: { channel: 'BOTH' } }, invitation);
  assert.equal(invitation.code, 503);
  assert.match(invitation.body.message, /WHATSBOX_INVITATION_TEMPLATE/);
  const thankYou = response();
  await guestController.sendThankYou({ event: { category: 'wedding' }, body: { channel: 'WHATSAPP', message: 'Thank you for coming' } }, thankYou);
  assert.equal(thankYou.code, 503);
  assert.match(thankYou.body.message, /WHATSBOX_THANK_YOU_TEMPLATE/);
  assert.doesNotMatch(thankYou.body.message, /test-key/);
});
