'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const { backgroundUpload, storeImages, ImageUploadError, UPLOAD_DIR } = require('../middleware/upload');

test('image uploads verify type and signature, enforce size and store sanitized images', async (t) => {
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  const app = express();
  const fields = ['customBackground', 'personalLogo', 'ticketLogo', 'eventCover'].map((name) => ({ name, maxCount: 1 }));
  app.post('/upload', backgroundUpload.fields(fields), storeImages, (req, res) => {
    res.json(Object.values(req.files).flat().map(({ filename }) => filename));
  });
  app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError || err instanceof ImageUploadError) return res.status(422).json({ message: err.message });
    return next(err);
  });
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const saved = [];
  const writes = [];
  const open = fs.open;
  t.mock.method(fs, 'open', async (...args) => {
    if (args[1] === 'wx' && path.dirname(args[0]) === UPLOAD_DIR) writes.push(args[0]);
    return open(...args);
  });
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await Promise.all(saved.map((filename) => fs.unlink(path.join(UPLOAD_DIR, filename))));
  });
  const image = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#375534' } }).png().withMetadata().toBuffer();
  const jpeg = await sharp(image).jpeg().toBuffer();
  const webp = await sharp(image).webp().toBuffer();
  const post = async (entries) => {
    const form = new FormData();
    for (const [field, data, mime, filename] of entries) form.append(field, new Blob([data], { type: mime }), filename);
    return fetch(`http://127.0.0.1:${server.address().port}/upload`, { method: 'POST', body: form });
  };
  const boundaryImage = Buffer.concat([image, Buffer.alloc(1024 * 1024 - image.length)]);
  const valid = await post([
    ['customBackground', boundaryImage, 'image/png', 'untrusted.php.png'],
    ['personalLogo', image, 'image/png', 'same-name.png'],
    ['ticketLogo', jpeg, 'image/jpeg', 'logo.jpg'],
    ['eventCover', webp, 'image/webp', 'cover.webp'],
  ]);
  assert.equal(valid.status, 200);
  saved.push(...await valid.json());
  assert.equal(saved.length, 4);
  assert.equal(writes.length, 4);
  assert.notEqual(saved[0], saved[1]);
  assert.match(saved[0], /^bg-[a-f0-9]{32}\.png$/);
  const stored = await fs.readFile(path.join(UPLOAD_DIR, saved[0]));
  assert.ok(stored.length < boundaryImage.length);
  assert.equal((await sharp(stored).metadata()).exif, undefined);

  const badCases = [
    [['eventCover', Buffer.alloc(1024 * 1024 + 1), 'image/png', 'large.png']],
    [['eventCover', image, 'text/plain', 'image.png']],
    [['eventCover', Buffer.from('<script>alert(1)</script>'), 'image/png', 'fake.png']],
    [['eventCover', image, 'image/jpeg', 'wrong.jpg']],
    [['eventCover', image.subarray(0, 20), 'image/png', 'truncated.png']],
    [['ticketLogo', image, 'image/png', 'valid.png'], ['eventCover', Buffer.from('not an image'), 'image/png', 'fake.png']],
  ];
  for (const entry of badCases) {
    const response = await post(entry);
    assert.equal(response.status, 422, entry[0][3]);
  }
  assert.equal(writes.length, 4, 'rejected multipart requests must not write images');
});

test('uploads are served as images only with execution disabled', async (t) => {
  const { app } = require('../app');
  const name = `test-${crypto.randomBytes(12).toString('hex')}`;
  const imagePath = path.join(UPLOAD_DIR, `${name}.png`);
  const textPath = path.join(UPLOAD_DIR, `${name}.txt`);
  await sharp({ create: { width: 1, height: 1, channels: 3, background: '#375534' } }).png().toFile(imagePath);
  await fs.writeFile(textPath, 'not an image', { flag: 'wx' });
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await fs.unlink(imagePath);
    await fs.unlink(textPath);
  });
  const base = `http://127.0.0.1:${server.address().port}/uploads/${name}`;
  const image = await fetch(`${base}.png`);
  assert.equal(image.status, 200);
  assert.match(image.headers.get('content-type'), /^image\/png/);
  assert.equal(image.headers.get('x-content-type-options'), 'nosniff');
  assert.match(image.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await fetch(`${base}.txt`)).status, 404);
  assert.equal((await fetch(`${base}.php`)).status, 404);
});
