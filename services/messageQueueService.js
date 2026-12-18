'use strict';
const {
  Op,
  literal
} = require('sequelize');
const {
  sequelize,
  MessageJob,
  DeliveryLog,
  Event,
  Guest,
  User,
  Booking
} = require('../models');
const {
  send,
  sendText,
  sendTicket,
  providerName
} = require('./notificationService');
const {
  ensureGuestCard
} = require('./guestCardService');
const {
  generateBookingTicket
} = require('./ticketGeneratorService');

const positiveInt = (value, fallback, maximum) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback;
};
const WORKER_CONCURRENCY = positiveInt(process.env.MESSAGE_WORKER_CONCURRENCY, 3, 10);
const MAX_ATTEMPTS = positiveInt(process.env.MESSAGE_MAX_ATTEMPTS, 3, 10);
const POLL_INTERVAL_MS = Math.max(500, positiveInt(process.env.MESSAGE_QUEUE_POLL_MS, 1500, 60_000));
const LOCK_TIMEOUT_MS = 5 * 60 * 1000;
const ACTIVE_STATES = ['QUEUED', 'PROCESSING'];
let workerTimer = null;
let workerRunning = false;
let workerStopping = false;

const statusField = (channel) => (channel === 'SMS' ? 'smsStatus' : 'whatsappStatus');
const creditField = (channel) => (channel === 'SMS' ? 'smsCredits' : 'whatsappCredits');
const safeJson = (value) => JSON.stringify(value ?? null).slice(0, 5000);

async function enqueueMessage({
  event,
  guest,
  channel,
  kind,
  message,
  transaction
}) {
  const log = await DeliveryLog.create({
    guestId: guest.id,
    eventId: event.id,
    channel,
    provider: providerName(channel),
    status: 'PENDING',
    providerResponse: safeJson({
      purpose: kind,
      queued: true
    }),
  }, {
    transaction
  });
  return MessageJob.create({
    eventId: event.id,
    guestId: guest.id,
    userId: event.userId,
    deliveryLogId: log.id,
    channel,
    kind,
    message: message || null,
    maxAttempts: MAX_ATTEMPTS,
    availableAt: new Date(),
  }, {
    transaction
  });
}

async function enqueueTicketMessage({
  event,
  guest,
  transaction
}) {
  const owner = await User.findByPk(event.userId, {
    transaction,
    lock: transaction.LOCK.UPDATE
  });
  if (!owner || Number(owner.whatsappCredits) < 1) {
    const error = owner ? 'Insufficient organiser WhatsApp credits.' : 'Event organiser account not found.';
    await DeliveryLog.create({
      guestId: guest.id,
      eventId: event.id,
      channel: 'WHATSAPP',
      provider: providerName('WHATSAPP'),
      status: 'FAILED',
      providerResponse: safeJson({
        purpose: 'TICKET',
        error
      }),
    }, {
      transaction
    });
    await guest.update({
      whatsappStatus: 'FAILED'
    }, {
      transaction
    });
    return;
  }
  await owner.decrement('whatsappCredits', {
    by: 1,
    transaction
  });
  await enqueueMessage({
    event,
    guest,
    channel: 'WHATSAPP',
    kind: 'TICKET',
    transaction
  });
  await guest.update({
    whatsappStatus: 'PENDING'
  }, {
    transaction
  });
}

function isRetryable(result) {
  const response = result.response && typeof result.response === 'object' ? result.response : {};
  if (typeof response.retryable === 'boolean') return response.retryable;
  const status = Number(response.httpStatus || response.status);
  if (status) return status === 408 || status === 425 || status === 429 || status >= 500;
  const error = String(response.error || '').toLowerCase();
  if (/missing|not configured|unknown .*provider|invalid .*provider/.test(error)) return false;
  return true;
}

async function claimNextJob() {
  const candidate = await MessageJob.findOne({
    where: {
      status: 'QUEUED',
      availableAt: {
        [Op.lte]: new Date()
      }
    },
    order: [
      ['availableAt', 'ASC'],
      ['id', 'ASC']
    ],
  });
  if (!candidate) return null;
  const [claimed] = await MessageJob.update({
    status: 'PROCESSING',
    lockedAt: new Date(),
    attempts: literal('attempts + 1')
  }, {
    where: {
      id: candidate.id,
      status: 'QUEUED'
    }
  });
  if (!claimed) return null;
  return MessageJob.findByPk(candidate.id);
}

