'use strict';
const crypto = require('crypto');
const { once } = require('node:events');
const { Op } = require('sequelize');
const { parse: parseCsv } = require('csv-parse/sync');
const ExcelJS = require('exceljs');
const { sequelize, User, Guest, DeliveryLog, MessageJob, Booking } = require('../models');
const { normalizeTzPhone } = require('../utils/phone');
const { formatShortDateTime } = require('../utils/format');
const { generateCard, deleteCardFile, cardPageUrl, resolveCardUrl, cardVersion } = require('../services/cardGeneratorService');
const { ensureGuestCard, isCurrentCard } = require('../services/guestCardService');
const { enqueueMessage, eventHasPendingJobs } = require('../services/messageQueueService');
const objectStorage = require('../services/objectStorageService');
const { sanitizeText } = require('../utils/sanitizeInput');
const { BOOKING_CATEGORIES } = require('../utils/bookingEventDetails');
const { missingWhatsBoxConfig } = require('../services/whatsBoxService');

const MAX_BULK_ROWS = 2000;
const GUEST_PAGE_SIZE = 20;
const CARD_BATCH_SIZE = 200;
const CARD_TYPES = ['Single', 'Double'];
const HONORIFICS = ['Mr', 'Ms', 'Dr.', 'Prof.', 'Mr&Mrs'];

function missingWhatsBoxSettings(channels, templateEnv) {
  if (!channels.includes('WHATSAPP') || (process.env.WHATSAPP_PROVIDER || 'reawap').toLowerCase() !== 'whatsbox') return [];
  return missingWhatsBoxConfig(templateEnv);
}

/* in-memory guards so a long job is never started twice for the same event (single-process deployment) */
const runningCardJobs = new Set();
const cardJobErrors = new Map();
const cardFailureMessage = 'Some cards could not be generated. Select Generate cards to retry; check server logs if the problem persists.';
exports.isEventBusy = async (eventId) => runningCardJobs.has(eventId) || eventHasPendingJobs(eventId);

const newToken = () => crypto.randomUUID();

async function serializeGuest(g) {
  return {
    id: g.id,
    guestName: g.guestName,
    honorific: g.honorific,
    phoneNumber: g.phoneNumber,
    cardType: g.cardType,
    cardUrl: await resolveCardUrl(g.generatedCardUrl),
    publicLink: cardPageUrl(g.qrToken),
    smsStatus: g.smsStatus,
    whatsappStatus: g.whatsappStatus,
    attendanceStatus: g.attendanceStatus,
    checkedInAt: g.checkedInAt,
  };
}

function normalizeCardType(value) {
  const v = String(value || 'Single').trim().toLowerCase();
  if (['double', 'dbl', '2', 'two', 'couple'].includes(v)) return 'Double';
  if (['single', 'sgl', '1', 'one', ''].includes(v)) return 'Single';
  return null;
}

async function mapLimit(items, limit, worker) {
  const queue = items.slice();
  const runners = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) await worker(queue.shift());
  });
  await Promise.all(runners);
}

/* ------------------------------ list / add / delete ------------------------------ */

exports.list = async (req, res) => {
  const query = req.query || {};
  const search = String(query.q || '').trim().slice(0, 120).replace(/[%_\\]/g, '').trim();
  const requestedPage = Number.parseInt(query.page, 10);
  const where = { eventId: req.event.id };
  if (search) {
    const searchConditions = [{ guestName: { [Op.like]: `${search}%` } }];
    const phonePrefix = search.replace(/\D/g, '');
    if (phonePrefix) searchConditions.push({ phoneNumber: { [Op.like]: `${phonePrefix}%` } });
    where[Op.or] = searchConditions;
  }

  const totalQuery = Guest.count({ where: { eventId: req.event.id } });
  const filteredQuery = search ? Guest.count({ where }) : totalQuery;
  const [total, filteredCount] = await Promise.all([totalQuery, filteredQuery]);
  const pages = Math.max(1, Math.ceil(filteredCount / GUEST_PAGE_SIZE));
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, pages) : 1;
  const guests = await Guest.findAll({
    where,
    order: [['guestName', 'ASC'], ['id', 'ASC']],
    limit: GUEST_PAGE_SIZE,
    offset: (page - 1) * GUEST_PAGE_SIZE,
  });
  if (!cardJobErrors.has(req.event.id) && guests.some((guest) => !isCurrentCard(guest.generatedCardUrl, req.event.category))) startCardJob(req.event, false);
  const [sending, serializedGuests] = await Promise.all([
    eventHasPendingJobs(req.event.id),
    Promise.all(guests.map(serializeGuest)),
  ]);
  const busy = { cards: runningCardJobs.has(req.event.id), sending, cardError: cardJobErrors.get(req.event.id) || null };
  res.json({ ok: true, guests: serializedGuests, busy, page, pages, total, filteredCount, pageSize: GUEST_PAGE_SIZE });
};

