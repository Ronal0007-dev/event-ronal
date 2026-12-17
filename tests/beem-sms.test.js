'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SMS_PROVIDERS } = require('../services/notificationService');

test('Beem validates configuration and sends a normalized request only when configured', async () => {
  const original = {
    api: process.env.BEEM_API_KEY, secret: process.env.BEEM_SECRET_KEY,
    sender: process.env.BEEM_SENDER_ID, fetch: global.fetch,
  };
  try {
    process.env.BEEM_API_KEY = 'test-key';
    process.env.BEEM_SECRET_KEY = 'test-secret';
    process.env.BEEM_SENDER_ID = '';
    global.fetch = async () => { throw new Error('Unexpected request'); };
    const missing = await SMS_PROVIDERS.beem({ to: '0712345678', message: 'Hello' });
    assert.equal(missing.ok, false);
    assert.deepEqual(missing.response.detail.missing, ['BEEM_SENDER_ID']);

    process.env.BEEM_SENDER_ID = 'SENDER';
    let request;
    global.fetch = async (url, init) => {
      request = { url, init };
      return { ok: true, status: 200, text: async () => JSON.stringify({ successful: true, code: 100, valid: 1 }) };
    };
    const result = await SMS_PROVIDERS.beem({ to: '0712345678', message: 'Hello' });
    assert.equal(result.ok, true);
    assert.equal(request.url, 'https://apisms.beem.africa/v1/send');
    assert.equal(request.init.headers.Authorization, `Basic ${Buffer.from('test-key:test-secret').toString('base64')}`);
    assert.deepEqual(JSON.parse(request.init.body).recipients, [{ recipient_id: 1, dest_addr: '255712345678' }]);
    assert.equal(JSON.parse(request.init.body).source_addr, 'SENDER');
    assert.equal((await SMS_PROVIDERS.beem({ to: 'bad', message: 'Hello' })).ok, false);
  } finally {
    for (const [key, value] of Object.entries({ BEEM_API_KEY: original.api, BEEM_SECRET_KEY: original.secret, BEEM_SENDER_ID: original.sender })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    global.fetch = original.fetch;
  }
});

test('Beem rejects provider failures and preserves HTTP status for retry decisions', async () => {
  const original = {
    api: process.env.BEEM_API_KEY, secret: process.env.BEEM_SECRET_KEY,
    sender: process.env.BEEM_SENDER_ID, fetch: global.fetch,
  };
  try {
    process.env.BEEM_API_KEY = 'test-key';
    process.env.BEEM_SECRET_KEY = 'test-secret';
    process.env.BEEM_SENDER_ID = 'SENDER';
    global.fetch = async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ code: 120 }) });
    const auth = await SMS_PROVIDERS.beem({ to: '0712345678', message: 'Hello' });
    assert.equal(auth.ok, false);
    assert.equal(auth.response.status, 401);
    assert.equal(auth.response.detail.code, 120);
    global.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ successful: false, code: 102, valid: 1 }) });
    assert.equal((await SMS_PROVIDERS.beem({ to: '0712345678', message: 'Hello' })).ok, false);
    global.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ code: 103 }) });
    assert.equal((await SMS_PROVIDERS.beem({ to: '0712345678', message: 'Hello' })).response.retryable, true);
  } finally {
    for (const [key, value] of Object.entries({ BEEM_API_KEY: original.api, BEEM_SECRET_KEY: original.secret, BEEM_SENDER_ID: original.sender })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    global.fetch = original.fetch;
  }
});
