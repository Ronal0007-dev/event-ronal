'use strict';
const {
  Op,
  QueryTypes
} = require('sequelize');
const {
  sequelize,
  MessageJob
} = require('../models');

async function previouslySentGuestIds(eventIds) {
  if (!eventIds.length) return new Set();
  const jobs = await MessageJob.findAll({
    attributes: ['guestId'],
    where: {
      eventId: {
        [Op.in]: eventIds
      },
      kind: 'INVITATION',
      status: 'COMPLETED'
    },
    group: ['guestId'],
    raw: true,
  });
  return new Set(jobs.map((job) => Number(job.guestId)));
}

function invitationSent(guest, previouslySent) {
  return guest.smsStatus === 'SENT' || guest.whatsappStatus === 'SENT' || previouslySent.has(Number(guest.id));
}

async function invitedCounts(eventIds) {
  if (!eventIds.length) return new Map();
  const rows = await sequelize.query(
    `SELECT invitees.eventId, COUNT(*) AS count
     FROM (
       SELECT g.eventId, g.id AS guestId
       FROM guests AS g
       WHERE g.eventId IN (:eventIds) AND (g.smsStatus = 'SENT' OR g.whatsappStatus = 'SENT')
       UNION
       SELECT g.eventId, g.id AS guestId
       FROM message_jobs AS j
       INNER JOIN guests AS g ON g.id = j.guestId AND g.eventId = j.eventId
       WHERE j.eventId IN (:eventIds) AND j.kind = 'INVITATION' AND j.status = 'COMPLETED'
     ) AS invitees
     GROUP BY invitees.eventId`, {
      replacements: {
        eventIds
      },
      type: QueryTypes.SELECT
    }
  );
  return new Map(rows.map((row) => [Number(row.eventId), Number(row.count)]));
}

module.exports = {
  invitedCounts,
  invitationSent,
  previouslySentGuestIds
};
