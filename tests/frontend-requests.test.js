'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('concurrent identical GET requests share one fetch but mutations do not', async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'main.js'), 'utf8')
    .replace('  function setBusy(form, busy) {', '  globalThis.testApi = api;\n  function setBusy(form, busy) {');
  const pending = [];
  const context = {
    document: { querySelector: () => null, addEventListener: () => {} },
    fetch: (url, init) => new Promise((resolve) => pending.push({ url, init, resolve })),
    console, setTimeout, clearTimeout,
  };
  vm.runInNewContext(source, context);
  const first = context.testApi('/api/events/1/guests');
  const second = context.testApi('/api/events/1/guests');
  assert.equal(pending.length, 1);
  pending[0].resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
  await Promise.all([first, second]);
  const post1 = context.testApi('/api/events/1/send', { method: 'POST', body: {} });
  const post2 = context.testApi('/api/events/1/send', { method: 'POST', body: {} });
  assert.equal(pending.length, 3);
  pending[1].resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
  pending[2].resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
  await Promise.all([post1, post2]);
});
