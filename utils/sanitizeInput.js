'use strict';

function sanitizeText(value, { multiline = false } = {}) {
  if (typeof value !== 'string') return '';
  const normalized = value.normalize('NFC').replace(/\u0000/g, '');
  const withoutMarkup = normalized.replace(/<\/?[a-z][^>]*>/gi, '');
  const clean = multiline
    ? withoutMarkup.replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    : withoutMarkup.replace(/[\u0001-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ');
  return clean.trim();
}

function sanitizeEmail(value) {
  return sanitizeText(value).toLowerCase();
}

module.exports = { sanitizeText, sanitizeEmail };
