'use strict';
const { sanitizeText } = require('./sanitizeInput');

const BOOKING_CATEGORY_FIELDS = {
  movie: [
    { name: 'movieTitle', label: 'Film title', maxLength: 160, required: true },
    { name: 'language', label: 'Language', maxLength: 80 },
    { name: 'rating', label: 'Age rating', maxLength: 40 },
    { name: 'runtime', label: 'Runtime', maxLength: 40 },
  ],
  'sports-marathon': [
    { name: 'distance', label: 'Race distance / sport', maxLength: 100, required: true },
    { name: 'route', label: 'Route', maxLength: 255 },
    { name: 'cutoffTime', label: 'Cut-off time', maxLength: 80 },
  ],
  'comedy-show': [
    { name: 'performers', label: 'Performers', maxLength: 255, required: true },
    { name: 'ageRestriction', label: 'Age restriction', maxLength: 80 },
    { name: 'showDuration', label: 'Show duration', maxLength: 80 },
  ],
  'music-concert': [
    { name: 'performers', label: 'Performers', maxLength: 255, required: true },
    { name: 'genre', label: 'Music genre', maxLength: 100 },
    { name: 'doorsOpen', label: 'Doors open', maxLength: 80 },
  ],
};

function parseBookingDetails(category, body = {}) {
  const fields = BOOKING_CATEGORY_FIELDS[category];
  if (!fields) return { details: null, error: 'Choose a valid ticket event category.' };
  const details = {};
  for (const field of fields) {
    const value = sanitizeText(body[field.name]);
    if (value.length > field.maxLength) {
      return { details: null, error: `${field.label} must be no longer than ${field.maxLength} characters.` };
    }
    if (field.required && !value) {
      return { details: null, error: `Enter ${field.label.toLowerCase()} for this event.` };
    }
    if (value) details[field.name] = value;
  }
  return { details, error: null };
}

function formatBookingDetails(category, details = {}) {
  return (BOOKING_CATEGORY_FIELDS[category] || [])
    .filter((field) => details[field.name])
    .map((field) => ({ label: field.label, value: details[field.name] }));
}

module.exports = { BOOKING_CATEGORY_FIELDS, parseBookingDetails, formatBookingDetails };
