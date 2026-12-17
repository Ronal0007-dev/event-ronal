'use strict';

process.env.CARD_STORAGE_PROVIDER = 'local';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const { sequelize, CardTemplate, Event } = require('../models');
const { WEDDING_IMAGE_TEMPLATES } = require('../services/weddingImageTemplates');
const { seedTemplates } = require('../scripts/seedTemplates');
const { generateCard, deleteCardFile } = require('../services/cardGeneratorService');
const eventController = require('../controllers/eventController');

const ROOT = path.join(__dirname, '..');
const artworkHashes = {
  'wedding-04-rustic-rings.jpg': '7aaaa280ee5874b4538bddd025c1f9e718e5d1f01a0c7474db237482b161a8e4',
  'wedding-05-white-floral-column.jpg': '9ae1afc100472f628c2cc2f666c9c305bda1952c73b71838d9970c206e9061e7',
  'wedding-06-blush-arch.jpg': '957d28c238250df7f7fcb2af93174a39713657b004697ba68ae0782b923154d7',
};

test('wedding source artwork is copied byte-for-byte and previews serve the original files', async () => {
  assert.equal(WEDDING_IMAGE_TEMPLATES.length, 3);
  for (const template of WEDDING_IMAGE_TEMPLATES) {
    const file = path.join(ROOT, 'public', 'templates', template.imageFile);
    const bytes = await fs.readFile(file);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), artworkHashes[template.imageFile]);
    let responseFile;
    const headers = {};
    const response = {
      set(values) { Object.assign(headers, values); return this; },
      sendFile(value) { responseFile = value; return this; },
    };
    eventController.previewDesign({ params: { key: template.key }, query: {} }, response);
    assert.equal(responseFile, file);
    assert.equal(headers['Cache-Control'], 'public, max-age=300');
  }
});

test('image-based wedding templates cannot be opened or saved in the canvas editor', async () => {
  for (const template of WEDDING_IMAGE_TEMPLATES) {
    for (const action of [eventController.getCanvasDesign, eventController.saveCanvasDesign]) {
      let status;
      let body;
      const response = {
        status(value) { status = value; return this; },
        json(value) { body = value; return this; },
      };
      await action({ event: { template: { designKey: template.key } } }, response);
      assert.equal(status, 409);
      assert.match(body.message, /keeps its original artwork/);
    }
  }
});

test('template seeding registers all three as selectable wedding designs', async () => {
  const originals = {
    transaction: sequelize.transaction,
    findOne: CardTemplate.findOne,
    findAll: CardTemplate.findAll,
    create: CardTemplate.create,
    eventUpdate: Event.update,
  };
  const rows = [];
  let nextId = 1;
  const makeRow = (values) => {
    const row = { id: nextId++, ...values };
    row.update = async (updates) => Object.assign(row, updates);
    row.destroy = async () => rows.splice(rows.indexOf(row), 1);
    rows.push(row);
    return row;
  };
  try {
    sequelize.transaction = async (callback) => callback({});
    CardTemplate.findOne = async ({ where }) =>
      rows.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) || null;
    CardTemplate.findAll = async () => [...rows];
    CardTemplate.create = async (values) => makeRow(values);
    Event.update = async () => {};
    await seedTemplates({ silent: true });
    for (const template of WEDDING_IMAGE_TEMPLATES) {
      const row = rows.find((item) => item.designKey === template.key);
      assert.equal(row.category, 'wedding');
      assert.equal(row.name, template.name);
      assert.equal(row.backgroundImageUrl, `/templates/${template.imageFile}`);
    }
    assert.deepEqual(await seedTemplates({ silent: true }), { created: 0, updated: 0 });
  } finally {
    sequelize.transaction = originals.transaction;
    CardTemplate.findOne = originals.findOne;
    CardTemplate.findAll = originals.findAll;
    CardTemplate.create = originals.create;
    Event.update = originals.eventUpdate;
  }
});

test('each wedding image template generates a high-resolution personalized QR card', async () => {
  for (const template of WEDDING_IMAGE_TEMPLATES) {
    const url = await generateCard({
      guest: {
        guestName: 'A Guest',
        honorific: 'Ms',
        cardType: 'Single',
        qrToken: `image-template-${template.key}`,
      },
      event: {
        id: 'wedding-image-test',
        category: 'wedding',
        eventName: 'A Wedding Celebration',
        brideName: 'Amina',
        groomName: 'Juma',
        hostFamily: 'The Mushi and Juma Families',
        eventDate: new Date('2027-07-18T10:00:00Z'),
        venue: 'The Grand Hall',
        venueAddress: 'Dodoma',
        rsvpDetails: 'RSVP by 1 July',
        cardLanguage: 'en',
        accentColor: '#7b273d',
      },
      template: { designKey: template.key, backgroundImageUrl: `/templates/${template.imageFile}` },
      contact: {},
    });
    try {
      const cardPath = path.join(ROOT, 'public', url);
      const image = sharp(cardPath);
      const metadata = await image.metadata();
      assert.equal(metadata.width, 2160);
      assert.equal(metadata.height, 3000);
      const qrCrop = await image.extract({ left: 620, top: 2300, width: 540, height: 540 }).greyscale().toBuffer();
      assert.ok((await sharp(qrCrop).stats()).channels[0].stdev > 50);
    } finally {
      await deleteCardFile(url);
    }
  }
});
