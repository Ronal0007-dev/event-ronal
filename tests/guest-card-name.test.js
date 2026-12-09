'use strict';

process.env.CARD_STORAGE_PROVIDER = 'local';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const sharp = require('sharp');
const CardDesign = require('../public/js/card-design');
const { defaultDesign } = require('../services/canvasDesignService');
const { generateCard, deleteCardFile } = require('../services/cardGeneratorService');

const event = {
  id: 'guest-name-test', eventName: 'Our Celebration',
  eventDate: new Date('2027-07-18T13:00:00Z'), venue: 'The Grand Hall',
  venueAddress: 'Dodoma', cardLanguage: 'en', accentColor: '#375534',
};

test('decorated guest name fits, is bold, escapes text, and retains long names', () => {
  const normal = CardDesign.guestNameLayout('Amina Mushi', 600, 40);
  assert.ok(normal.size >= 24);
  const longName = `Prof. ${'W'.repeat(120)}`;
  const layout = CardDesign.guestNameLayout(longName, 494, 34);
  assert.equal(layout.lines.join('').replace(/\s/g, ''), longName.replace(/\s/g, ''));
  assert.ok(layout.lines.length <= 3);
  assert.ok(layout.lines.length * layout.size * 1.15 <= 34);
  const plate = CardDesign.guestNameplate('Mr A & B', { x: 10, y: 20, width: 700, height: 44 });
  assert.match(plate, /font-weight="700"/);
  assert.match(plate, /Mr A &amp; B/);
  assert.match(plate, /<rect/);
});

test('canvas guest name and admission remain outside the QR area', () => {
  for (const orientation of ['portrait', 'landscape']) {
    const design = { ...defaultDesign({ ...event, category: 'birthday' }), orientation };
    const dimensions = CardDesign.size(design);
    const svg = CardDesign.svg(design, { guestName: 'Ms Amina & Baraka', cardType: 'Double' });
    assert.match(svg, /Ms Amina &amp; Baraka/);
    assert.match(svg, /font-weight="700"/);
    assert.match(svg, /ADMITS 2 GUESTS/);
    assert.match(svg, new RegExp(`y="${dimensions.height - 360}" width="780" height="58"`));
    const qr = CardDesign.guestQrLayout(dimensions.width, dimensions.height);
    assert.ok(qr.panelY - (dimensions.height - 360 + 58) >= 30);
    assert.match(svg, new RegExp(`y="${qr.panelY}" width="780" height="${qr.panelHeight}"`));
    assert.match(svg, new RegExp(`y="${qr.y}" width="${qr.size}" height="${qr.size}"`));
  }
});

test('guest names visibly change the name area across template renderers', async () => {
  const cases = [
    { category: 'wedding', key: 'wedding-01-floral-ivory', top: 730, height: 100 },
    { category: 'wedding', key: 'wedding-02-burgundy-editorial', top: 710, height: 100 },
    { category: 'wedding', key: 'wedding-03-sage-gold', top: 670, height: 100 },
    { category: 'engagement', key: 'engagement-01-promise-rings', top: 620, height: 85 },
    { category: 'graduation', key: 'graduation-01-ivory-and-olive', top: 1075, height: 60 },
    { category: 'confirmation', key: 'confirmation-01-morning-grace', top: 390, height: 260 },
    { category: 'baby-shower', key: 'baby-shower-05-sage-nursery', top: 1135, height: 65 },
    { category: 'birthday', key: 'birthday-05-burgundy-envelope', top: 715, height: 65, canvas: 'landscape' },
  ];
  for (const item of cases) {
    const currentEvent = { ...event, category: item.category, graduateName: 'Amara', graduationYear: 2027 };
    if (item.canvas) currentEvent.canvasDesign = { ...defaultDesign(currentEvent), orientation: item.canvas };
    const buffers = [];
    for (const guestName of ['Amina Mushi', 'Baraka Sanga']) {
      const url = await generateCard({
        guest: { guestName, honorific: 'Ms', cardType: 'Single', qrToken: 'guest-name-test-token' },
        event: currentEvent, template: { designKey: item.key },
      });
      try {
        const image = sharp(path.join(__dirname, '..', 'public', url));
        const { width } = await image.metadata();
        buffers.push(await image.extract({ left: 0, top: item.top * 2, width, height: item.height * 2 }).raw().toBuffer());
      } finally {
        await deleteCardFile(url);
      }
    }
    assert.notDeepEqual(buffers[0], buffers[1], `${item.key} should render the guest name in its reserved area`);
  }
});
