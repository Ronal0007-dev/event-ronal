'use strict';

const { normalizeTzPhone } = require('../utils/phone');

function validTemplateParameter(value) {
  return typeof value === 'string' && value.trim().length > 0 &&
    value.length <= 1000 && !/[\r\n\t]|\s{4,}/.test(value);
}

function missingWhatsBoxConfig(templateEnv) {
  return ['WHATSBOX_API_KEY', 'WHATSBOX_CHANNEL_ID', templateEnv]
    .filter((name) => !String(process.env[name] || '').trim());
}

async function sendWhatsBoxTemplate({ to, name, templateEnv, imageUrl, parameters }) {
  const apiKey = String(process.env.WHATSBOX_API_KEY || '').trim();
  const channelId = String(process.env.WHATSBOX_CHANNEL_ID || '').trim();
  const templateName = String(process.env[templateEnv] || '').trim();
  const missing = missingWhatsBoxConfig(templateEnv);
  if (missing.length) {
    return { ok: false, response: { error: 'Missing WhatsBox configuration', detail: { missing }, retryable: false } };
  }
  const phone = normalizeTzPhone(to);
  if (!phone) return { ok: false, response: { error: 'Invalid WhatsApp destination phone number', retryable: false } };
  if (!parameters.every(validTemplateParameter)) {
    return { ok: false, response: { error: 'WhatsBox template values must be nonempty, at most 1000 characters, and contain no line breaks, tabs, or four consecutive spaces.', retryable: false } };
  }
  if (imageUrl) {
    let url;
    try {
      url = new URL(imageUrl);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return { ok: false, response: { error: 'WhatsBox image requires a public HTTPS URL', retryable: false } };
    }
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) {
      return { ok: false, response: { error: 'WhatsBox image requires a public HTTPS URL', retryable: false } };
    }
  }
  const components = [];
  if (imageUrl) components.push({ type: 'HEADER', parameters: [{ type: 'image', image: { link: imageUrl } }] });
  if (parameters.length) components.push({ type: 'BODY', parameters: parameters.map((text) => ({ type: 'text', text })) });
  const body = { channel_id: channelId, to: `+${phone}`, template_name: templateName, components };
  if (name) body.name = name;

  const res = await fetch('https://api.whatsbox.io/messages/template', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let detail;
  try {
    detail = JSON.parse(text);
  } catch (_) {
    detail = text;
  }
  return { ok: res.ok && typeof detail?.id === 'string' && detail.id.trim().length > 0, response: { status: res.status, detail } };
}

module.exports = { sendWhatsBoxTemplate, validTemplateParameter, missingWhatsBoxConfig };
