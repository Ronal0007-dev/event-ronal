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

const keys = ['birthday-05-burgundy-envelope', 'birthday-06-sage-ribbon', 'birthday-07-velvet-bloom'];
const oldKeys = ['birthday-01-confetti-social', 'birthday-02-balloon-bouquet', 'birthday-03-garden-soiree', 'birthday-04-gilded-arch'];
const event = {
  id: 'birthday-test', category: 'birthday', eventName: "Amina's Birthday",
  eventDate: new Date('2027-07-18T13:00:00Z'), venue: 'The Grand Hall',
  venueAddress: 'Dodoma', cardLanguage: 'en', accentColor: '#e4572e',
  rsvpDetails: 'RSVP by 1 July',
};

test('birthday gallery replaces old choices with three editable designs', () => {
  assert.deepEqual(DESIGNS.filter((design) => design.category === 'birthday').map((design) => design.key), keys);
  const previews = new Set();
  for (const key of keys) {
    const design = defaultDesign({ ...event, template: { designKey: key } });
    assert.equal(CardDesign.validate(design), true);
    assert.equal(validateAndUpdates(design).error, undefined);
    assert.ok(design.elements.some((element) => element.type === 'asset'));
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
  assert.notEqual(renderDesign(keys[0], '#e4572e').svg, renderDesign(keys[0], '#375534').svg);
});

test('birthday studio edits synchronize event fields and retain wording and decorative changes', () => {
  const design = defaultDesign({
    ...event, template: { designKey: keys[0] },
    familyDescriptionEn: 'Celebrate {{eventName}} with us.',
    invitationContactName: 'Host', invitationContactPhone: '+255712345678',
  });
  assert.equal(design.elements.find((element) => element.id === 'invitation').text, "Celebrate Amina's Birthday with us.");
  assert.match(design.elements.find((element) => element.id === 'rsvp').text, /Host \+255712345678/);
  design.elements.find((element) => element.binding === 'venue').text = 'New venue';
  design.elements.find((element) => element.id === 'bow').color = '#375534';
  assert.equal(validateAndUpdates(design).updates.venue, 'New venue');
  assert.match(CardDesign.svg(design), /#375534/);
  const sw = defaultDesign({ ...event, cardLanguage: 'sw', template: { designKey: keys[1] } });
  assert.match(sw.elements.find((element) => element.id === 'invitation').text, /Karibu/);
});

test('template seeding remaps old birthday events without changing saved canvas edits', async () => {
  const originals = {
    transaction: sequelize.transaction, findOne: CardTemplate.findOne,
    findAll: CardTemplate.findAll, create: CardTemplate.create, update: Event.update,
  };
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
  const events = oldKeys.map((key) => ({ templateId: row({ designKey: key, category: 'birthday' }).id, canvasDesign: savedCanvas }));
  try {
    sequelize.transaction = async (callback) => callback({});
    CardTemplate.findOne = async ({ where }) => rows.find((item) => Object.entries(where).every(([key, value]) => item[key] === value)) || null;
    CardTemplate.findAll = async () => [...rows];
    CardTemplate.create = async (values) => row(values);
    Event.update = async (values, { where }) => {
      events.filter((item) => item.templateId === where.templateId).forEach((item) => Object.assign(item, values));
    };
    await seedTemplates({ silent: true });
    assert.deepEqual(events.map((item) => rows.find((template) => template.id === item.templateId).designKey), [keys[0], keys[1], keys[2], keys[0]]);
    assert.ok(events.every((item) => item.canvasDesign === savedCanvas));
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

test('birthday originals and edited cards export with guest QR at high resolution', async () => {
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
        assert.equal(isCurrentCard(url, 'birthday'), true);
        const crop = await image.clone().extract({ left: 660, top: 2400, width: 420, height: 420 }).greyscale().toBuffer();
        assert.ok((await sharp(crop).stats()).channels[0].stdev > 50);
      } finally {
        await deleteCardFile(url);
      }
    }
  }
  const old = '/generated-cards/1-token-v26-12345678-1234-1234-1234-123456789abc.jpg';
  assert.equal(isCurrentCard(old, 'birthday'), false);
  assert.equal(isCurrentCard(old, 'wedding'), false);
});
