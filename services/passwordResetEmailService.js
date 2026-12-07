'use strict';
const nodemailer = require('nodemailer');
const { appUrl } = require('./cardGeneratorService');

function getSmtpConfig() {
  const host = String(process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const from = String(process.env.SMTP_FROM || '').trim();
  const user = String(process.env.SMTP_USER || '').trim();
  const pass = String(process.env.SMTP_PASS || '');
  if (!host || !from || !Number.isInteger(port) || port < 1 || port > 65535 || Boolean(user) !== Boolean(pass)) return null;
  return { host, port, from, user, pass, secure: process.env.SMTP_SECURE === 'true' || port === 465 };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function createSmtpTransport(config) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    ...(config.user ? { auth: { user: config.user, pass: config.pass } } : {}),
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

async function verifySmtpConnection() {
  const config = getSmtpConfig();
  if (!config) throw new Error('Password reset email is not configured.');

  const transporter = createSmtpTransport(config);
  try {
    await transporter.verify();
  } finally {
    transporter.close();
  }
}

async function sendResetEmail(account, token, { path: resetPath, subject, heading }) {
  const config = getSmtpConfig();
  if (!config) throw new Error('Password reset email is not configured. Set SMTP_HOST, SMTP_PORT, and SMTP_FROM, plus SMTP_USER and SMTP_PASS when authentication is required.');

  const transporter = createSmtpTransport(config);
  const resetUrl = `${appUrl()}${resetPath}?token=${encodeURIComponent(token)}`;
  const name = escapeHtml(account.fullName);
  try {
    await transporter.sendMail({
      from: config.from,
      to: account.email,
      subject,
      text: `Hello ${account.fullName},\n\nUse the link below to reset your ${heading} password. This link expires in 30 minutes and can only be used once.\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
      html: `<p>Hello ${name},</p><p>We received a request to reset your ${escapeHtml(heading)} password.</p><p><a href="${resetUrl}">Reset your password</a></p><p>This link expires in 30 minutes and can only be used once. If you did not request this, you can ignore this email.</p>`,
    });
  } finally {
    transporter.close();
  }
}

async function sendPasswordResetEmail(user, token) {
  return sendResetEmail(user, token, {
    path: '/reset-password',
    subject: 'Reset your Event Invite password',
    heading: 'Event Invite account',
  });
}

async function sendAdminPasswordResetEmail(admin, token) {
  return sendResetEmail(admin, token, {
    path: '/admin/reset-password',
    subject: 'Reset your Event Invite administrator password',
    heading: 'Event Invite administrator',
  });
}

module.exports = {
  getSmtpConfig,
  createSmtpTransport,
  verifySmtpConnection,
  sendPasswordResetEmail,
  sendAdminPasswordResetEmail,
};
