'use strict';
const {
  getSmtpConfig,
  createSmtpTransport
} = require('./passwordResetEmailService');

const SUBJECTS = {
  'getting-started': 'Getting started',
  invitations: 'Invitations and delivery',
  'check-in': 'Guest check-in',
  other: 'Other',
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

async function sendContactEmail({
  name,
  email,
  subject,
  message
}) {
  const config = getSmtpConfig();
  if (!config) {
    throw new Error('Contact email is not configured. Set SMTP_HOST, SMTP_PORT, and SMTP_FROM, plus SMTP_USER and SMTP_PASS when authentication is required.');
  }

  const recipient = String(process.env.CONTACT_TO || config.from).trim();
  const safeName = escapeHtml(name);
  const safeEmail = escapeHtml(email);
  const safeSubject = SUBJECTS[subject];
  const safeMessage = escapeHtml(message).replace(/\r?\n/g, '<br>');
  const transporter = createSmtpTransport(config);

  await transporter.sendMail({
    from: config.from,
    to: recipient,
    replyTo: email,
    subject: `Website contact: ${safeSubject}`,
    text: `Name: ${name}\nEmail: ${email}\nTopic: ${safeSubject}\n\n${message}`,
    html: `<h2>Website contact message</h2><p><strong>Name:</strong> ${safeName}</p><p><strong>Email:</strong> ${safeEmail}</p><p><strong>Topic:</strong> ${escapeHtml(safeSubject)}</p><p>${safeMessage}</p>`,
  });
}

module.exports = {
  sendContactEmail,
  SUBJECTS
};
