'use strict';
/**
 * Modular SMS + WhatsApp dispatcher.
 *
 * Every provider is a small function: (args) => Promise<{ ok: boolean, response: any }>
 * Add a new gateway by writing one function and registering it in SMS_PROVIDERS / WHATSAPP_PROVIDERS.
 * Select providers with SMS_PROVIDER / WHATSAPP_PROVIDER in .env ("log" = dry-run, nothing is sent).
 *
 * NOTE: request shapes follow each vendor's public docs at the time of writing.
 * Always confirm them against your own account's current docs before going live.
 */
const { normalizeTzPhone, toE164 } = require('../utils/phone');
const { formatEventDate, formatEventTime } = require('../utils/format');
const { appUrl, cardPageUrl, resolveCardUrl } = require('./cardGeneratorService');

const REQUEST_TIMEOUT_MS = 20000;
const REAWAP_MESSAGES_URL = 'https://reawap.com/api/v1/messages';

async function httpRequest(url, { method = 'POST', headers = {}, body, form } = {}) {
  const init = { method, headers: { ...headers }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };
  if (form) {
    init.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    init.body = new URLSearchParams(form).toString();
  } else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    data = text;
  }
  return { ok: res.ok, status: res.status, data };
}

const basicAuth = (user, pass) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;

async function sendReawapMessage({ to, message, imageUrl, caption, idempotencyKey }) {
  const apiKey = String(process.env.REAWAP_API_KEY || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      response: { status: null, error: 'Missing Reawap API key', detail: { missing: ['REAWAP_API_KEY'] } },
    };
  }

  const normalizedPhone = normalizeTzPhone(to);
  if (!normalizedPhone) {
    return { ok: false, response: { status: null, error: 'Invalid WhatsApp destination phone number' } };
  }
  if (imageUrl) {
    let mediaUrl;
    try {
      mediaUrl = new URL(imageUrl);
    } catch (_) {
      return { ok: false, response: { status: null, error: 'Reawap invitation image must have a public HTTPS URL' } };
    }
    if (mediaUrl.protocol !== 'https:' || !mediaUrl.hostname || mediaUrl.username || mediaUrl.password) {
      return { ok: false, response: { status: null, error: 'Reawap invitation image must have a public HTTPS URL' } };
    }
  }

  const headers = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const body = imageUrl
    ? { to: `+${normalizedPhone}`, type: 'image', mediaUrl: imageUrl, text: caption }
    : { to: `+${normalizedPhone}`, text: message };
  const r = await httpRequest(REAWAP_MESSAGES_URL, { headers, body });
  const accepted = r.status === 202 && Boolean(r.data?.id) && r.data?.direction === 'outbound' && r.data?.status === 'queued';
  return { ok: accepted, response: { status: r.status, detail: r.data } };
}

async function sendWhatsAppCloudMessage(to, message) {
  const { WHATSAPP_CLOUD_TOKEN, WHATSAPP_CLOUD_PHONE_ID } = process.env;
  const missingCredentials = [
    !WHATSAPP_CLOUD_TOKEN && 'WHATSAPP_CLOUD_TOKEN',
    !WHATSAPP_CLOUD_PHONE_ID && 'WHATSAPP_CLOUD_PHONE_ID',
  ].filter(Boolean);

  if (missingCredentials.length) {
    return {
      ok: false,
      response: {
        status: null,
        error: 'Missing WhatsApp Cloud API credentials',
        detail: { missing: missingCredentials },
      },
    };
  }

  const normalizedPhone = normalizeTzPhone(to);
  if (!normalizedPhone) {
    return {
      ok: false,
      response: {
        status: null,
        error: 'Invalid WhatsApp destination phone number',
        detail: { to },
      },
    };
  }

  const version = process.env.WHATSAPP_CLOUD_API_VERSION || 'v27.0';
  const r = await httpRequest(
    `https://graph.facebook.com/${version}/${WHATSAPP_CLOUD_PHONE_ID}/messages`,
    {
      headers: { Authorization: `Bearer ${WHATSAPP_CLOUD_TOKEN}` },
      body: {
        messaging_product: 'whatsapp',
        to: normalizedPhone,
        ...message,
      },
    },
  );

  return {
    ok: r.ok && Boolean(r.data?.messages?.length),
    response: { status: r.status, detail: r.data },
  };
}

