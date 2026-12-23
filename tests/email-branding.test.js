'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const accountEmail = require('../services/accountEmailService');
const resetEmail = require('../services/passwordResetEmailService');
const contactEmail = require('../services/contactEmailService');
const { brandedEmail } = require('../services/emailBranding');

test('all outgoing email types include branding and preserve their content', async (t) => {
  const env = {
    SMTP_HOST: 'mail.example.test', SMTP_PORT: '587', SMTP_FROM: 'noreply@example.test',
    SMTP_USER: '', SMTP_PASS: '', APP_URL: 'https://events.example.test',
    REGISTRATION_NOTIFICATION_EMAIL: 'owner@example.test', CONTACT_TO: 'contact@example.test',
    NODE_ENV: 'test',
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
    process.env[key] = value;
  }
  const messages = [];
  t.mock.method(nodemailer, 'createTransport', () => ({
    async sendMail(message) { messages.push(message); return { accepted: [message.to] }; },
    close() {},
  }));
  const user = { fullName: 'A <Guest>', email: 'guest@example.test', signupMethod: 'PASSWORD' };
  await accountEmail.sendConfirmationEmail(user, 'confirmation-token');
  await accountEmail.sendRegistrationNotification(user);
  await accountEmail.sendSignInNotification(user, 'PASSWORD');
  await accountEmail.sendSecurityNotification(user, false, 'user');
  await accountEmail.sendSecurityNotification(user, true, 'admin');
  await resetEmail.sendPasswordResetEmail(user, 'reset-token');
  await resetEmail.sendAdminPasswordResetEmail(user, 'admin-token');
  await contactEmail.sendContactEmail({
    name: 'A <Guest>', email: 'guest@example.test', subject: 'other', message: '<script>unsafe</script>\nHello',
  });

  assert.equal(messages.length, 8);
  for (const message of messages) {
    assert.match(message.html, /src="cid:digify-logo@digify\.co\.tz"/);
    assert.match(message.html, /<td align="center"[^>]*><a href="https:\/\/www\.digify\.co\.tz"><img src="cid:digify-logo@digify\.co\.tz"/);
    assert.match(message.html, /src="cid:digify-website-icon@digify\.co\.tz"/);
    assert.match(message.html, /src="cid:digify-phone-icon@digify\.co\.tz"/);
    assert.match(message.html, /href="https:\/\/www\.digify\.co\.tz"/);
    assert.match(message.html, /href="tel:\+255772106878"/);
    assert.match(message.text, /Website: https:\/\/www\.digify\.co\.tz\nPhone: \+255772106878/);
    assert.equal(message.attachments[0].cid, 'digify-logo@digify.co.tz');
  }
  assert.match(messages[0].html, /A &lt;Guest&gt;/);
  assert.match(messages[0].html, /href="https:\/\/events\.example\.test\/confirm-email\?token=confirmation-token"/);
  assert.match(messages[5].html, /href="https:\/\/events\.example\.test\/reset-password\?token=reset-token"/);
  assert.match(messages[6].html, /href="https:\/\/events\.example\.test\/admin\/reset-password\?token=admin-token"/);
  assert.equal(messages[7].to, 'contact@example.test');
  assert.equal(messages[7].replyTo, user.email);
  assert.match(messages[7].html, /&lt;script&gt;unsafe&lt;\/script&gt;<br>Hello/);
  assert.doesNotMatch(messages[7].html, /<script>/);
});

test('email logo and footer icons are embedded in the generated MIME message', async () => {
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
  const result = await transport.sendMail({
    from: 'noreply@example.test', to: 'guest@example.test', subject: 'Test',
    ...brandedEmail({ text: 'Hello' }),
  });
  const message = result.message.toString();
  assert.match(message, /Content-Type: multipart\/alternative/);
  assert.match(message, /Content-Type: image\/png/);
  assert.match(message, /Content-ID: <digify-logo@digify\.co\.tz>/);
  assert.match(message, /Content-ID: <digify-website-icon@digify\.co\.tz>/);
  assert.match(message, /Content-ID: <digify-phone-icon@digify\.co\.tz>/);
  assert.match(message, /Content-Disposition: inline/);
});
