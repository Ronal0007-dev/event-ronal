'use strict';

process.env.CARD_STORAGE_PROVIDER = 'local';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Op } = require('sequelize');
const { Guest, User, MessageJob } = require('../models');
const guests = require('../controllers/guestController');
const { defaultDesign } = require('../services/canvasDesignService');
const { deleteCardFile } = require('../services/cardGeneratorService');

test('failed card jobs stop retrying automatically and can be retried explicitly', async () => {
  const originals = { findAll: Guest.findAll, countGuests: Guest.count, findByPk: User.findByPk, count: MessageJob.count };
  const event = {
    id: 'failure-test', userId: 1, category: 'confirmation', eventName: 'Amina Mushi',
    eventDate: new Date('2027-07-18T13:00:00Z'), venue: 'Church', venueAddress: 'Dodoma',
    template: { designKey: 'confirmation-05-crimson-dove' }, canvasDesign: {},
  };
  const guest = {
    id: 1, guestName: 'A Guest', cardType: 'Single', qrToken: 'failure-test',
    generatedCardUrl: null, update: async (values) => Object.assign(guest, values),
  };
  let queries = 0;
  const list = async () => {
    let response;
    await guests.list({ event, query: {} }, { json: (body) => { response = body; } });
    return response;
  };
  const waitForJob = async () => {
    const deadline = Date.now() + 15000;
    while (await guests.isEventBusy(event.id)) {
      if (Date.now() > deadline) throw new Error('Card job timed out');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  try {
    Guest.findAll = async (query) => {
      queries += 1;
      return query.where.id && query.where.id[Op.gt] ? [] : [guest];
    };
    Guest.count = async () => 1;
    User.findByPk = async () => ({ invitationContactName: null, invitationContactPhone: null });
    MessageJob.count = async () => 0;
    assert.equal(guests.startCardJob(event, true), true);
    await waitForJob();
    const failed = await list();
    assert.match(failed.busy.cardError, /could not be generated/i);
    assert.equal(failed.busy.cards, false);
    const afterFailure = queries;
    await list();
    assert.equal(queries, afterFailure + 1);
    event.canvasDesign = defaultDesign(event);
    assert.equal(guests.startCardJob(event, true), true);
    await waitForJob();
    const retried = await list();
    assert.equal(retried.busy.cardError, null);
    assert.ok(guest.generatedCardUrl);
  } finally {
    if (guest.generatedCardUrl) await deleteCardFile(guest.generatedCardUrl);
    Guest.findAll = originals.findAll;
    Guest.count = originals.countGuests;
    User.findByPk = originals.findByPk;
    MessageJob.count = originals.count;
  }
});