/* ------------------------------------------------------------------ */
/* SMS providers  ({ to: "255712345678", message })                    */
/* ------------------------------------------------------------------ */
const SMS_PROVIDERS = {
  // Dry-run: logs to the console, always succeeds. Safe default for development.
  log: async ({ to, message }) => {
    console.log(`[SMS:log] -> ${to}: ${message}`);
    return { ok: true, response: { dryRun: true } };
  },

  // NextSMS (messaging-service.co.tz) - API token, JSON body
  nextsms: async ({ to, message }) => {
    const { NEXTSMS_API_TOKEN, NEXTSMS_SENDER_ID } = process.env;
    const missingCredentials = [
      !NEXTSMS_API_TOKEN && 'NEXTSMS_API_TOKEN',
      !NEXTSMS_SENDER_ID && 'NEXTSMS_SENDER_ID',
    ].filter(Boolean);
    if (missingCredentials.length) {
      return {
        ok: false,
        response: {
          status: null,
          error: 'Missing NextSMS credentials',
          detail: { missing: missingCredentials },
        },
      };
    }

    const normalizedPhone = normalizeTzPhone(to);
    if (!normalizedPhone) {
      return {
        ok: false,
        response: { status: null, error: 'Invalid NextSMS destination phone number' },
      };
    }

    const r = await httpRequest('https://messaging-service.co.tz/api/sms/v2/text/single', {
      headers: { Authorization: `Bearer ${NEXTSMS_API_TOKEN}`, Accept: 'application/json' },
      body: { from: NEXTSMS_SENDER_ID, to: [normalizedPhone], text: message },
    });
    const messages = Array.isArray(r.data?.messages) ? r.data.messages : [];
    const accepted =
      r.ok &&
      messages.length > 0 &&
      messages.every((item) => Boolean(item?.messageId) && Boolean(item?.status?.groupName) && item.status.groupName !== 'REJECTED');
    return { ok: accepted, response: { status: r.status, detail: r.data } };
  },

  // Beem Africa - Basic auth (api_key:secret_key), JSON body
  beem: async ({ to, message }) => {
    const { BEEM_API_KEY, BEEM_SECRET_KEY, BEEM_SENDER_ID } = process.env;
    const missingCredentials = [
      !BEEM_API_KEY?.trim() && 'BEEM_API_KEY',
      !BEEM_SECRET_KEY?.trim() && 'BEEM_SECRET_KEY',
      !BEEM_SENDER_ID?.trim() && 'BEEM_SENDER_ID',
    ].filter(Boolean);
    if (missingCredentials.length) {
      return { ok: false, response: { error: 'Missing Beem credentials or sender ID', detail: { missing: missingCredentials } } };
    }
    const normalizedPhone = normalizeTzPhone(to);
    if (!normalizedPhone) return { ok: false, response: { error: 'Invalid Beem destination phone number' } };
    const r = await httpRequest('https://apisms.beem.africa/v1/send', {
      headers: { Authorization: basicAuth(BEEM_API_KEY, BEEM_SECRET_KEY) },
      body: {
        source_addr: BEEM_SENDER_ID,
        schedule_time: '',
        encoding: 0,
        message,
        recipients: [{ recipient_id: 1, dest_addr: normalizedPhone }],
      },
    });
    const accepted = r.ok && r.data?.successful === true && Number(r.data?.code) === 100 && Number(r.data?.valid) === 1;
    return { ok: accepted, response: { status: r.status, detail: r.data, ...(Number(r.data?.code) === 103 ? { retryable: true } : {}) } };
  },

  // Briq (karibu.briq.tz) - X-API-Key header, JSON body
  briq: async ({ to, message }) => {
    const { BRIQ_API_KEY, BRIQ_SENDER_ID } = process.env;
    const r = await httpRequest('https://karibu.briq.tz/v1/message/send-instant', {
      headers: { 'X-API-Key': BRIQ_API_KEY },
      body: { content: message, recipients: [to], sender_id: BRIQ_SENDER_ID },
    });
    return { ok: r.ok && r.data?.success !== false, response: r.data };
  },
};

