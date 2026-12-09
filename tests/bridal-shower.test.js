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

const keys = ['bridal-shower-05-petal-watercolour', 'bridal-shower-06-pearl-ribbon', 'bridal-shower-07-blue-botanical'];
const event = {
  id: 'bridal-shower-test', category: 'bridal-shower', eventName: 'Amina Mushi',
  eventDate: new Date('2027-07-18T13:00:00Z'), venue: 'The Grand Hall',
  venueAddress: 'Dodoma', cardLanguage: 'en', accentColor: '#d4688a', rsvpDetails: 'RSVP by 1 July',
};

test('bridal gallery previews and editable defaults are distinct and fit the card', () => {
  const previews = new Set();
  for (const key of keys) {
    assert.ok(DESIGNS.some((design) => design.key === key && design.category === 'bridal-shower'));
    const design = defaultDesign({ ...event, template: { designKey: key } });
    assert.equal(CardDesign.validate(design), true);
    assert.equal(validateAndUpdates(design).error, undefined);
    for (const binding of ['eventName', 'eventDate', 'venue', 'venueAddress']) {
      assert.ok(design.elements.some((element) => element.binding === binding));
    }
    assert.ok(design.elements.filter((element) => element.type === 'text').every((element) => element.y + element.height <= 1140));
    const preview = renderDesign(key, event.accentColor, { preview: true }).svg;
    assert.match(preview, /Amara/);
    assert.doesNotMatch(renderDesign(key, event.accentColor).svg, /Amara/);
    previews.add(preview);
  }
  assert.equal(previews.size, keys.length);
  assert.notEqual(renderDesign(keys[0], '#d4688a', { preview: true }).svg, renderDesign(keys[0], '#375534', { preview: true }).svg);
});

test('bridal editor preserves contact and wording and synchronizes event changes', () => {
  const design = defaultDesign({ ...event, template: { designKey: keys[0] },
    familyDescriptionEn: 'Celebrate {{eventName}} with us.', invitationContactName: 'Host', invitationContactPhone: '+255712345678' });
  assert.equal(design.elements.find((element) => element.id === 'invitation').text, 'Celebrate Amina Mushi with us.');
  assert.match(design.elements.find((element) => element.id === 'rsvp').text, /Host \+255712345678/);
  design.elements.find((element) => element.binding === 'venue').text = 'New venue';
  design.elements.find((element) => element.id === 'flower-top').color = '#375534';
  assert.equal(validateAndUpdates(design).updates.venue, 'New venue');
  assert.match(CardDesign.svg(design), /#375534/);
  assert.match(defaultDesign({ ...event, cardLanguage: 'sw', template: { designKey: keys[1] } }).elements.find((element) => element.id === 'invitation').text, /Karibu/);
});

test('bridal cards export default and edited designs with protected guest QR', async () => {
  for (const key of keys) {
    const template = { designKey: key };
    const design = defaultDesign({ ...event, template });
    design.elements.find((element) => element.id === 'heading').text = 'Our celebration';
    const images = [];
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
        const crop = await image.clone().extract({ left: 660, top: 2400, width: 420, height: 420 }).greyscale().toBuffer();
        assert.ok((await sharp(crop).stats()).channels[0].stdev > 50);
        images.push(await image.clone().extract({ left: 250, top: 450, width: 1660, height: 330 }).raw().toBuffer());
      } finally {
        await deleteCardFile(url);
      }
    }
    assert.notDeepEqual(images[0], images[1], 'Edited heading must change the exported card');
  }
});
