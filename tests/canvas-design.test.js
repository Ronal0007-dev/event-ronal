'use strict';
process.env.CARD_STORAGE_PROVIDER = 'local';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const sharp = require('sharp');
const designTools = require('../public/js/card-design');
const { defaultDesign, validateAndUpdates } = require('../services/canvasDesignService');
const { generateCard, deleteCardFile } = require('../services/cardGeneratorService');

const event = {
  id: 'canvas-test', category: 'engagement', eventName: 'Our Engagement',
  brideName: 'Amina', groomName: 'Baraka', eventDate: new Date('2026-12-18T07:00:00Z'),
  venue: 'The Grand Hall', venueAddress: 'Dodoma', cardLanguage: 'en', accentColor: '#762e42',
};

test('canvas validates elements, synchronizes event details and escapes text', () => {
  const design = defaultDesign(event);
  assert.equal(designTools.validate(design), true);
  design.elements.find((e) => e.binding === 'venue').text = 'New venue';
  const result = validateAndUpdates(design);
  assert.equal(result.updates.venue, 'New venue');
  assert.equal(result.updates.eventDate.toISOString(), event.eventDate.toISOString());
  design.elements[0].text = '<script>alert(1)</script>';
  assert.doesNotMatch(designTools.svg(design), /<script>/);
  design.elements[0].color = 'url(https://example.com)';
  assert.equal(designTools.validate(design), false);
});

test('canvas rejects invalid dates and duplicate bound fields', () => {
  const design = defaultDesign(event);
  design.elements.find((e) => e.binding === 'eventDate').text = '2026-02-31T12:00';
  assert.match(validateAndUpdates(design).error, /date/i);
  design.elements.push({ ...design.elements[0], id: 'other' });
  assert.equal(designTools.validate(design), false);
});

test('canvas exports both orientations with a guest-specific QR', async () => {
  for (const orientation of ['portrait', 'landscape']) {
    const design = defaultDesign(event);
    design.orientation = orientation;
    const url = await generateCard({
      guest: { guestName: 'A Guest', cardType: 'Single', qrToken: `canvas-${orientation}` },
      event: { ...event, canvasDesign: design },
      template: { designKey: 'engagement-01-promise-rings' },
    });
    try {
      const image = sharp(path.join(__dirname, '..', 'public', url));
      const metadata = await image.metadata();
      const dims = designTools.size(design);
      assert.equal(metadata.width, dims.width * 2);
      assert.equal(metadata.height, dims.height * 2);
      const qrLayout = designTools.guestQrLayout(dims.width, dims.height);
      const crop = await image.clone().extract({ left: qrLayout.x * 2, top: qrLayout.y * 2, width: qrLayout.size * 2, height: qrLayout.size * 2 }).greyscale().toBuffer();
      const qr = await sharp(crop).stats();
      assert.ok(qr.channels[0].stdev > 50);
    } finally {
      await deleteCardFile(url);
    }
  }
});
