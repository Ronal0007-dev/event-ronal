'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const notifications = require('../services/notificationService');
const { Guest, Event } = require('../models');
const checkin = require('../controllers/checkinController');

test('SMS and WhatsApp invitations do not request attendance replies or require RSVP configuration', async () => {
  const keys = ['SMS_PROVIDER', 'WHATSAPP_PROVIDER', 'MESSAGE_LANG', 'REAWAP_WEBHOOK_SECRET', 'REAWAP_NUMBER_ID', 'REAWAP_WHATSAPP_NUMBER'];
  const environment = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const smsProvider = notifications.SMS_PROVIDERS.beem;
  const whatsappProvider = notifications.WHATSAPP_PROVIDERS.reawap;
  try {
    process.env.SMS_PROVIDER = 'beem';
    process.env.WHATSAPP_PROVIDER = 'reawap';
    delete process.env.REAWAP_WEBHOOK_SECRET;
    delete process.env.REAWAP_NUMBER_ID;
    delete process.env.REAWAP_WHATSAPP_NUMBER;
    const sent = {};
    notifications.SMS_PROVIDERS.beem = async (args) => { sent.sms = args.message; return { ok: true }; };
    notifications.WHATSAPP_PROVIDERS.reawap = async (args) => { sent.whatsapp = args.caption; return { ok: true }; };
    const guest = { guestName: 'Amina', phoneNumber: '255700000001', qrToken: '12345678-abcd-4000-8000-0123456789ab', cardType: 'Single', generatedCardUrl: '/card.jpg' };
    const event = { eventName: 'Celebration', eventDate: new Date('2027-07-18T13:00:00Z'), venue: 'Hall' };
    for (const language of ['en', 'sw']) {
      process.env.MESSAGE_LANG = language;
      assert.equal((await notifications.send('SMS', guest, event)).ok, true);
      assert.equal((await notifications.send('WHATSAPP', guest, event)).ok, true);
      for (const message of Object.values(sent)) {
        assert.doesNotMatch(message, /will you attend|reply yes|reply no|je, utahudhuria|jibu ndiyo|jibu hapana|wa\.me/i);
        assert.match(message, /Celebration/);
      }
      assert.match(sent.sms, /\/c\/12345678-abcd-4000-8000-0123456789ab/);
      assert.match(sent.whatsapp, /QR/i);
    }
  } finally {
    for (const [key, value] of Object.entries(environment)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    notifications.SMS_PROVIDERS.beem = smsProvider;
    notifications.WHATSAPP_PROVIDERS.reawap = whatsappProvider;
  }
});

test('authenticated QR check-in still records gate attendance', async () => {
  const original = { event: Event.findOne, guest: Guest.findOne, update: Guest.update };
  try {
    Event.findOne = async () => ({ id: 1 });
    Guest.findOne = async () => ({ id: 2, eventId: 1, guestName: 'Amina', phoneNumber: '255700000001', cardType: 'Single' });
    let update;
    Guest.update = async (values, options) => { update = { values, options }; return [1]; };
    let response;
    await checkin.verify({ body: { eventId: 1, token: '12345678-abcd-4000-8000-0123456789ab' }, session: { userId: 1 } }, { json: (body) => { response = body; } });
    assert.equal(response.result, 'VALID');
    assert.equal(update.values.attendanceStatus, 'ATTENDED');
    assert.equal(update.options.where.attendanceStatus, 'INVITED');
  } finally {
    Event.findOne = original.event;
    Guest.findOne = original.guest;
    Guest.update = original.update;
  }
});
