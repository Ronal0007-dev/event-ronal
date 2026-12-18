'use strict';
const { sendContactEmail, SUBJECTS } = require('../services/contactEmailService');
const { getSmtpConfig } = require('../services/passwordResetEmailService');
const { sanitizeText, sanitizeEmail } = require('../utils/sanitizeInput');

function validateContactInput(body = {}) {
  const name = sanitizeText(body.name);
  const email = sanitizeEmail(body.email);
  const subject = sanitizeText(body.subject);
  const message = sanitizeText(body.message, { multiline: true });

  if (name.length < 2 || name.length > 100) return { error: 'Enter your name (2–100 characters).' };
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Enter a valid email address.' };
  if (!Object.hasOwn(SUBJECTS, subject)) return { error: 'Choose a topic for your message.' };
  if (message.length < 10 || message.length > 5000) return { error: 'Your message must be between 10 and 5,000 characters.' };

  return { value: { name, email, subject, message } };
}

exports.submit = async (req, res) => {
  const result = validateContactInput(req.body);
  if (result.error) return res.status(422).json({ ok: false, message: result.error });
  if (!getSmtpConfig()) {
    return res.status(503).json({ ok: false, message: 'We could not send your message right now. Please try again later.' });
  }

  try {
    await sendContactEmail(result.value);
    return res.json({ ok: true, message: 'Thanks for reaching out. Your message has been sent.' });
  } catch (error) {
    console.error('[contact] Email delivery failed:', error);
    return res.status(502).json({ ok: false, message: 'We could not send your message right now. Please try again later.' });
  }
};

exports.validateContactInput = validateContactInput;
