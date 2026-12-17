'use strict';
const { Op } = require('sequelize');
const { Guest, MessageJob, TicketTier, Booking } = require('../models');
const { invitedCounts } = require('../services/invitationStatsService');
const { formatDateTime } = require('../utils/format');
const { reportRow, createPdfWriter } = require('../services/eventReportService');

exports.download = async (req, res) => {
  const event = req.event;
  const [total, attended, invitedByEvent, ticketTiers, grossRevenue] = await Promise.all([
    Guest.count({ where: { eventId: event.id } }),
    Guest.count({ where: { eventId: event.id, attendanceStatus: 'ATTENDED' } }),
    invitedCounts([event.id]),
    event.publicBookingToken
      ? TicketTier.findAll({ where: { eventId: event.id }, order: [['id', 'ASC']] })
      : Promise.resolve([]),
    event.publicBookingToken
      ? Booking.sum('amount', { where: { eventId: event.id, status: 'CONFIRMED', source: 'SPLASHPAY' } })
      : Promise.resolve(0),
  ]);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="event-${event.id}-report.pdf"`);

  const writer = createPdfWriter({
    name: event.eventName,
    category: event.category,
    date: formatDateTime(event.eventDate),
    venue: [event.venue, event.venueAddress].filter(Boolean).join(', '),
    total,
    invited: invitedByEvent.get(Number(event.id)) || 0,
    attended,
    ticketSales: event.publicBookingToken ? {
      grossRevenue: Number(grossRevenue || 0),
      tiers: ticketTiers.map((tier) => ({
        name: tier.name,
        price: Number(tier.price),
        sold: Number(tier.soldCount),
        reserved: Number(tier.reservedCount),
        available: Math.max(0, Number(tier.capacity) - Number(tier.soldCount) - Number(tier.reservedCount)),
      })),
    } : null,
    announceSubstitutions: true,
  });
  writer.doc.on('error', (error) => {
    console.error('[event-report] PDF stream failed:', error.message);
    if (!res.destroyed) res.destroy(error);
  });
  writer.doc.pipe(res);

  let lastGuestId = 0;
  try {
    while (!res.destroyed) {
      const guests = await Guest.findAll({
        attributes: ['id', 'guestName', 'honorific', 'phoneNumber', 'cardType', 'smsStatus', 'whatsappStatus', 'attendanceStatus', 'checkedInAt'],
        where: { eventId: event.id, id: { [Op.gt]: lastGuestId } },
        order: [['id', 'ASC']],
        limit: 200,
        raw: true,
      });
      if (!guests.length) break;
      lastGuestId = guests[guests.length - 1].id;
      const jobs = await MessageJob.findAll({
        attributes: ['guestId'],
        where: {
          eventId: event.id,
          guestId: { [Op.in]: guests.map((guest) => guest.id) },
          kind: 'INVITATION',
          status: 'COMPLETED',
        },
        group: ['guestId'],
        raw: true,
      });
      const previouslySent = new Set(jobs.map((job) => Number(job.guestId)));
      for (const guest of guests) writer.writeRow(reportRow(guest, previouslySent));
    }
    if (!res.destroyed) writer.end();
  } catch (error) {
    console.error('[event-report] PDF stream failed:', error.message);
    writer.doc.destroy();
    if (!res.destroyed) res.destroy(error);
  }
};