exports.add = async (req, res) => {
  if (BOOKING_CATEGORIES.has(req.event.category)) {
    return res.status(409).json({ ok: false, message: 'Ticket attendees must be issued through ticket payment or the complimentary ticket workflow.' });
  }
  const guestName = sanitizeText(req.body.guestName);
  const honorific = sanitizeText(req.body.honorific);
  const phoneNumber = normalizeTzPhone(sanitizeText(req.body.phoneNumber));
  const cardType = normalizeCardType(sanitizeText(req.body.cardType));

  if (guestName.length < 2 || guestName.length > 120) return res.status(422).json({ ok: false, message: 'Guest name must be 2–120 characters.' });
  if (honorific && !HONORIFICS.includes(honorific)) return res.status(422).json({ ok: false, message: 'Choose a valid guest title.' });
  if (!phoneNumber) return res.status(422).json({ ok: false, message: 'Enter a valid Tanzanian mobile number, e.g. 0712 345 678 or +255712345678.' });
  if (!cardType) return res.status(422).json({ ok: false, message: 'Card type must be Single or Double.' });

  const guest = await Guest.create({ eventId: req.event.id, guestName, honorific: honorific || null, phoneNumber, cardType, qrToken: newToken() });
  try {
    await ensureGuestCard(guest, req.event);
  } catch (err) {
    console.error('[cards] generation failed for new guest:', err.message);
    cardJobErrors.set(req.event.id, cardFailureMessage);
  }
  res.status(201).json({ ok: true, guest: await serializeGuest(guest) });
};

exports.remove = async (req, res) => {
  const guest = await Guest.findOne({ where: { id: Number(req.params.guestId), eventId: req.event.id } });
  if (!guest) return res.status(404).json({ ok: false, message: 'Guest not found.' });
  const confirmedTicket = await Booking.count({ where: { guestId: guest.id, status: 'CONFIRMED' } });
  if (confirmedTicket) return res.status(409).json({ ok: false, message: 'Confirmed ticket holders cannot be removed from the guest list.' });
  const activeJobs = await MessageJob.count({
    where: { guestId: guest.id, status: { [Op.in]: ['QUEUED', 'PROCESSING'] } },
  });
  if (activeJobs) return res.status(409).json({ ok: false, message: 'Wait for queued messages to finish before removing this guest.' });
  await deleteCardFile(guest.generatedCardUrl);
  await MessageJob.destroy({ where: { guestId: guest.id } });
  await guest.destroy();
  res.json({ ok: true });
};

/* ------------------------------ bulk upload ------------------------------ */

const HEADER_ALIASES = {
  name: 'guestName', guestname: 'guestName', fullname: 'guestName', jina: 'guestName',
  phone: 'phoneNumber', phonenumber: 'phoneNumber', mobile: 'phoneNumber', number: 'phoneNumber', simu: 'phoneNumber', tel: 'phoneNumber',
  title: 'honorific', honorific: 'honorific',
  cardtype: 'cardType', card: 'cardType', type: 'cardType',
};

function canonicalHeader(h) {
  return HEADER_ALIASES[String(h || '').toLowerCase().replace(/[^a-z]/g, '')] || null;
}

async function readRows(file) {
  if (/\.csv$/i.test(file.originalname)) {
    const text = file.buffer.toString('utf8').replace(/^﻿/, '');
    const delimiter = text.split('\n')[0].includes(';') && !text.split('\n')[0].includes(',') ? ';' : ',';
    const records = parseCsv(text, { columns: (hdr) => hdr.map(canonicalHeader), skip_empty_lines: true, trim: true, relax_column_count: true, delimiter });
    return records;
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file.buffer);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const headers = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, i) => (headers[i] = canonicalHeader(cell.text)));
  const rows = [];
  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const rec = {};
    row.eachCell({ includeEmpty: true }, (cell, i) => {
      if (headers[i]) rec[headers[i]] = cell.text != null ? String(cell.text).trim() : '';
    });
    if (Object.values(rec).some(Boolean)) rows.push(rec);
  });
  return rows;
}

