'use strict';

function publicEventUrl(event) {
  const slug = event.eventName.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 48).replace(/-+$/, '') || 'event';
  return `/e/${slug}-${event.id}`;
}

function publicEventId(value) {
  if (typeof value !== 'string' || value.length > 69) return null;
  const match = /^[a-z0-9]+(?:-[a-z0-9]+)*-([1-9][0-9]{0,19})$/i.exec(value);
  if (!match || BigInt(match[1]) > 18446744073709551615n) return null;
  return match[1];
}

module.exports = { publicEventUrl, publicEventId };