/* ------------------------------------------------------------------ */
/* WhatsApp providers  ({ to, imageUrl, caption })                     */
/* Reawap and Cloud API accept public image URLs; private object storage uses expiring signed URLs. */
/* ------------------------------------------------------------------ */
const WHATSAPP_PROVIDERS = {
  log: async ({ to, imageUrl, caption }) => {
    console.log(`[WA:log] -> ${to}\n  image: ${imageUrl}\n  caption: ${caption.replace(/\n/g, ' | ')}`);
    return { ok: true, response: { dryRun: true } };
  },

  // Free-form image messages are limited to Meta's 24-hour customer-service window.
  cloudapi: async ({ to, imageUrl, caption }) => {
    const resolvedImageUrl = await resolveCardUrl(imageUrl);
    return sendWhatsAppCloudMessage(to, {
      type: 'image',
      image: { link: resolvedImageUrl, caption },
    });
  },

  reawap: async ({ to, imageUrl, caption, idempotencyKey }) => {
    const resolvedImageUrl = await resolveCardUrl(imageUrl);
    return sendReawapMessage({ to, imageUrl: resolvedImageUrl, caption, idempotencyKey });
  },

  // // Twilio WhatsApp (sandbox or approved sender)
  // twilio: async ({ to, imageUrl, caption }) => {
  //   const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_FROM } = process.env;
  //   const r = await httpRequest(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`, {
  //     headers: { Authorization: basicAuth(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN) },
  //     form: { From: `whatsapp:${TWILIO_WHATSAPP_FROM}`, To: `whatsapp:${toE164(to)}`, Body: caption, MediaUrl: imageUrl },
  //   });
  //   return { ok: r.ok && !r.data?.error_code, response: r.data };
  // },

  // UltraMsg
  ultramsg: async ({ to, imageUrl, caption }) => {
    const { ULTRAMSG_INSTANCE_ID, ULTRAMSG_TOKEN } = process.env;
    const r = await httpRequest(`https://api.ultramsg.com/${ULTRAMSG_INSTANCE_ID}/messages/image`, {
      form: { token: ULTRAMSG_TOKEN, to: toE164(to), image: imageUrl, caption },
    });
    const sent = r.ok && (r.data?.sent === 'true' || r.data?.sent === true) && !r.data?.error;
    return { ok: Boolean(sent), response: r.data };
  },
};

/* Text-only WhatsApp messages are separate because thank-you messages do not include card media. */
const WHATSAPP_TEXT_PROVIDERS = {
  log: async ({ to, message }) => {
    console.log(`[WA:log] -> ${to}: ${message}`);
    return { ok: true, response: { dryRun: true } };
  },

  cloudapi: async ({ to, message }) =>
    sendWhatsAppCloudMessage(to, {
      type: 'text',
      text: { body: message },
    }),

  reawap: async ({ to, message, idempotencyKey }) => sendReawapMessage({ to, message, idempotencyKey }),

  // twilio: async ({ to, message }) => {
  //   const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_FROM } = process.env;
  //   const r = await httpRequest(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`, {
  //     headers: { Authorization: basicAuth(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN) },
  //     form: { From: `whatsapp:${TWILIO_WHATSAPP_FROM}`, To: `whatsapp:${toE164(to)}`, Body: message },
  //   });
  //   return { ok: r.ok && !r.data?.error_code, response: r.data };
  // },

  ultramsg: async ({ to, message }) => {
    const { ULTRAMSG_INSTANCE_ID, ULTRAMSG_TOKEN } = process.env;
    const r = await httpRequest(`https://api.ultramsg.com/${ULTRAMSG_INSTANCE_ID}/messages/chat`, {
      form: { token: ULTRAMSG_TOKEN, to: toE164(to), body: message },
    });
    const sent = r.ok && (r.data?.sent === 'true' || r.data?.sent === true) && !r.data?.error;
    return { ok: Boolean(sent), response: r.data };
  },
};

/* ------------------------------------------------------------------ */
/* Message builders                                                    */
/* ------------------------------------------------------------------ */
function buildMessages(guest, event) {
  const lang = (process.env.MESSAGE_LANG || 'sw').toLowerCase();
  const date = formatEventDate(event.eventDate);
  const time = formatEventTime(event.eventDate);
  const link = cardPageUrl(guest.qrToken);
  const maps = event.mapsLink ? `\n${event.mapsLink}` : '';
  const admits = guest.cardType === 'Double' ? 2 : 1;
  if (lang === 'en') {
    return {
      sms: `Dear ${guest.guestName}, you are invited to ${event.eventName} on ${date}, ${time} hrs at ${event.venue}. Your ${guest.cardType} card (admits ${admits}): ${link}${maps}`,
      whatsapp:
        `Dear *${guest.guestName}*,\nYou are warmly invited to *${event.eventName}*.\n\n` +
        `📅 ${date}, ${time} hrs\n📍 ${event.venue}${maps}\n🎫 ${guest.cardType} card (admits ${admits})\n\n` +
        `Please present the QR code on this card at the entrance. Thank you!`,
    };
  }
  return {
    sms: `Ndugu ${guest.guestName}, unakaribishwa ${event.eventName} tarehe ${date}, saa ${time} katika ${event.venue}. Kadi yako (${guest.cardType === 'Double' ? 'Double - watu 2' : 'Single - mtu 1'}): ${link}${maps}`,
    whatsapp:
      `Ndugu *${guest.guestName}*,\nUnakaribishwa kwa heshima kubwa katika *${event.eventName}*.\n\n` +
      `📅 ${date}, saa ${time}\n📍 ${event.venue}${maps}\n🎫 Kadi ${guest.cardType === 'Double' ? 'Double (watu 2)' : 'Single (mtu 1)'}\n\n` +
      `Tafadhali onyesha QR code kwenye kadi hii mlangoni. Karibu sana!`,
  };
}