exports.bulkUpload = async (req, res) => {
  if (BOOKING_CATEGORIES.has(req.event.category)) {
    return res.status(409).json({ ok: false, message: 'Ticket attendees must be issued through ticket payment or the complimentary ticket workflow.' });
  }
  if (!req.file) return res.status(422).json({ ok: false, message: 'Please choose a .csv or .xlsx file.' });

  let rows;
  try {
    rows = await readRows(req.file);
  } catch (err) {
    return res.status(422).json({ ok: false, message: 'Could not read that file. Check it is a valid CSV or XLSX.' });
  }
  if (!rows.length) return res.status(422).json({ ok: false, message: 'The file has no guest rows. Expected columns: Name, Phone, CardType.' });
  if (rows.length > MAX_BULK_ROWS) return res.status(422).json({ ok: false, message: `Maximum ${MAX_BULK_ROWS} guests per upload.` });

  const valid = [];
  const errors = [];
  const seen = new Set();
  rows.forEach((row, idx) => {
    const line = idx + 2; // +1 header, +1 for 1-based
    const guestName = sanitizeText(row.guestName);
    const honorific = sanitizeText(row.honorific);
    const phoneNumber = normalizeTzPhone(sanitizeText(row.phoneNumber));
    const cardType = normalizeCardType(sanitizeText(row.cardType));
    if (guestName.length < 2) return errors.push({ line, reason: 'Missing guest name' });
    if (honorific && !HONORIFICS.includes(honorific)) return errors.push({ line, reason: `Title must be one of ${HONORIFICS.join(', ')}` });
    if (!phoneNumber) return errors.push({ line, reason: `Invalid phone number "${row.phoneNumber || ''}"` });
    if (!cardType) return errors.push({ line, reason: `Card type must be Single or Double (got "${row.cardType}")` });
    const safeGuestName = guestName.slice(0, 120);
    const key = `${safeGuestName.toLowerCase()}|${phoneNumber}`;
    if (seen.has(key)) return errors.push({ line, reason: 'Duplicate of an earlier row' });
    seen.add(key);
    valid.push({ eventId: req.event.id, guestName: safeGuestName, honorific: honorific || null, phoneNumber, cardType, qrToken: newToken() });
  });

  if (valid.length) await Guest.bulkCreate(valid);

  // Render the cards in the background; the UI polls /guests until every card exists.
  if (valid.length) startCardJob(req.event, false);

  res.status(201).json({ ok: true, imported: valid.length, skipped: errors.length, errors: errors.slice(0, 50) });
};

/* ------------------------------ card generation ------------------------------ */

function startCardJob(event, force) {
  if (BOOKING_CATEGORIES.has(event.category)) return false;
  if (runningCardJobs.has(event.id)) return false;
  runningCardJobs.add(event.id);
  cardJobErrors.delete(event.id);
  (async () => {
    try {
      const owner = await User.findByPk(event.userId, { attributes: ['invitationContactName', 'invitationContactPhone'] });
      if (!owner) throw new Error(`Account ${event.userId} was not found while generating invitation cards.`);
      const contact = {
        invitationContactName: owner.invitationContactName,
        invitationContactPhone: owner.invitationContactPhone,
      };
      let lastGuestId = 0;
      while (true) {
        const where = { eventId: event.id };
        if (lastGuestId) where.id = { [Op.gt]: lastGuestId };
        if (!force) {
          where[Op.or] = [
            { generatedCardUrl: null },
            { generatedCardUrl: { [Op.notLike]: `%-${cardVersion(event.category)}-%.jpg` } },
            objectStorage.isEnabled()
              ? { generatedCardUrl: { [Op.notLike]: 's3://%' } }
              : { generatedCardUrl: { [Op.like]: 's3://%' } },
          ];
        }
        const guests = await Guest.findAll({
          where,
          order: [['id', 'ASC']],
          limit: CARD_BATCH_SIZE,
        });
        if (!guests.length) break;
        lastGuestId = guests[guests.length - 1].id;
        await mapLimit(guests, 4, async (guest) => {
          try {
            const oldCardUrl = guest.generatedCardUrl;
            const url = await generateCard({ guest, event, template: event.template, contact });
            await guest.update({ generatedCardUrl: url });
            if (oldCardUrl && oldCardUrl !== url) await deleteCardFile(oldCardUrl);
          } catch (err) {
            console.error(`[cards] guest ${guest.id} failed:`, err.message);
            cardJobErrors.set(event.id, cardFailureMessage);
          }
        });
      }
    } catch (err) {
      console.error(`[cards] event ${event.id} card job failed:`, err.message);
      cardJobErrors.set(event.id, cardFailureMessage);
    } finally {
      runningCardJobs.delete(event.id);
    }
  })();
  return true;
}

