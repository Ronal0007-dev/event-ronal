'use strict';
const path = require('path');
const crypto = require('crypto');
const fs = require('fs/promises');
const multer = require('multer');
const sharp = require('sharp');

const UPLOAD_DIR = path.join(__dirname, '..', 'public', 'uploads');
const IMAGE_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

const backgroundUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 1024 * 1024, files: 4 },
  fileFilter: (req, file, cb) => {
    if (IMAGE_TYPES[file.mimetype]) return cb(null, true);
    return cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', file.fieldname), false);
  },
});

class ImageUploadError extends Error {}

function imageSignature(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

async function storeImages(req, res, next) {
  const files = Object.values(req.files || {}).flat();
  const prepared = [];
  const written = [];
  try {
    for (const file of files) {
      if (imageSignature(file.buffer) !== file.mimetype) {
        throw new ImageUploadError('Images must be valid JPG, PNG or WebP files matching their file type.');
      }
      let buffer;
      try {
        const image = sharp(file.buffer, { limitInputPixels: 40000000, failOn: 'error' }).rotate();
        const metadata = await image.metadata();
        if (`image/${metadata.format}` !== file.mimetype) throw new Error('Image format mismatch.');
        buffer = await image.toFormat(metadata.format).toBuffer();
      } catch (error) {
        throw new ImageUploadError('Images must be valid JPG, PNG or WebP files under 40 megapixels.');
      }
      const filename = `bg-${crypto.randomBytes(16).toString('hex')}${IMAGE_TYPES[file.mimetype]}`;
      prepared.push({ file, buffer, filename, path: path.join(UPLOAD_DIR, filename) });
    }
    for (const item of prepared) {
      const handle = await fs.open(item.path, 'wx');
      written.push(item.path);
      try {
        await handle.writeFile(item.buffer);
      } finally {
        await handle.close();
      }
      Object.assign(item.file, { filename: item.filename, path: item.path, size: item.buffer.length });
      delete item.file.buffer;
    }
    return next();
  } catch (error) {
    try {
      await Promise.all(written.map((file) => fs.unlink(file)));
    } catch (cleanupError) {
      return next(cleanupError);
    }
    return next(error);
  }
}

// Bulk guest lists (CSV / XLSX) are parsed in memory and never written to disk
const guestListUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ok = /\.(csv|xlsx)$/i.test(file.originalname);
    return ok ? cb(null, true) : cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', 'file'), false);
  },
});

module.exports = { backgroundUpload, storeImages, ImageUploadError, guestListUpload, UPLOAD_DIR };
