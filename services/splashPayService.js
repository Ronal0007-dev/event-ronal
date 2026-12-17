'use strict';

const REQUEST_TIMEOUT_MS = 20000;

function getSplashPayConfig() {
  const apiKey = String(process.env.SPLASHPAY_API_KEY || '').trim();
  const apiSecret = String(process.env.SPLASHPAY_API_SECRET || '').trim();
  const environment = String(process.env.SPLASHPAY_ENV || 'production').trim().toLowerCase();
  if (!apiKey || !apiSecret || !['production', 'sandbox'].includes(environment)) return null;

  const baseUrl =
    environment === 'sandbox'
      ? 'https://sandbox-api.splashpay.co.tz/api/v1'
      : 'https://api.splashpay.co.tz/api/v1';
  return { apiKey, apiSecret, baseUrl };
}

function getSplashPayWebhookSecret() {
  return String(process.env.SPLASHPAY_WEBHOOK_SECRET || '').trim();
}

async function initiateMobileMoneyPayment({
  config,
  amount,
  reference,
  idempotencyKey,
  phone,
  user,
  purchase,
  customerName,
  customerEmail,
  metadata,
}) {
  const response = await fetch(`${config.baseUrl}/payments/mobile-money`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-API-KEY': config.apiKey,
      'X-API-SECRET': config.apiSecret,
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({
      amount,
      currency: 'TZS',
      reference,
      phone,
      customer_name: customerName || user?.fullName,
      customer_email: customerEmail || user?.email,
      metadata: metadata || { purchase_id: purchase.id, user_id: user.id, package_code: purchase.packageCode },
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  let data;
  try {
    data = await response.json();
  } catch (_) {
    data = null;
  }
  return { ok: response.ok && data?.code === 'PAYMENT_INITIATED', status: response.status, data };
}

module.exports = { getSplashPayConfig, getSplashPayWebhookSecret, initiateMobileMoneyPayment };