exports.generateCards = async (req, res) => {
  if (BOOKING_CATEGORIES.has(req.event.category)) {
    return res.status(409).json({ ok: false, message: 'Ticket events use generated entry tickets, not invitation cards.' });
  }
  const force = req.body.force === true || req.body.force === 'true';
  const started = startCardJob(req.event, force);
  res.status(202).json({ ok: true, started, message: started ? 'Card generation started.' : 'Card generation is already running.' });
};

/* ------------------------------ sending invitations ------------------------------ */

class InsufficientCreditsError extends Error {}
class QueueConflictError extends Error {}

async function enqueueBatch(event, jobs) {
  await sequelize.transaction(async (transaction) => {
    const user = await User.findByPk(event.userId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user) throw new Error('The event owner account could not be found.');
    if (await eventHasPendingJobs(event.id, transaction)) throw new QueueConflictError('Messages are already queued or being sent for this event.');

    const needSms = jobs.filter((job) => job.channel === 'SMS').length;
    const needWa = jobs.filter((job) => job.channel === 'WHATSAPP').length;
    if (needSms > user.smsCredits) throw new InsufficientCreditsError(`Not enough SMS credits: need ${needSms}, you have ${user.smsCredits}.`);
    if (needWa > user.whatsappCredits) throw new InsufficientCreditsError(`Not enough WhatsApp credits: need ${needWa}, you have ${user.whatsappCredits}.`);

    await user.update({
      smsCredits: user.smsCredits - needSms,
      whatsappCredits: user.whatsappCredits - needWa,
    }, { transaction });

    const smsGuestIds = [...new Set(jobs.filter((job) => job.kind === 'INVITATION' && job.channel === 'SMS').map((job) => job.guest.id))];
    const waGuestIds = [...new Set(jobs.filter((job) => job.kind === 'INVITATION' && job.channel === 'WHATSAPP').map((job) => job.guest.id))];
    if (smsGuestIds.length) {
      await Guest.update({ smsStatus: 'PENDING' }, { where: { eventId: event.id, id: { [Op.in]: smsGuestIds } }, transaction });
    }
    if (waGuestIds.length) {
      await Guest.update({ whatsappStatus: 'PENDING' }, { where: { eventId: event.id, id: { [Op.in]: waGuestIds } }, transaction });
    }

    for (const job of jobs) {
      await enqueueMessage({ ...job, event, transaction });
    }
  });
}

