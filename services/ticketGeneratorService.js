'use strict';
const path = require('path');
const fs = require('fs/promises');
const sharp = require('sharp');
const QRCode = require('qrcode');
const { Op } = require('sequelize');
const objectStorage = require('./objectStorageService');
const { verificationUrl, deleteCardFile } = require('./cardGeneratorService');
const { Booking, Event } = require('../models');
const { WIDTH, HEIGHT, QR_SIZE, QR_POSITION, LOGO_BOX, TICKET_DESIGNS, ticketSvg } = require('./ticketDesignService');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const OUTPUT_DIR = path.join(PUBLIC_DIR, 'generated-tickets');const runningTicketJobs = new Set();
const runningBookingTickets = new Map();
const activeEventTicketCounts = new Map();

const LOGO_PATH = path.join(PUBLIC_DIR, 'img', 'showcase', 'digify-logo.svg');
const logoCache = new Map();

async function digifyLogo(scale) {
  if (!logoCache.has(scale)) {
    const height = (LOGO_BOX.h - 18) * scale;
    const buffer = await sharp(LOGO_PATH, { density: 24 * scale }).resize({ height, width: (LOGO_BOX.w - 40) * scale, fit: 'inside' }).png().toBuffer();
    const { width, height: h } = await sharp(buffer).metadata();
    logoCache.set(scale, { buffer, width, height: h });
  }
  return logoCache.get(scale);
}

const WATERMARK_SIZE = 400;
const WATERMARK_OPACITY = 0.2;

async function eventLogoLayers(event, scale) {
  const url = event?.bookingDetails?.ticketLogo;
  if (typeof url !== 'string' || !url.startsWith('/uploads/')) return [];
  let source;
  try {
    source = await fs.readFile(path.join(PUBLIC_DIR, 'uploads', path.basename(url)));
  } catch (_) {
    return [];
  }
  const size = WATERMARK_SIZE * scale;
  const watermark = await sharp(source)
    .rotate()
    .resize(size - 80 * scale, size - 80 * scale, { fit: 'inside', background: { r: 255, g: 255, b: 255, alpha: 0 } })
    .ensureAlpha()
    .extend({ top: 40 * scale, bottom: 40 * scale, left: 40 * scale, right: 40 * scale, background: { r: 255, g: 255, b: 255, alpha: 0 } })
    .blur(9 * scale)
    .linear([1, 1, 1, WATERMARK_OPACITY], [0, 0, 0, 0])
    .png()
    .toBuffer();
  const { width, height } = await sharp(watermark).metadata();
  return {
    watermark: { input: watermark, left: Math.round((WIDTH / 2) * scale - width / 2), top: Math.round((HEIGHT / 2) * scale - height / 2) },
  };
}

async function renderTicket({ booking, guest, event, tier }, { format = 'jpeg', scale = 1 } = {}) {
  const isSample = booking.source === 'SAMPLE';
  if (!isSample && !/^(?:[0-9a-f]{48}|[0-9a-f-]{36})$/i.test(guest.qrToken || '')) {
    throw new Error('Cannot generate a ticket without a valid attendee QR token.');
  }
  const qrBuffer = await QRCode.toBuffer(isSample ? 'SAMPLE TICKET - NOT VALID FOR ENTRY' : verificationUrl(guest.qrToken), {
    type: 'png',
    width: QR_SIZE * scale,
    margin: 1,
    errorCorrectionLevel: 'H',
    color: { dark: '#0F2A1D', light: '#FFFFFF' },
  });
  const svg = sharp(Buffer.from(ticketSvg({ booking, guest, event, tier })), { density: 72 * scale });
  const logo = await digifyLogo(scale);
  const eventLogo = await eventLogoLayers(event, scale);
  const composed = svg.composite([
    ...(eventLogo.watermark ? [eventLogo.watermark] : []),
    { input: qrBuffer, left: QR_POSITION.left * scale, top: QR_POSITION.top * scale },
    { input: logo.buffer, left: Math.round((LOGO_BOX.x + LOGO_BOX.w / 2) * scale - logo.width / 2), top: Math.round((LOGO_BOX.y + LOGO_BOX.h / 2) * scale - logo.height / 2) },
  ]);
  return format === 'png' ? composed.png().toBuffer() : composed.jpeg({ quality: 91, mozjpeg: true }).toBuffer();
}
function ticketFileName(booking, event) {
  const revision = new Date(event.updatedAt || event.createdAt || 0).getTime();
  const version = event.category === 'movie' ? 8 : 6;
  return `ticket-${event.id}-${booking.id}-${revision}-v${version}.jpg`;
}

