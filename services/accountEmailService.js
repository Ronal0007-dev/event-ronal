'use strict';
const {
  getSmtpConfig,
  createSmtpTransport
} = require('./passwordResetEmailService');
const {
  appUrl
} = require('./cardGeneratorService');
const { brandedEmail } = require('./emailBranding');

async function sendAccountEmail(to, subject, text) {
  const config = getSmtpConfig();
  if (!config) throw Object.assign(new Error('Account email is not configured.'), {
    code: 'SMTP_NOT_CONFIGURED'
  });
  const transporter = createSmtpTransport(config);
  try {
    const result = await transporter.sendMail({
      from: config.from,
      to,
      subject,
      ...brandedEmail({ text })
    });
    if (!result.accepted?.length) throw Object.assign(new Error('Email provider did not accept the recipient.'), {
      code: 'RECIPIENT_REJECTED'
    });
  } finally {
    transporter.close();
  }
}

async function sendConfirmationEmail(user, token) {
  const base = new URL(appUrl());
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash ||
    (process.env.NODE_ENV === 'production' && (base.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)))) {
    throw Object.assign(new Error('APP_URL must be a publicly reachable HTTPS URL for account confirmation.'), {
      code: 'INVALID_APP_URL'
    });
  }
  const url = `${appUrl()}/confirm-email?token=${encodeURIComponent(token)}`;
  await sendAccountEmail(
    user.email,
    'Confirm your DigiFy account',
    `Hello ${user.fullName},\n\nConfirm your email and choose your account password using the link below. The link expires in 24 hours and can be used once.\n\n${url}\n\nIf you did not request this account, ignore this email.`
  );
}

async function sendRegistrationNotification(user) {
  const recipient = String(process.env.REGISTRATION_NOTIFICATION_EMAIL || 'digify.event@gmail.com').trim();
  if (!/^\S+@\S+\.\S+$/.test(recipient)) throw Object.assign(new Error('Registration notification email is invalid.'), {
    code: 'INVALID_NOTIFICATION_EMAIL'
  });
  await sendAccountEmail(
    recipient,
    'New confirmed DigiFy account',
    `A user has confirmed their DigiFy account.\n\nName: ${user.fullName}\nEmail: ${user.email}\nSign-up method: ${user.signupMethod}\n`
  );
}

async function sendSignInNotification(user, method) {
  await sendAccountEmail(
    user.email,
    'New sign-in to your DigiFy account',
    `Hello ${user.fullName},\n\nYour DigiFy account was signed in on ${new Date().toISOString()} using ${method === 'GOOGLE' ? 'Google' : 'your password'}.\n\nIf this was not you, reset your password and contact support.\n\n${appUrl()}/forgot-password`
  );
}

async function sendSecurityNotification(user, permanent, recipient) {
  const to = recipient === 'admin' ?
    String(process.env.REGISTRATION_NOTIFICATION_EMAIL || 'digify.event@gmail.com').trim() :
    user.email;
  if (!/^\S+@\S+\.\S+$/.test(to)) throw Object.assign(new Error('Security notification email is invalid.'), {
    code: 'INVALID_NOTIFICATION_EMAIL'
  });
  const action = permanent ?
    'The account is locked until an administrator unlocks it.' :
    'Sign-in is temporarily locked for five minutes.';
  await sendAccountEmail(
    to,
    'DigiFy account security alert',
    `Multiple incorrect password attempts were made for ${user.email}.\n\n${action}\n\nIf this was not you, contact support and change your password after the account is unlocked.\n\n${appUrl()}/forgot-password`
  );
}

module.exports = {
  sendConfirmationEmail,
  sendRegistrationNotification,
  sendSignInNotification,
  sendSecurityNotification
};