exports.sendInvitations = async (req, res) => {
  const event = req.event;
  if (BOOKING_CATEGORIES.has(event.category)) {
    return res.status(409).json({ ok: false, message: 'Ticket events do not send invitation cards.' });
  }
  const channelChoice = sanitizeText(req.body.channel).toUpperCase();
  const channels = channelChoice === 'BOTH' ? ['SMS', 'WHATSAPP'] : ['SMS', 'WHATSAPP'].includes(channelChoice) ? [channelChoice] : null;
  if (!channels) return res.status(422).json({ ok: false, message: 'Choose SMS, WhatsApp or Both.' });
  const missingSettings = missingWhatsBoxSettings(channels, 'WHATSBOX_INVITATION_TEMPLATE');
  if (missingSettings.length) return res.status(503).json({ ok: false, message: `WhatsBox is not configured. Ask the administrator to configure: ${missingSettings.join(', ')}.` });
  if (await eventHasPendingJobs(event.id)) return res.status(409).json({ ok: false, message: 'Invitations are already queued or being sent for this event.' });

  const resendAll = req.body.scope === 'all';
  const guestIds = Array.isArray(req.body.guestIds) ? req.body.guestIds.map(Number).filter(Number.isInteger) : null;

  const where = { eventId: event.id };
  if (guestIds && guestIds.length) where.id = { [Op.in]: guestIds };
  const [user, needed] = await Promise.all([
    User.findByPk(event.userId, { attributes: ['smsCredits', 'whatsappCredits'] }),
    Promise.all(channels.map((channel) => Guest.count({
      where: {
        ...where,
        [channel === 'SMS' ? 'smsStatus' : 'whatsappStatus']: resendAll
          ? { [Op.ne]: 'PENDING' }
          : { [Op.notIn]: ['PENDING', 'SENT'] },
      },
    }))),
  ]);
  if (!user) return res.status(401).json({ ok: false, message: 'Please sign in again.' });
  for (let index = 0; index < channels.length; index += 1) {
    const channel = channels[index];
    const creditBalance = channel === 'SMS' ? user.smsCredits : user.whatsappCredits;
    if (needed[index] > creditBalance) {
      return res.status(402).json({ ok: false, message: `Not enough ${channel === 'SMS' ? 'SMS' : 'WhatsApp'} credits: need ${needed[index]}, you have ${creditBalance}.` });
    }
  }
  if (needed.every((count) => count === 0)) {
    return res.json({ ok: true, queued: 0, message: 'Nothing to send — everyone has already received this invitation.' });
  }

  const guests = await Guest.findAll({ where, order: [['id', 'ASC']] });

  const jobs = [];
  for (const guest of guests) {
    for (const channel of channels) {
      const current = channel === 'SMS' ? guest.smsStatus : guest.whatsappStatus;
      if (current !== 'PENDING' && (resendAll || current !== 'SENT')) jobs.push({ guest, channel, kind: 'INVITATION' });
    }
  }
  if (!jobs.length) return res.json({ ok: true, queued: 0, message: 'Nothing to send — everyone has already received this invitation.' });

  try {
    await enqueueBatch(event, jobs);
  } catch (error) {
    if (error instanceof InsufficientCreditsError) return res.status(402).json({ ok: false, message: error.message });
    if (error instanceof QueueConflictError) return res.status(409).json({ ok: false, message: error.message });
    throw error;
  }

  res.status(202).json({ ok: true, queued: jobs.length, message: `Sending ${jobs.length} message${jobs.length === 1 ? '' : 's'}…` });
};

exports.sendThankYou = async (req, res) => {
  const event = req.event;
  if (BOOKING_CATEGORIES.has(event.category)) {
    return res.status(409).json({ ok: false, message: 'Ticket events do not send invitation or thank-you messages.' });
  }
  const channelChoice = sanitizeText(req.body.channel).toUpperCase();
  const channels = channelChoice === 'BOTH' ? ['SMS', 'WHATSAPP'] : ['SMS', 'WHATSAPP'].includes(channelChoice) ? [channelChoice] : null;
  const message = sanitizeText(req.body.message, { multiline: true });
  if (!channels) return res.status(422).json({ ok: false, message: 'Choose SMS, WhatsApp or Both.' });
  const whatsBoxThankYou = channels.includes('WHATSAPP') && (process.env.WHATSAPP_PROVIDER || 'reawap').toLowerCase() === 'whatsbox';
  const needsMessage = channels.includes('SMS') || !whatsBoxThankYou;
  if (needsMessage && (!message || message.length > 1000)) {
    return res.status(422).json({ ok: false, message: 'Enter a thank-you message between 1 and 1000 characters.' });
  }
  const missingSettings = missingWhatsBoxSettings(channels, 'WHATSBOX_THANK_YOU_TEMPLATE');
  if (missingSettings.length) return res.status(503).json({ ok: false, message: `WhatsBox is not configured. Ask the administrator to configure: ${missingSettings.join(', ')}.` });
  if (await eventHasPendingJobs(event.id)) return res.status(409).json({ ok: false, message: 'Messages are already queued or being sent for this event.' });

  const [user, attendeeCount] = await Promise.all([
    User.findByPk(event.userId, { attributes: ['smsCredits', 'whatsappCredits'] }),
    Guest.count({ where: { eventId: event.id, attendanceStatus: 'ATTENDED' } }),
  ]);
  if (!user) return res.status(401).json({ ok: false, message: 'Please sign in again.' });
  if (!attendeeCount) return res.status(409).json({ ok: false, message: 'No guests have checked in to this event yet.' });
  for (const channel of channels) {
    const creditBalance = channel === 'SMS' ? user.smsCredits : user.whatsappCredits;
    if (attendeeCount > creditBalance) {
      return res.status(402).json({ ok: false, message: `Not enough ${channel === 'SMS' ? 'SMS' : 'WhatsApp'} credits: need ${attendeeCount}, you have ${creditBalance}.` });
    }
  }

  const guests = await Guest.findAll({
    where: { eventId: event.id, attendanceStatus: 'ATTENDED' },
    order: [['id', 'ASC']],
  });
  if (!guests.length) return res.status(409).json({ ok: false, message: 'No guests have checked in to this event yet.' });

  const jobs = guests.flatMap((guest) => channels.map((channel) => ({
    guest,
    channel,
    kind: 'THANK_YOU',
    message: whatsBoxThankYou && channel === 'WHATSAPP' ? null :
      message.replace(/\{\{name\}\}/gi, guest.guestName).replace(/\{\{event\}\}/gi, event.eventName),
  })));
  try {
    await enqueueBatch(event, jobs);
  } catch (error) {
    if (error instanceof InsufficientCreditsError) return res.status(402).json({ ok: false, message: error.message });
    if (error instanceof QueueConflictError) return res.status(409).json({ ok: false, message: error.message });
    if (error.message.includes('event owner account')) return res.status(401).json({ ok: false, message: 'Please sign in again.' });
    throw error;
  }

  const queued = jobs.length;
  return res.status(202).json({
    ok: true,
    queued,
    message: `Sending your thank-you message to ${guests.length} checked-in guest${guests.length === 1 ? '' : 's'}…`,
  });
};