function isCurrentTicket(url, booking, event) {
  return typeof url === 'string' && url.includes(ticketFileName(booking, event));
}

async function generateTicket({ booking, guest, event, tier }) {
  const fileName = ticketFileName(booking, event);
  const buffer = await renderTicket({ booking, guest, event, tier });
  if (objectStorage.isEnabled()) return objectStorage.uploadCard(`tickets/${fileName}`, buffer);
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  await fs.writeFile(path.join(OUTPUT_DIR, fileName), buffer);
  return `/generated-tickets/${fileName}`;
}

async function deleteTicketFile(url) {
  if (!url) return;
  if (objectStorage.parseReference(url)) {
    await objectStorage.deleteCardObject(url);
    return;
  }
  const prefix = '/generated-tickets/';
  if (!url.startsWith(prefix) || path.basename(url) !== url.slice(prefix.length)) {
    throw new Error('Refusing to delete an unexpected ticket file path.');
  }
  try {
    await fs.unlink(path.join(OUTPUT_DIR, path.basename(url)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function buildBookingTicket(bookingId) {
  const booking = await Booking.findByPk(bookingId, {
    include: [{ association: 'event' }, { association: 'guest' }, { association: 'ticketTier' }],
  });
  if (!booking || booking.status !== 'CONFIRMED' || !booking.guest) return false;
  if (!booking.event || !booking.ticketTier) {
    throw new Error(`Confirmed booking ${booking.reference} is missing its event or ticket tier.`);
  }
  if (isCurrentTicket(booking.guest.generatedCardUrl, booking, booking.event)) return true;
  const oldUrl = booking.guest.generatedCardUrl;
  const url = await generateTicket({
    booking,
    guest: booking.guest,
    event: booking.event,
    tier: { name: booking.tierName },
  });
  await booking.guest.update({ generatedCardUrl: url });
  if (oldUrl && oldUrl !== url) {
    const storedObject = objectStorage.parseReference(oldUrl);
    if (oldUrl.startsWith('/generated-tickets/') || storedObject?.key.startsWith('tickets/')) {
      await deleteTicketFile(oldUrl);
    } else {
      await deleteCardFile(oldUrl);
    }
  }
  return true;
}

async function generateBookingTicket(bookingId, eventId) {
  const key = String(bookingId);
  if (runningBookingTickets.has(key)) return runningBookingTickets.get(key);
  const eventKey = String(eventId);
  activeEventTicketCounts.set(eventKey, (activeEventTicketCounts.get(eventKey) || 0) + 1);
  const work = buildBookingTicket(bookingId);
  runningBookingTickets.set(key, work);
  try {
    return await work;
  } finally {
    runningBookingTickets.delete(key);
    const activeCount = (activeEventTicketCounts.get(eventKey) || 1) - 1;
    if (activeCount) activeEventTicketCounts.set(eventKey, activeCount);
    else activeEventTicketCounts.delete(eventKey);
  }
}

async function mapLimit(items, limit, worker) {
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex++;
      await worker(items[currentIndex]);
    }
  });
  await Promise.all(workers);
}

function startEventTicketJob(eventId) {
  if (runningTicketJobs.has(eventId)) return false;
  runningTicketJobs.add(eventId);
  (async () => {
    try {
      const event = await Event.findByPk(eventId);
      if (!event || !event.publicBookingToken) return;
      let lastBookingId = 0;
      while (true) {
        const where = { eventId, status: 'CONFIRMED' };
        if (lastBookingId) where.id = { [Op.gt]: lastBookingId };
        const bookings = await Booking.findAll({
          where,
          attributes: ['id'],
          order: [['id', 'ASC']],
          limit: 200,
        });
        if (!bookings.length) break;
        lastBookingId = bookings[bookings.length - 1].id;
        await mapLimit(bookings, 4, async (booking) => {
          try {
            await generateBookingTicket(booking.id, eventId);
          } catch (error) {
            console.error(`[tickets] booking ${booking.id} ticket generation failed:`, error.message);
          }
        });
      }
    } catch (error) {
      console.error(`[tickets] event ${eventId} ticket job failed:`, error.message);
    } finally {
      runningTicketJobs.delete(eventId);
    }
  })();
  return true;
}

function isTicketJobRunning(eventId) {
  return runningTicketJobs.has(eventId) || (activeEventTicketCounts.get(String(eventId)) || 0) > 0;
}

module.exports = {
  TICKET_DESIGNS,
  renderTicket,
  generateTicket,
  generateBookingTicket,
  startEventTicketJob,
  isTicketJobRunning,
  deleteTicketFile,
  ticketFileName,
  isCurrentTicket,
  ticketSvg,
};


