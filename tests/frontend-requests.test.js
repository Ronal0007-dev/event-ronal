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

test('contact feedback shows success and failure, then closes after three seconds', async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'main.js'), 'utf8')
    .replace('  function initContactForm() {', '  globalThis.testInitContactForm = initContactForm;\n  function initContactForm() {');
  const makeElement = () => {
    const classes = new Set();
    return {
      listeners: {}, textContent: '', isConnected: true,
      classList: {
        add: (...names) => names.forEach((name) => classes.add(name)),
        remove: (...names) => names.forEach((name) => classes.delete(name)),
        toggle: (name, force) => force ? classes.add(name) : classes.delete(name),
        contains: (name) => classes.has(name),
      },
      addEventListener(name, callback) { this.listeners[name] = callback; },
      focus() { this.focused = true; },
    };
  };
  const form = makeElement();
  const notice = makeElement();
  const noticeText = makeElement();
  const feedback = makeElement();
  const title = makeElement();
  const message = makeElement();
  const icon = makeElement();
  const close = makeElement();
  const button = makeElement();
  const label = makeElement();
  const spinner = makeElement();
  form.checkValidity = () => true;
  form.reset = () => { form.resets = (form.resets || 0) + 1; };
  form.querySelector = (selector) => selector === 'button[type="submit"]' ? button : null;
  button.querySelector = (selector) => selector === '[data-contact-submit-label]' ? label : spinner;
  feedback.querySelector = () => close;
  feedback.contains = () => false;
  const elements = {
    '#contactForm': form, '#contactNotice': notice, '#contactNoticeText': noticeText,
    '#contactFeedback': feedback, '#contactFeedbackTitle': title, '#contactFeedbackMessage': message, '#contactFeedbackIcon': icon,
  };
  let timer;
  let nextResponse = { ok: true, status: 200, json: async () => ({ ok: true, message: 'Your message has been sent.' }) };
  const modal = {
    show() { this.visible = true; feedback.listeners['shown.bs.modal'](); },
    hide() { feedback.listeners['hide.bs.modal'](); this.visible = false; feedback.listeners['hidden.bs.modal'](); },
  };
  const bootstrap = { Modal: { getOrCreateInstance: () => modal } };
  const context = {
    document: { querySelector: (selector) => elements[selector] || null, addEventListener: () => {}, activeElement: button },
    window: { bootstrap }, bootstrap, console, URLSearchParams,
    FormData: class { constructor() { return [['name', 'Amina']]; } },
    fetch: async () => nextResponse,
    setTimeout: (callback, delay) => { timer = { callback, delay }; return timer; },
    clearTimeout: () => {},
  };
  vm.runInNewContext(source, context);
  context.testInitContactForm();
  const submit = () => form.listeners.submit({ preventDefault() {} });
  await submit();
  assert.equal(title.textContent, 'Message sent');
  assert.equal(message.textContent, 'Your message has been sent.');
  assert.equal(notice.classList.contains('contact-note-success'), true);
  assert.equal(form.resets, 1);
  assert.equal(modal.visible, true);
  assert.equal(timer.delay, 3000);
  timer.callback();
  assert.equal(modal.visible, false);
  assert.equal(button.focused, true);

  nextResponse = { ok: false, status: 502, json: async () => ({ ok: false, message: 'Please try again later.' }) };
  await submit();
  assert.equal(title.textContent, 'Message not sent');
  assert.equal(message.textContent, 'Please try again later.');
  assert.equal(notice.classList.contains('contact-note-error'), true);
  assert.equal(form.resets, 1);
  assert.equal(button.disabled, false);
  assert.equal(timer.delay, 3000);
  timer.callback();
  assert.equal(modal.visible, false);
});