async function completeJob(job, result) {
  await sequelize.transaction(async (transaction) => {
    const currentJob = await MessageJob.findByPk(job.id, {
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    if (!currentJob || currentJob.status !== 'PROCESSING') return;
    await DeliveryLog.update({
      status: 'SENT',
      providerResponse: safeJson(result.response),
      sentAt: new Date()
    }, {
      where: {
        id: currentJob.deliveryLogId
      },
      transaction
    });
    if (currentJob.kind === 'INVITATION' || currentJob.kind === 'TICKET') {
      await Guest.update({
        [statusField(currentJob.channel)]: 'SENT'
      }, {
        where: {
          id: currentJob.guestId
        },
        transaction
      });
    }
    await currentJob.update({
      status: 'COMPLETED',
      lockedAt: null,
      reservedCredit: false,
      lastError: null
    }, {
      transaction
    });
  });
}

async function failJob(job, result) {
  await sequelize.transaction(async (transaction) => {
    const currentJob = await MessageJob.findByPk(job.id, {
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    if (!currentJob || !ACTIVE_STATES.includes(currentJob.status)) return;
    if (currentJob.reservedCredit) {
      await User.update({
        [creditField(currentJob.channel)]: literal(`${creditField(currentJob.channel)} + 1`)
      }, {
        where: {
          id: currentJob.userId
        },
        transaction
      });
    }
    await DeliveryLog.update({
      status: 'FAILED',
      providerResponse: safeJson(result.response),
      sentAt: null
    }, {
      where: {
        id: currentJob.deliveryLogId
      },
      transaction
    });
    if (currentJob.kind === 'INVITATION' || currentJob.kind === 'TICKET') {
      await Guest.update({
        [statusField(currentJob.channel)]: 'FAILED'
      }, {
        where: {
          id: currentJob.guestId
        },
        transaction
      });
    }
    await currentJob.update({
      status: 'FAILED',
      lockedAt: null,
      reservedCredit: false,
      lastError: safeJson(result.response)
    }, {
      transaction
    });
  });
}

async function retryJob(job, result) {
  const delayMs = Math.min(60_000, 2_000 * (2 ** Math.max(0, job.attempts - 1)));
  await job.update({
    status: 'QUEUED',
    lockedAt: null,
    availableAt: new Date(Date.now() + delayMs),
    lastError: safeJson(result.response),
  });
}

async function processJob(job) {
  let result;
  try {
    const [event, guest] = await Promise.all([
      Event.findByPk(job.eventId, {
        include: [{
          association: 'template'
        }]
      }),
      Guest.findByPk(job.guestId),
    ]);
    if (!event || !guest) {
      result = {
        ok: false,
        response: {
          error: 'The event or guest no longer exists.'
        }
      };
    } else {
      if (job.kind === 'TICKET') {
        const booking = await Booking.findOne({
          where: {
            guestId: guest.id,
            eventId: event.id,
            status: 'CONFIRMED'
          }
        });
        if (!booking || job.channel !== 'WHATSAPP') throw new Error('Invalid ticket delivery job or booking.');
        if (!await generateBookingTicket(booking.id, event.id)) throw new Error('Confirmed ticket could not be generated.');
        await guest.reload();
        result = await sendTicket(guest, event, booking, {
          idempotencyKey: `event-invite-${job.id}`
        });
      } else {
        if (job.channel === 'WHATSAPP' && job.kind === 'INVITATION') await ensureGuestCard(guest, event);
        result = job.kind === 'INVITATION' ?
          await send(job.channel, guest, event, {
            idempotencyKey: `event-invite-${job.id}`
          }) :
          await sendText(job.channel, guest.phoneNumber, job.message || '', {
            idempotencyKey: `event-invite-${job.id}`
          });
      }
    }
  } catch (error) {
    const httpStatus = Number(error?.$metadata?.httpStatusCode);
    const retryable = httpStatus ?
      httpStatus === 408 || httpStatus === 425 || httpStatus === 429 || httpStatus >= 500 :
      !/missing|not configured|unknown|invalid/i.test(error.message);
    result = {
      ok: false,
      response: {
        error: error.message,
        ...(httpStatus ? {
          status: httpStatus
        } : {}),
        retryable
      },
    };
  }

  if (result.ok) {
    await completeJob(job, result);
  } else if (job.attempts < job.maxAttempts && isRetryable(result)) {
    await retryJob(job, result);
  } else {
    await failJob(job, result);
  }
}

async function recoverStaleJobs() {
  const cutoff = new Date(Date.now() - LOCK_TIMEOUT_MS);
  const staleJobs = await MessageJob.findAll({
    where: {
      status: 'PROCESSING',
      lockedAt: {
        [Op.lt]: cutoff
      }
    },
    limit: 50,
    order: [
      ['lockedAt', 'ASC']
    ],
  });
  for (const job of staleJobs) {
    const timeoutResult = {
      ok: false,
      response: {
        error: 'Worker stopped before the message completed.',
        retryable: true
      }
    };
    if (job.attempts >= job.maxAttempts) {
      await failJob(job, timeoutResult);
    } else {
      await retryJob(job, timeoutResult);
    }
  }
}

async function drainQueue() {
  if (workerRunning || workerStopping) return;
  workerRunning = true;
  try {
    await recoverStaleJobs();
    const jobs = [];
    for (let i = 0; i < WORKER_CONCURRENCY; i += 1) {
      const job = await claimNextJob();
      if (!job) break;
      jobs.push(job);
    }
    await Promise.all(jobs.map((job) => processJob(job).catch(async (error) => {
      console.error(`[message-queue] job ${job.id} failed unexpectedly:`, error.message);
      const result = {
        ok: false,
        response: {
          error: error.message,
          retryable: true
        }
      };
      if (job.attempts < job.maxAttempts) await retryJob(job, result);
      else await failJob(job, result);
    })));
  } catch (error) {
    console.error('[message-queue] queue poll failed:', error.message);
  } finally {
    workerRunning = false;
  }
}

function scheduleNextPoll() {
  if (workerStopping) return;
  workerTimer = setTimeout(async () => {
    await drainQueue();
    scheduleNextPoll();
  }, POLL_INTERVAL_MS);
  workerTimer.unref?.();
}

function startMessageWorker() {
  if (workerTimer || workerStopping) return;
  workerStopping = false;
  scheduleNextPoll();
  console.log(`[message-queue] MySQL worker started (concurrency ${WORKER_CONCURRENCY}).`);
}

async function stopMessageWorker() {
  workerStopping = true;
  if (workerTimer) clearTimeout(workerTimer);
  workerTimer = null;
  while (workerRunning) await new Promise((resolve) => setTimeout(resolve, 50));
}

async function eventHasPendingJobs(eventId, transaction) {
  return (await MessageJob.count({
    where: {
      eventId,
      status: {
        [Op.in]: ACTIVE_STATES
      }
    },
    transaction,
  })) > 0;
}

module.exports = {
  enqueueMessage,
  enqueueTicketMessage,
  startMessageWorker,
  stopMessageWorker,
  eventHasPendingJobs,
  drainQueue
};
