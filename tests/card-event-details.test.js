'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const CardDesign = require('../public/js/card-design');
const { DESIGNS, renderDesign } = require('../services/templateDesigns');
const { defaultDesign, validateAndUpdates, valuesForEvent } = require('../services/canvasDesignService');

const event = {
  eventName: 'Celebration', eventDate: new Date('2027-07-18T21:30:00Z'),
  venue: 'The Grand Hall', venueAddress: 'Dar es Salaam', cardLanguage: 'en',
};

test('every template starts with editable date, time and venue in separate columns', () => {
  for (const template of DESIGNS) {
    const design = defaultDesign({ ...event, category: template.category, template: { designKey: template.key } });
    assert.ok(CardDesign.validate(design), template.key);
    const date = design.elements.find((e) => e.datePart === 'date');
    const time = design.elements.find((e) => e.datePart === 'time');
    const venue = design.elements.find((e) => e.binding === 'venue');
    const address = design.elements.find((e) => e.binding === 'venueAddress');
    assert.ok(date.x < time.x && time.x < venue.x, template.key);
    assert.equal(date.y, time.y);
    assert.equal(time.y, venue.y);
    assert.equal(address.x, venue.x);
    assert.ok(address.y > venue.y);
    assert.equal(design.elements.filter((e) => /^detail-icon-/.test(e.id)).length, 3);
    assert.equal(design.elements.filter((e) => /^detail-rule-/.test(e.id)).length, 2);
    assert.equal(validateAndUpdates(design).error, undefined, template.key);
  }
});

test('date and time use East African time and stay synchronized on save and export', () => {
  const design = defaultDesign({ ...event, category: 'confirmation', template: { designKey: 'confirmation-05-crimson-dove' } });
  const date = design.elements.find((e) => e.datePart === 'date');
  const time = design.elements.find((e) => e.datePart === 'time');
  assert.equal(CardDesign.formatDatePart(date.text, 'date', 'en'), '19 JULY 2027\nMONDAY');
  assert.equal(CardDesign.formatDatePart(date.text, 'date', 'sw'), '19 JULAI 2027\nJUMATATU');
  assert.equal(CardDesign.formatDatePart(time.text, 'time', 'en'), '12:30 AM');
  time.text = '2027-07-19T13:15';
  assert.match(validateAndUpdates(design).error, /same event date and time/);
  date.text = time.text;
  assert.equal(validateAndUpdates(design).updates.eventDate.toISOString(), '2027-07-19T10:15:00.000Z');
  const svg = CardDesign.svg(design, valuesForEvent({ ...event, eventDate: new Date('2027-07-19T10:15:00Z') }, true));
  assert.match(svg, /1:15 PM/);
  assert.match(svg, /19 JULY 2027/);
});

test('Kiswahili defaults translate the detail labels', () => {
  const design = defaultDesign({ ...event, cardLanguage: 'sw' });
  assert.deepEqual(design.elements.filter((e) => /^detail-label-/.test(e.id)).map((e) => e.text),
    ['Tarehe', 'Muda', 'Mahali']);
});

test('long venue details fit within their independent boxes', () => {
  const longEvent = { ...event, category: 'baby-shower', template: { designKey: 'baby-shower-07-ivory-embrace' },
    venue: 'W'.repeat(255), venueAddress: 'A'.repeat(255) };
  const design = defaultDesign(longEvent);
  for (const binding of ['venue', 'venueAddress']) {
    const element = design.elements.find((e) => e.binding === binding);
    const layout = CardDesign.textLayout(element, element.text);
    assert.equal(layout.fits, true, binding);
    assert.equal(layout.lines.join(''), element.text);
  }
  assert.equal(validateAndUpdates(design).error, undefined);
});

test('engagement and graduation gallery previews include the three detail icons', () => {
  for (const key of ['engagement-01-promise-rings', 'graduation-01-ivory-and-olive']) {
    const preview = renderDesign(key, '#a0782a', { preview: true }).svg;
    assert.match(preview, /12:00 AM|4:00 PM/);
    assert.match(preview, /THE GRAND HALL/);
    assert.match(preview, /18 JULY 2027/);
  }
});
