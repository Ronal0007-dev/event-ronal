'use strict';

process.env.CARD_STORAGE_PROVIDER = 'local';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const sharp = require('sharp');
const { DESIGNS, renderDesign } = require('../services/templateDesigns');
const { generateCard, deleteCardFile } = require('../services/cardGeneratorService');
const { isCurrentCard } = require('../services/guestCardService');
const { defaultTypographySettings } = require('../utils/eventTypography');

test('engagement gallery contains fifteen distinct designs with editable backgrounds', () => {
  const designs = DESIGNS.filter((design) => design.category === 'engagement');
  assert.equal(designs.length, 15);
  const backgrounds = new Set(designs.map((design) => renderDesign(design.key, '#c46a3a').svg));
  assert.equal(backgrounds.size, 15);
  assert.notEqual(renderDesign(designs[0].key, '#c46a3a').svg, renderDesign(designs[0].key, '#375534').svg);
  for (const design of designs) {
    assert.match(renderDesign(design.key, '#c46a3a', { preview: true }).svg, /ENGAGEMENT/);
  }
});

test('older cards are refreshed for the guest name treatment', () => {
  const id = '12345678-1234-1234-1234-123456789abc';
  assert.equal(isCurrentCard(`/generated-cards/1-token-v23-${id}.jpg`, 'engagement'), false);
  assert.equal(isCurrentCard(`/generated-cards/1-token-v22-${id}.jpg`, 'wedding'), false);
  assert.equal(isCurrentCard(`/generated-cards/1-token-v29-${id}.jpg`, 'engagement'), false);
  assert.equal(isCurrentCard(`/generated-cards/1-token-v30-${id}.jpg`, 'engagement'), false);
  assert.equal(isCurrentCard(`/generated-cards/1-token-v31-${id}.jpg`, 'engagement'), true);
  assert.equal(isCurrentCard(`/generated-cards/1-token-v31-${id}.jpg`, 'wedding'), true);
});

test('engagement templates export high-resolution guest cards', async () => {
  const event = {
    id: 'engagement-test', category: 'engagement', eventName: 'Our Engagement',
    brideName: 'Amina', groomName: 'Baraka', eventDate: new Date('2026-12-18T07:00:00Z'),
    venue: 'The Grand Hall', venueAddress: 'Dodoma', cardLanguage: 'en',
    accentColor: '#c46a3a', typographySettings: defaultTypographySettings('engagement'),
  };
  for (const key of ['engagement-01-promise-rings', 'engagement-02-starlit-promise']) {
    const url = await generateCard({
      guest: { guestName: 'A Guest', cardType: 'Single', qrToken: key },
      event,
      template: { designKey: key },
    });
    try {
      const metadata = await sharp(path.join(__dirname, '..', 'public', url)).metadata();
      assert.equal(metadata.width, 2160);
      assert.equal(metadata.height, 3000);
      assert.match(url, /-v31-/);
    } finally {
      await deleteCardFile(url);
    }
  }
});
