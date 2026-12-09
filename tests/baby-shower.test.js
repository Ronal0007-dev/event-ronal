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

const keys = ['baby-shower-05-sage-nursery', 'baby-shower-06-blush-blossom', 'baby-shower-07-ivory-embrace'];
const event = {
  id: 'baby-shower-test', category: 'baby-shower', eventName: 'Celebrating Amina',
  eventDate: new Date('2027-07-18T13:00:00Z'), venue: 'The Grand Hall',
  venueAddress: 'Dodoma', cardLanguage: 'en', accentColor: '#4f9a89',
  rsvpDetails: 'RSVP by 1 July',
};

test('baby shower gallery opens three distinct editable template designs', () => {
  const previews = new Set();
  for (const key of keys) {
    assert.ok(DESIGNS.some((entry) => entry.key === key && entry.category === 'baby-shower'));
    const design = defaultDesign({ ...event, template: { designKey: key } });
    assert.equal(CardDesign.validate(design), true);
    assert.equal(validateAndUpdates(design).error, undefined);
    assert.ok(design.elements.some((element) => element.type === 'asset'));
    for (const binding of ['eventName', 'eventDate', 'venue', 'venueAddress']) {
      assert.ok(design.elements.some((element) => element.binding === binding));
    }
    const preview = renderDesign(key, event.accentColor, { preview: true }).svg;
    assert.match(preview, /Amara/);
    assert.doesNotMatch(renderDesign(key, event.accentColor).svg, /Amara/);
    previews.add(preview);
  }
  assert.equal(previews.size, keys.length);
  assert.notEqual(renderDesign(keys[0], '#4f9a89', { preview: true }).svg, renderDesign(keys[0], '#375534', { preview: true }).svg);
});

test('baby shower design synchronizes event details and retains personal wording and artwork', () => {
  const design = defaultDesign({
    ...event, template: { designKey: keys[0] },
    familyDescriptionEn: 'Please celebrate {{eventName}} with us.',
    invitationContactName: 'Host', invitationContactPhone: '+255712345678',
  });
  assert.equal(design.elements.find((element) => element.id === 'invitation').text, 'Please celebrate Celebrating Amina with us.');
  assert.match(design.elements.find((element) => element.id === 'rsvp').text, /Host \+255712345678/);
  design.elements.find((element) => element.binding === 'venue').text = 'New venue';
  design.elements.find((element) => element.id === 'onesie').color = '#e2c6bd';
  assert.equal(validateAndUpdates(design).updates.venue, 'New venue');
  assert.match(CardDesign.svg(design), /#e2c6bd/);
  const sw = defaultDesign({ ...event, cardLanguage: 'sw', template: { designKey: keys[1] } });
  assert.match(sw.elements.find((element) => element.id === 'invitation').text, /Karibu/);
});

test('baby shower originals and edited cards export at high resolution with guest QR areas', async () => {
  for (const key of keys) {
    const template = { designKey: key };
    const design = defaultDesign({ ...event, template });
    design.elements.find((element) => element.id === 'heading').text = 'Welcome baby';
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
        assert.equal(isCurrentCard(url, 'baby-shower'), true);
        const crop = await image.clone().extract({ left: 660, top: 2400, width: 420, height: 420 }).greyscale().toBuffer();
        assert.ok((await sharp(crop).stats()).channels[0].stdev > 50);
      } finally {
        await deleteCardFile(url);
      }
    }
  }
  assert.equal(isCurrentCard('/generated-cards/1-token-v22-12345678-1234-1234-1234-123456789abc.jpg', 'baby-shower'), false);
});
