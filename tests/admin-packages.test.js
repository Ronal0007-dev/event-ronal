'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const pug = require('pug');
const path = require('node:path');
const { Op } = require('sequelize');
const { User, Event, Guest, PackagePurchase } = require('../models');
const admin = require('../controllers/adminController');

test('admin directory shows purchased and granted package types for each account', async () => {
  const originals = {
    userCount: User.count, eventCount: Event.count, guestCount: Guest.count,
    userFind: User.findAll, eventFind: Event.findAll, purchaseFind: PackagePurchase.findAll,
  };
  let purchaseQuery;
  try {
    User.count = async () => 2;
    Event.count = async () => 0;
    Guest.count = async () => 0;
    User.findAll = async () => [
      { id: 1, fullName: 'First User', email: 'first@example.test', createdAt: new Date(), signupMethod: 'PASSWORD', lastSignInMethod: 'PASSWORD', loginPermanentlyLocked: true },
      { id: 2, fullName: 'Second User', email: 'second@example.test', createdAt: new Date(), signupMethod: 'PASSWORD', lastSignInMethod: 'PASSWORD' },
    ];
    Event.findAll = async () => [];
    PackagePurchase.findAll = async (query) => {
      purchaseQuery = query;
      return [
        { userId: 1, packageCode: 'standard', packageName: 'Standard', status: 'SUCCESS', count: '2' },
        { userId: 1, packageCode: 'tier-1', packageName: 'Tier 1', status: 'GRANTED', count: '1' },
      ];
    };
    let data;
    await admin.dashboard({ query: {}, session: { adminActionToken: 'a'.repeat(64) } }, { render: (_view, values) => { data = values; } });
    assert.deepEqual(purchaseQuery.where.status[Op.in], ['SUCCESS', 'GRANTED']);
    assert.deepEqual(purchaseQuery.where.userId[Op.in], [1, 2]);
    assert.deepEqual(data.users[0].purchasedPackages.map(({ name, status, count }) => ({ name, status, count })), [
      { name: 'Standard', status: 'SUCCESS', count: 2 },
      { name: 'Tier 1', status: 'GRANTED', count: 1 },
    ]);
    assert.deepEqual(data.users[1].purchasedPackages, []);
    const html = pug.renderFile(path.join(__dirname, '..', 'views', 'admin-dashboard.pug'), data);
    assert.match(html, /Standard<\/span> · Purchased ·<span data-package-count> 2<\/span>/);
    assert.match(html, /Tier 1<\/span> · Granted ·<span data-package-count> 1<\/span>/);
    assert.match(html, /No completed purchases or grants/);
    assert.match(html, /action="\/admin\/users\/1\/unlock"/);
    assert.match(html, /name="token" value="a{64}"/);
    assert.match(html, /Locked — administrator action required/);
    assert.match(html, /<form method="post" action="\/admin\/logout"><button[^>]*aria-label="Sign out"[^>]*><i class="bi bi-box-arrow-right" aria-hidden="true"><\/i><\/button><\/form>/);
    assert.match(html, /<a class="btn btn-primary admin-view-website" href="\/">View website<\/a>/);
  } finally {
    User.count = originals.userCount;
    Event.count = originals.eventCount;
    Guest.count = originals.guestCount;
    User.findAll = originals.userFind;
    Event.findAll = originals.eventFind;
    PackagePurchase.findAll = originals.purchaseFind;
  }
});
