'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Op } = require('sequelize');
const { Guest, MessageJob } = require('../models');
const { cardVersion } = require('../services/cardGeneratorService');
const guestController = require('../controllers/guestController');

test('guest list uses bounded server-side pagination and name/phone prefix filters', async (t) => {
  let countQueries = [];
  let findQuery;
  const guest = {
    id: 21,
    eventId: 7,
    guestName: 'Ada Lovelace',
    honorific: null,
    phoneNumber: '255712345678',
    cardType: 'Single',
    qrToken: 'guest-token',
    generatedCardUrl: `/generated-cards/card-${cardVersion('birthday')}-123e4567-e89b-12d3-a456-426614174000.jpg`,
    smsStatus: 'NOT_SENT',
    whatsappStatus: 'NOT_SENT',
    attendanceStatus: 'INVITED',
    checkedInAt: null,
  };
  t.mock.method(Guest, 'count', async (query) => {
    countQueries.push(query);
    return query.where[Op.or] ? 35 : 100;
  });
  t.mock.method(Guest, 'findAll', async (query) => {
    findQuery = query;
    return [guest];
  });
  t.mock.method(MessageJob, 'count', async () => 0);

  let response;
  await guestController.list(
    { query: { page: '2', q: '255712345678' }, event: { id: 7, category: 'birthday' } },
    { json: (body) => { response = body; } }
  );

  assert.equal(response.page, 2);
  assert.equal(response.pages, 2);
  assert.equal(response.total, 100);
  assert.equal(response.filteredCount, 35);
  assert.equal(response.pageSize, 20);
  assert.deepEqual(findQuery.order, [['guestName', 'ASC'], ['id', 'ASC']]);
  assert.equal(findQuery.limit, 20);
  assert.equal(findQuery.offset, 20);
  assert.equal(findQuery.where.eventId, 7);
  assert.deepEqual(findQuery.where[Op.or], [
    { guestName: { [Op.like]: '255712345678%' } },
    { phoneNumber: { [Op.like]: '255712345678%' } },
  ]);
  assert.equal(countQueries.length, 2);
});

test('guest list clamps requested page to the last available page', async (t) => {
  t.mock.method(Guest, 'count', async ({ where }) => (where[Op.or] ? 21 : 21));
  let findQuery;
  t.mock.method(Guest, 'findAll', async (query) => {
    findQuery = query;
    return [];
  });
  t.mock.method(MessageJob, 'count', async () => 0);

  let response;
  await guestController.list(
    { query: { page: '99' }, event: { id: 2, category: 'birthday' } },
    { json: (body) => { response = body; } }
  );

  assert.equal(response.page, 2);
  assert.equal(response.pages, 2);
  assert.equal(findQuery.offset, 20);
});
