'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const pug = require('pug');

test('all layout modes include the shared theme script and toggle', () => {
  for (const layoutMode of ['landing', 'app', 'bare']) {
    const html = pug.renderFile(path.join(__dirname, '..', 'views', 'layout.pug'), {
      layoutMode, title: 'Test', adminAuthenticated: false, currentUserId: null, authMode: '',
    });
    assert.match(html, /<script src="\/js\/landing-theme\.js"><\/script>/);
    assert.match(html, /id="landingThemeToggle"[^>]*aria-label="Dark theme"/);
    assert.equal(html.includes('class="mobile-nav"'), layoutMode === 'landing');
    assert.ok(html.indexOf('/js/landing-theme.js') < html.indexOf('/css/style.css'));
  }
});

test('all layout modes show a WhatsApp support popup linking to DigiFy', () => {
  for (const layoutMode of ['landing', 'app', 'bare']) {
    const html = pug.renderFile(path.join(__dirname, '..', 'views', 'layout.pug'), {
      layoutMode, title: 'Test', adminAuthenticated: false, currentUserId: null, authMode: '',
    });
    assert.match(html, /<details class="whatsapp-contact">/);
    assert.match(html, /aria-label="WhatsApp support"/);
    assert.match(html, /Hello there! WhatsApp us here for any questions\./);
    assert.match(html, /href="https:\/\/wa\.me\/255772106878" target="_blank" rel="noopener noreferrer"/);
  }
});

test('landing theme restores and saves the selected theme', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'landing-theme.js'), 'utf8');
  const classes = new Set();
  const root = {
    dataset: {},
    classList: {
      add: (value) => classes.add(value),
      remove: (value) => classes.delete(value),
    },
  };
  const icon = {};
  const toggleClasses = new Set();
  const attributes = {};
  const toggle = {
    hidden: true, offsetWidth: 48,
    classList: {
      add: (value) => toggleClasses.add(value),
      remove: (value) => toggleClasses.delete(value),
    },
    querySelector: () => icon,
    setAttribute: (name, value) => { attributes[name] = value; },
    addEventListener: (_name, listener) => { toggle.click = listener; },
  };
  const meta = { setAttribute: (_name, value) => { meta.content = value; } };
  let ready;
  let saved = 'dark';
  let timer;
  const context = {
    document: {
      documentElement: root,
      getElementById: () => toggle,
      querySelector: () => meta,
      addEventListener: (_name, listener) => { ready = listener; },
    },
    localStorage: {
      getItem: (key) => { assert.equal(key, 'digify-landing-theme'); return saved; },
      setItem: (key, value) => { assert.equal(key, 'digify-landing-theme'); saved = value; },
    },
    setTimeout: (callback) => { timer = callback; return 1; },
    clearTimeout: () => {},
    console,
  };
  vm.runInNewContext(source, context);
  assert.equal(root.dataset.landingTheme, 'dark');
  ready();
  assert.equal(toggle.hidden, false);
  assert.equal(attributes.title, 'Switch to light theme');
  assert.equal(attributes['aria-pressed'], 'true');
  assert.equal(meta.content, '#10232d');
  toggle.click();
  assert.equal(root.dataset.landingTheme, 'light');
  assert.equal(saved, 'light');
  assert.equal(attributes.title, 'Switch to dark theme');
  assert.equal(attributes['aria-pressed'], 'false');
  assert.equal(meta.content, '#f5f7f9');
  assert.equal(classes.has('landing-theme-changing'), true);
  timer();
  assert.equal(classes.has('landing-theme-changing'), false);
  assert.equal(toggleClasses.has('is-switching'), false);
});

test('landing theme remains usable when browser storage is unavailable', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'landing-theme.js'), 'utf8');
  const root = { dataset: {}, classList: { add() {}, remove() {} } };
  const toggle = {
    classList: { add() {}, remove() {} }, querySelector: () => ({}), setAttribute() {},
    addEventListener: (_name, listener) => { toggle.click = listener; },
  };
  let ready;
  const warnings = [];
  vm.runInNewContext(source, {
    document: {
      documentElement: root, getElementById: () => toggle, querySelector: () => null,
      addEventListener: (_name, listener) => { ready = listener; },
    },
    localStorage: {
      getItem() { throw new Error('Storage disabled'); },
      setItem() { throw new Error('Storage disabled'); },
    },
    setTimeout: () => 1, clearTimeout() {},
    console: { warn: (...args) => warnings.push(args) },
  });
  assert.equal(root.dataset.landingTheme, 'light');
  ready();
  toggle.click();
  assert.equal(root.dataset.landingTheme, 'dark');
  assert.equal(warnings.length, 2);
});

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