function providerName(channel) {
  return channel === 'SMS'
    ? (process.env.SMS_PROVIDER || 'nextsms').toLowerCase()
    : (process.env.WHATSAPP_PROVIDER || 'reawap').toLowerCase();
}

/**
 * Send one message on one channel. Never throws: failures are returned as { ok:false }.
 * @returns {Promise<{ ok: boolean, provider: string, response: any }>}
 */
async function send(channel, guest, event, { idempotencyKey } = {}) {
  const name = providerName(channel);
  const registry = channel === 'SMS' ? SMS_PROVIDERS : WHATSAPP_PROVIDERS;
  const provider = registry[name];
  if (!provider) {
    return { ok: false, provider: name, response: { error: `Unknown ${channel} provider "${name}"` } };
  }

  const messages = buildMessages(guest, event);
  try {
    const result =
      channel === 'SMS'
        ? await provider({ to: guest.phoneNumber, message: messages.sms, idempotencyKey })
        : await provider({
      to: guest.phoneNumber,
      imageUrl:
        ['cloudapi', 'reawap'].includes(name) && guest.generatedCardUrl?.startsWith('s3://')
          ? guest.generatedCardUrl
          : `${appUrl()}${guest.generatedCardUrl}`,
      caption: messages.whatsapp,
      guestName: guest.guestName,
      mapsLink: event.mapsLink,
      idempotencyKey,
        });
    return { ok: Boolean(result.ok), provider: name, response: result.response };
  } catch (err) {
    return { ok: false, provider: name, response: { error: err.name === 'TimeoutError' ? 'Request timed out' : err.message } };
  }
}

async function sendText(channel, to, message, { idempotencyKey } = {}) {
  const name = providerName(channel);
  const registry = channel === 'SMS' ? SMS_PROVIDERS : WHATSAPP_TEXT_PROVIDERS;
  const provider = registry[name];
  if (!provider) {
    return { ok: false, provider: name, response: { error: `Unknown ${channel} provider "${name}"` } };
  }

  try {
    const result = await provider({ to, message, idempotencyKey });
    return { ok: Boolean(result.ok), provider: name, response: result.response };
  } catch (err) {
    return { ok: false, provider: name, response: { error: err.name === 'TimeoutError' ? 'Request timed out' : err.message } };
  }
}

async function sendTicket(guest, event, booking, { idempotencyKey } = {}) {
  const name = providerName('WHATSAPP');
  const provider = WHATSAPP_PROVIDERS[name];
  if (!provider) return { ok: false, provider: name, response: { error: `Unknown WHATSAPP provider "${name}"` } };
  if (name === 'log') return { ok: false, provider: name, response: { error: 'WhatsApp log mode does not deliver tickets.', retryable: false } };
  if (!guest.generatedCardUrl || !booking.whatsappNumber) {
    return { ok: false, provider: name, response: { error: 'Ticket image or WhatsApp number is missing.' } };
  }
  const link = cardPageUrl(guest.qrToken);
  const isTest = booking.source === 'FREE' && booking.providerReference === 'LOCAL_TEST_PAYMENT';
  const caption = (process.env.MESSAGE_LANG || 'sw').toLowerCase() === 'en'
    ? `Hello ${guest.guestName}, your ${isTest ? 'test ticket' : 'ticket'} for ${event.eventName} is ready. Download it here: ${link}`
    : `Habari ${guest.guestName}, ${isTest ? 'tiketi yako ya majaribio' : 'tiketi yako'} ya ${event.eventName} iko tayari. Pakua hapa: ${link}`;
  try {
    let base;
    try {
      base = new URL(appUrl());
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return { ok: false, provider: name, response: { error: 'Ticket delivery requires a publicly reachable HTTPS APP_URL.', retryable: false } };
    }
    if (base.protocol !== 'https:' || !base.hostname || base.hostname === 'localhost' || base.username || base.password) {
      return { ok: false, provider: name, response: { error: 'Ticket delivery requires a publicly reachable HTTPS APP_URL.', retryable: false } };
    }
    const imageUrl = guest.generatedCardUrl.startsWith('s3://')
      ? await resolveCardUrl(guest.generatedCardUrl)
      : `${appUrl()}${guest.generatedCardUrl}`;
    const result = await provider({ to: booking.whatsappNumber, imageUrl, caption, idempotencyKey });
    return { ok: Boolean(result.ok), provider: name, response: result.response };
  } catch (error) {
    return { ok: false, provider: name, response: { error: error.name === 'TimeoutError' ? 'Request timed out' : error.message } };
  }
}

module.exports = { send, sendText, sendTicket, buildMessages, SMS_PROVIDERS, WHATSAPP_PROVIDERS, providerName };
