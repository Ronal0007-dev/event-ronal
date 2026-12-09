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
const { sequelize, CardTemplate, Event } = require('../models');
const { seedTemplates } = require('../scripts/seedTemplates');

const keys = ['retirement-farewell-05-editorial', 'retirement-farewell-06-burgundy-floral', 'retirement-farewell-07-sage-botanical'];
const oldKeys = ['retirement-farewell-01-new-chapter', 'retirement-farewell-02-calm-horizon', 'retirement-farewell-03-garden-gathering', 'retirement-farewell-04-timeless-tribute'];
const event = {
  id: 'retirement-test', category: 'retirement-farewell', eventName: 'Amina Mushi',
  eventDate: new Date('2027-07-18T13:00:00Z'), venue: 'The Grand Hall',
  venueAddress: 'Dodoma', cardLanguage: 'en', accentColor: '#d9801f',
  hostFamily: 'The Mushi family', rsvpDetails: 'RSVP by 1 July',
};

test('retirement gallery replaces old choices with editable designs', () => {
  assert.deepEqual(DESIGNS.filter((design) => design.category === 'retirement-farewell').map((design) => design.key), keys);
  const previews = new Set();
  for (const key of keys) {
    const design = defaultDesign({ ...event, template: { designKey: key } });
    assert.equal(CardDesign.validate(design), true);
    assert.equal(validateAndUpdates(design).error, undefined);
    for (const binding of ['eventName', 'eventDate', 'venue', 'venueAddress']) {
      assert.ok(design.elements.some((element) => element.binding === binding));
    }
    assert.ok(design.elements.filter((element) => element.type === 'text').every((element) => element.y + element.height <= 1140));
    const preview = renderDesign(key, event.accentColor, { preview: true }).svg;
    assert.match(preview, /RSVP by 1 July/);
    assert.doesNotMatch(renderDesign(key, event.accentColor).svg, /RSVP by 1 July/);
    previews.add(preview);
  }
  assert.equal(previews.size, keys.length);
  assert.notEqual(renderDesign(keys[1], '#d9801f').svg, renderDesign(keys[1], '#375534').svg);
});

test('retirement editor retains wording and contact and synchronizes event changes', () => {
  const design = defaultDesign({ ...event, template: { designKey: keys[1] },
    familyDescriptionEn: 'Celebrate {{eventName}} with us.', receptionDetails: 'Reception follows',
    invitationContactName: 'Host', invitationContactPhone: '+255712345678' });
  assert.equal(design.elements.find((element) => element.id === 'invitation').text, 'Celebrate Amina Mushi with us.');
  assert.equal(design.elements.find((element) => element.id === 'host').text, event.hostFamily);
  assert.equal(design.elements.find((element) => element.id === 'reception').text, 'Reception follows');
  assert.match(design.elements.find((element) => element.id === 'rsvp').text, /Host \+255712345678/);
  design.elements.find((element) => element.binding === 'venue').text = 'New venue';
  design.elements.find((element) => element.id === 'flower-top').color = '#375534';
  assert.equal(validateAndUpdates(design).updates.venue, 'New venue');
  assert.match(CardDesign.svg(design), /#375534/);
  assert.equal(defaultDesign({ ...event, cardLanguage: 'sw', template: { designKey: keys[0] } }).elements.find((element) => element.id === 'heading').text, 'Kustaafu');
});

test('seeding remaps old shared-category templates and preserves canvas and backgrounds', async () => {
  const originals = { transaction: sequelize.transaction, findOne: CardTemplate.findOne,
    findAll: CardTemplate.findAll, create: CardTemplate.create, update: Event.update };
  const rows = [];
  let nextId = 1;
  const row = (values) => {
    const item = { id: nextId++, ...values };
    item.update = async (data) => Object.assign(item, data);
    item.destroy = async () => { rows.splice(rows.indexOf(item), 1); };
    rows.push(item);
    return item;
  };
  const savedCanvas = { orientation: 'portrait', elements: [{ id: 'custom-text' }] };
  const events = oldKeys.map((key) => ({ templateId: row({ designKey: key, category: 'retirement-farewell' }).id,
    canvasDesign: savedCanvas, customBackgroundUrl: '/uploads/example.jpg' }));
  try {
    sequelize.transaction = async (callback) => callback({});
    CardTemplate.findOne = async ({ where }) => rows.find((item) => Object.entries(where).every(([key, value]) => item[key] === value)) || null;
    CardTemplate.findAll = async () => [...rows];
    CardTemplate.create = async (values) => row(values);
    Event.update = async (values, { where }) => {
      events.filter((item) => item.templateId === where.templateId).forEach((item) => Object.assign(item, values));
    };
    await seedTemplates({ silent: true });
    assert.deepEqual(events.map((item) => rows.find((template) => template.id === item.templateId).designKey), [keys[0], keys[2], keys[2], keys[1]]);
    assert.ok(events.every((item) => item.canvasDesign === savedCanvas && item.customBackgroundUrl === '/uploads/example.jpg'));
    assert.ok(oldKeys.every((key) => !rows.some((item) => item.designKey === key)));
    assert.deepEqual(await seedTemplates({ silent: true }), { created: 0, updated: 0 });
  } finally {
    sequelize.transaction = originals.transaction;
    CardTemplate.findOne = originals.findOne;
    CardTemplate.findAll = originals.findAll;
    CardTemplate.create = originals.create;
    Event.update = originals.update;
  }
});

test('retirement originals and edited cards export at high resolution', async () => {
  for (const key of keys) {
    const template = { designKey: key };
    const design = defaultDesign({ ...event, template });
    design.elements.find((element) => element.id === 'heading').text = 'A new chapter';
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
        assert.equal(isCurrentCard(url, 'retirement-farewell'), true);
        const crop = await image.clone().extract({ left: 660, top: 2400, width: 420, height: 420 }).greyscale().toBuffer();
        assert.ok((await sharp(crop).stats()).channels[0].stdev > 50);
        images.push(await image.clone().extract({ left: 250, top: 400, width: 1660, height: 240 }).raw().toBuffer());
      } finally {
        await deleteCardFile(url);
      }
    }
    assert.notDeepEqual(images[0], images[1]);
  }
  const old = '/generated-cards/1-token-v26-12345678-1234-1234-1234-123456789abc.jpg';
  assert.equal(isCurrentCard(old, 'retirement-farewell'), false);
  assert.equal(isCurrentCard(old, 'wedding'), false);
});
