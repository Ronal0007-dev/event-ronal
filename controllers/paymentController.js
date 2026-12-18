'use strict';
const crypto = require('node:crypto');
const { sequelize, User, PackagePurchase } = require('../models');
const { normalizeTzPhone } = require('../utils/phone');
const { packages, packageByCode } = require('../services/packageCatalog');
const { getSplashPayConfig, getSplashPayWebhookSecret, initiateMobileMoneyPayment } = require('../services/splashPayService');
const { sanitizeText } = require('../utils/sanitizeInput');
const bookings = require('./bookingController');

const TERMINAL_STATUSES = new Set(['SUCCESS', 'FAILED', 'CANCELLED', 'EXPIRED', 'GRANTED']);

function makeReference(prefix = 'DF') {
  return `${prefix}-${crypto.randomUUID()}`;
}

function safeProviderSummary(data) {
  if (!data || typeof data !== 'object') return null;
  return JSON.stringify({
    code: data.code || null,
    status: data.data?.status || data.status || null,
    message: typeof data.message === 'string' ? data.message.slice(0, 250) : null,
  }).slice(0, 1000);
}

function verifyWebhookSignature({ rawBody, signature, timestamp, secret }) {
  if (!Buffer.isBuffer(rawBody) || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  if (typeof timestamp !== 'string' || !/^\d{10}$/.test(timestamp)) return false;

  const expected = crypto.createHmac('sha256', secret).update(timestamp).update('.').update(rawBody).digest();
  const received = Buffer.from(signature, 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

function mapWebhookStatus(event) {
  switch (event) {
    case 'payment.success': return 'SUCCESS';
    case 'payment.in_progress': return 'PROCESSING';
    case 'payment.failed':
    case 'payment.rejected': return 'FAILED';
    case 'payment.cancelled':
    case 'payment.user_cancelled': return 'CANCELLED';
    case 'payment.expired': return 'EXPIRED';
    case 'payment.pending': return 'PENDING';
    default: return null;
  }
}

exports.listPackages = (_req, res) => res.json({ ok: true, packages });

exports.listPurchases = async (req, res) => {
  const purchases = await PackagePurchase.findAll({
    where: { userId: req.session.userId },
    order: [['createdAt', 'DESC'], ['id', 'DESC']],
    limit: 10,
    attributes: ['packageName', 'amount', 'smsCredits', 'whatsappCredits', 'status', 'createdAt'],
  });
  return res.json({ ok: true, purchases: purchases.map((purchase) => ({
    packageName: purchase.packageName,
    amount: purchase.amount,
    smsCredits: purchase.smsCredits,
    whatsappCredits: purchase.whatsappCredits,
    status: purchase.status,
    createdAt: purchase.createdAt,
  })) });
};

exports.initiate = async (req, res) => {
  const item = packageByCode.get(sanitizeText(req.body.packageCode));
  if (!item) return res.status(422).json({ ok: false, message: 'Choose a valid package.' });
  const phone = normalizeTzPhone(sanitizeText(req.body.phone));
  if (!phone) return res.status(422).json({ ok: false, message: 'Enter a valid Tanzanian mobile money number.' });

  const config = getSplashPayConfig();
  if (!config || !getSplashPayWebhookSecret()) {
    return res.status(503).json({ ok: false, message: 'Mobile money payments are not configured. Please contact support.' });
  }

  const user = await User.findByPk(req.session.userId);
  if (!user) return res.status(401).json({ ok: false, message: 'Please sign in again.' });

  const idempotencyKey = crypto.randomUUID();
  const reference = makeReference();
  const purchase = await PackagePurchase.create({
    userId: user.id,
    packageCode: item.code,
    packageName: item.name,
    amount: item.amount,
    smsCredits: item.credits,
    whatsappCredits: item.credits,
    currency: 'TZS',
    status: 'PENDING',
    source: 'SPLASHPAY',
    reference,
    idempotencyKey,
    phone,
  });

  try {
    const result = await initiateMobileMoneyPayment({
      config,
      amount: item.amount,
      reference,
      idempotencyKey,
      phone,
      user,
      purchase,
    });
    await purchase.update({ providerResponse: safeProviderSummary(result.data) });
    if (!result.ok) {
      await PackagePurchase.update({ status: 'FAILED' }, { where: { id: purchase.id, status: 'PENDING' } });
      console.error(`[payments] SplashPay initiation rejected for ${reference} (HTTP ${result.status}, code ${result.data?.code || 'unknown'}).`);
      return res.status(502).json({ ok: false, message: 'We could not start that payment. No credits were added; please try again.' });
    }

    return res.status(202).json({
      ok: true,
      message: 'Payment request sent. Approve it on your phone; credits are added after payment is verified.',
      purchase: {
        id: purchase.id,
        packageCode: item.code,
        packageName: item.name,
        amount: item.amount,
        status: 'PENDING',
      },
    });
  } catch (error) {
    await PackagePurchase.update(
      { status: 'FAILED', providerResponse: JSON.stringify({ error: error.name === 'TimeoutError' ? 'timeout' : 'request_failed' }) },
      { where: { id: purchase.id, status: 'PENDING' } }
    );
    console.error(`[payments] SplashPay request failed for ${reference}: ${error.message}`);
    return res.status(502).json({ ok: false, message: 'We could not reach the payment service. No credits were added; please try again.' });
  }
};

exports.handleWebhook = async (req, res) => {
  const webhookSecret = getSplashPayWebhookSecret();
  if (!webhookSecret) return res.status(503).json({ ok: false, message: 'Webhook verification is not configured.' });
  const rawBody = req.body;
  const signature = req.get('X-SPLASHPAY-SIGNATURE');
  const timestamp = req.get('X-SPLASHPAY-TIMESTAMP');
  if (!verifyWebhookSignature({ rawBody, signature, timestamp, secret: webhookSecret })) {
    return res.status(401).json({ ok: false, message: 'Invalid webhook signature.' });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch (_) {
    return res.status(400).json({ ok: false, message: 'Invalid webhook payload.' });
  }
  const eventStatus = mapWebhookStatus(payload?.event);
  const data = payload?.data;
  if (!eventStatus || !data || typeof data.reference !== 'string') {
    return res.status(400).json({ ok: false, message: 'Unsupported webhook payload.' });
  }
  if (eventStatus === 'SUCCESS' && (data.status !== 'success' || data.currency !== 'TZS' || !Number.isFinite(Number(data.amount)))) {
    return res.status(400).json({ ok: false, message: 'Invalid payment details.' });
  }

  if (bookings.isBookingReference(data.reference)) {
    try {
      await bookings.processPaymentWebhook(payload);
    } catch (error) {
      console.error(`[bookings] Webhook processing failed: ${error.message}`);
      return res.status(error.status || 500).json({ ok: false, message: error.status ? error.message : 'Webhook processing failed.' });
    }
    return res.status(200).json({ ok: true });
  }

  try {
    await sequelize.transaction(async (transaction) => {
      const purchase = await PackagePurchase.findOne({
        where: { reference: data.reference, source: 'SPLASHPAY' },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!purchase) throw Object.assign(new Error('Unknown payment reference.'), { status: 404 });

      if (eventStatus === 'SUCCESS') {
        if (Number(data.amount) !== purchase.amount || data.currency !== purchase.currency) {
          throw Object.assign(new Error('Payment amount or currency does not match the stored package.'), { status: 400 });
        }
        if (purchase.status !== 'SUCCESS' && purchase.status !== 'GRANTED') {
          const user = await User.findByPk(purchase.userId, { transaction, lock: transaction.LOCK.UPDATE });
          if (!user) throw Object.assign(new Error('Payment owner no longer exists.'), { status: 404 });
          await user.increment(
            { smsCredits: purchase.smsCredits, whatsappCredits: purchase.whatsappCredits },
            { transaction }
          );
          await purchase.update(
            {
              status: 'SUCCESS',
              providerReference: data.provider_reference ? String(data.provider_reference).slice(0, 100) : null,
              paidAt: new Date(),
              providerResponse: safeProviderSummary({ code: payload.event, data: { status: data.status } }),
            },
            { transaction }
          );
        }
      } else if (!TERMINAL_STATUSES.has(purchase.status)) {
        await purchase.update(
          {
            status: eventStatus,
            providerReference: data.provider_reference ? String(data.provider_reference).slice(0, 100) : purchase.providerReference,
          },
          { transaction }
        );
      }
    });
  } catch (error) {
    console.error(`[payments] Webhook processing failed: ${error.message}`);
    return res.status(error.status || 500).json({ ok: false, message: error.status ? error.message : 'Webhook processing failed.' });
  }

  return res.status(200).json({ ok: true });
};

exports.grantPackage = async (req, res) => {
  const userId = Number(sanitizeText(req.params.userId));
  const item = packageByCode.get(sanitizeText(req.body.packageCode));
  if (!Number.isInteger(userId) || userId < 1 || !item) {
    return res.status(422).json({ ok: false, message: 'Choose a valid user and package.' });
  }

  try {
    const credits = await sequelize.transaction(async (transaction) => {
      const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!user) throw Object.assign(new Error('Account not found.'), { status: 404 });

      await PackagePurchase.create(
        {
          userId,
          packageCode: item.code,
          packageName: item.name,
          amount: item.amount,
          smsCredits: item.credits,
          whatsappCredits: item.credits,
          currency: 'TZS',
          status: 'GRANTED',
          source: 'ADMIN',
          reference: makeReference('ADMIN'),
          idempotencyKey: crypto.randomUUID(),
          providerResponse: JSON.stringify({ grantedByAdminId: req.session.adminId }),
          paidAt: new Date(),
        },
        { transaction }
      );
      await user.increment({ smsCredits: item.credits, whatsappCredits: item.credits }, { transaction });
      await user.reload({ transaction });
      return { smsCredits: user.smsCredits, whatsappCredits: user.whatsappCredits };
    });

    return res.json({ ok: true, message: `${item.name} credits granted without payment.`, package: { code: item.code, name: item.name }, ...credits });
  } catch (error) {
    if (error.status === 404) return res.status(404).json({ ok: false, message: error.message });
    throw error;
  }
};

exports.verifyWebhookSignature = verifyWebhookSignature;