exports.credits = async (req, res) => {
  const user = await User.findByPk(req.session.userId, { attributes: ['smsCredits', 'whatsappCredits'] });
  res.json({ ok: true, smsCredits: user.smsCredits, whatsappCredits: user.whatsappCredits });
};

exports.eventCredits = async (req, res) => {
  const user = await User.findByPk(req.event.userId, { attributes: ['smsCredits', 'whatsappCredits'] });
  if (!user) return res.status(404).json({ ok: false, message: 'Event owner account not found.' });
  return res.json({ ok: true, smsCredits: user.smsCredits, whatsappCredits: user.whatsappCredits });
};

exports.deliveryLogs = async (req, res) => {
  const logs = await DeliveryLog.findAll({
    where: { eventId: req.event.id, ...(req.query.guestId ? { guestId: Number(req.query.guestId) } : {}) },
    attributes: ['id', 'guestId', 'channel', 'status', 'sentAt', 'createdAt'],
    order: [['id', 'DESC']],
    limit: 100,
  });
  res.json({ ok: true, logs: logs.map((log) => ({
    id: log.id,
    guestId: log.guestId,
    channel: log.channel,
    status: log.status,
    sentAt: log.sentAt,
    createdAt: log.createdAt,
  })) });
};

/* ------------------------------ export ------------------------------ */

const csvCell = (v, { trusted = false } = {}) => {
  let s = String(v ?? '');
  if (!trusted && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // neutralise spreadsheet formula injection in user-supplied text
  return `"${s.replace(/"/g, '""')}"`;
};

exports.exportCsv = async (req, res) => {
  const header = ['Name', 'Phone', 'CardType', 'SMS', 'WhatsApp', 'Attendance', 'CheckedInAt'];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="guests-event-${req.event.id}.csv"`);
  res.write(`﻿${header.join(',')}\r\n`);
  let lastGuestId = 0;
  try {
    while (!res.destroyed) {
      const guests = await Guest.findAll({
        attributes: ['id', 'guestName', 'phoneNumber', 'cardType', 'smsStatus', 'whatsappStatus', 'attendanceStatus', 'checkedInAt'],
        where: { eventId: req.event.id, id: { [Op.gt]: lastGuestId } },
        order: [['id', 'ASC']],
        limit: CARD_BATCH_SIZE,
      });
      if (!guests.length) break;
      lastGuestId = guests[guests.length - 1].id;
      const lines = guests.map((g) =>
        [csvCell(g.guestName), csvCell(`+${g.phoneNumber}`, { trusted: true }), ...[g.cardType, g.smsStatus, g.whatsappStatus, g.attendanceStatus, formatShortDateTime(g.checkedInAt)].map((v) => csvCell(v))].join(',')
      );
      if (!res.write(`${lines.join('\r\n')}\r\n`)) {
        await Promise.race([once(res, 'drain'), once(res, 'close')]);
      }
    }
    if (!res.destroyed) res.end();
  } catch (error) {
    console.error('[guest-export] CSV stream failed:', error.message);
    if (!res.headersSent) throw error;
    res.destroy(error);
  }
};

exports.CARD_TYPES = CARD_TYPES;
exports.startCardJob = startCardJob;
