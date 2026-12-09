'use strict';

process.env.CARD_STORAGE_PROVIDER = 'local';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const sharp = require('sharp');
const CardDesign = require('../public/js/card-design');
const { DESIGNS, renderDesign } = require('../services/templateDesigns');
const { defaultDesign, validateAndUpdates } = require('../services/canvasDesignService');
const { generateCard, deleteCardFile } = require('../services/cardGeneratorService');
const { isCurrentCard } = require('../services/guestCardService');

const keys = ['anniversary-05-gilded-lilies', 'anniversary-06-candlelit-garden', 'anniversary-07-forever-keepsake'];
const event = {
  id: 'anniversary-test', category: 'anniversary', eventName: 'Amina & Baraka',
  eventDate: new Date('2027-07-18T13:00:00Z'), venue: 'The Grand Hall',
  venueAddress: 'Dodoma', cardLanguage: 'en', accentColor: '#7d1f3a',
  rsvpDetails: 'RSVP with the family',
};

test('anniversary gallery and editor share three distinct, editable designs', () => {
  const previews = new Set();
  for (const key of keys) {
    assert.ok(DESIGNS.some((entry) => entry.key === key && entry.category === 'anniversary'));
    const design = defaultDesign({ ...event, template: { designKey: key } });
    assert.equal(CardDesign.validate(design), true);
    assert.equal(validateAndUpdates(design).error, undefined);
    assert.ok(design.elements.some((element) => element.type === 'asset'));
    assert.ok(design.elements.some((element) => element.id === 'heading' && !element.binding));
    for (const binding of ['eventName', 'eventDate', 'venue', 'venueAddress']) {
      assert.ok(design.elements.some((element) => element.binding === binding));
    }
    const preview = renderDesign(key, event.accentColor, { preview: true }).svg;
    assert.match(preview, /Amara/);
    assert.doesNotMatch(renderDesign(key, event.accentColor).svg, /Amara/);
    previews.add(preview);
  }
  assert.equal(previews.size, keys.length);
  assert.notEqual(renderDesign(keys[0], '#7d1f3a').svg, renderDesign(keys[0], '#375534').svg);
});

test('anniversary editor updates bound details and retains custom text and artwork', () => {
  const design = defaultDesign({ ...event, template: { designKey: keys[0] } });
  design.elements.find((element) => element.id === 'milestone').text = '25';
  design.elements.find((element) => element.binding === 'venue').text = 'New venue';
  design.elements.find((element) => element.id === 'lily-upper').color = '#fffefa';
  assert.equal(validateAndUpdates(design).updates.venue, 'New venue');
  const svg = CardDesign.svg(design);
  assert.match(svg, />25</);
  assert.match(svg, /#fffefa/);
});

test('anniversary defaults include existing invitation wording and organizer contact', () => {
  const design = defaultDesign({
    ...event, template: { designKey: keys[1] },
    familyDescriptionEn: 'Celebrate {{eventName}} with us.',
    invitationContactName: 'Host', invitationContactPhone: '+255712345678',
  });
  assert.equal(design.elements.find((element) => element.id === 'invitation').text, 'Celebrate Amina & Baraka with us.');
  assert.match(design.elements.find((element) => element.id === 'rsvp').text, /Host \+255712345678/);
  assert.equal(validateAndUpdates(design).error, undefined);
});

test('anniversary cards export editable and original designs in high resolution', async () => {
  for (const key of keys) {
    const template = { designKey: key };
    const design = defaultDesign({ ...event, template });
    design.elements.find((element) => element.id === 'heading').text = 'Our celebration';
    for (const canvasDesign of [null, design]) {
      const url = await generateCard({
        guest: { guestName: 'A Guest', cardType: 'Single', qrToken: `${key}-${canvasDesign ? 'edited' : 'original'}` },
        event: { ...event, canvasDesign }, template,
      });
      try {
        const image = sharp(path.join(__dirname, '..', 'public', url));
        const metadata = await image.metadata();
        assert.equal(metadata.width, 2160);
        assert.equal(metadata.height, 3000);
        assert.equal(isCurrentCard(url, 'anniversary'), true);
        const crop = await image.clone().extract({ left: 660, top: 2400, width: 420, height: 420 }).greyscale().toBuffer();
        assert.ok((await sharp(crop).stats()).channels[0].stdev > 50);
      } finally {
        await deleteCardFile(url);
      }
    }
  }
  assert.equal(isCurrentCard('/generated-cards/1-token-v22-12345678-1234-1234-1234-123456789abc.jpg', 'anniversary'), false);
});
