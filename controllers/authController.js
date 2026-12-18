'use strict';
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { Op } = require('sequelize');
const { sequelize, User, PasswordReset } = require('../models');
const { normalizeTzPhone } = require('../utils/phone');
const { getSmtpConfig, verifySmtpConnection, sendPasswordResetEmail } = require('../services/passwordResetEmailService');
const accountEmail = require('../services/accountEmailService');
const { sanitizeText, sanitizeEmail } = require('../utils/sanitizeInput');
const { appUrl } = require('../services/cardGeneratorService');

const FREE_SMS = 2;
const FREE_WA = 2;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const EMAIL_CONFIRMATION_TTL_MS = 24 * 60 * 60 * 1000;
const LOGIN_LOCK_MS = 5 * 60 * 1000;
const MAX_FAILED_LOGINS = 5;

function loginLock(user) {
  if (user.loginPermanentlyLocked) return { permanent: true };
  const until = user.loginLockedUntil && new Date(user.loginLockedUntil).getTime();
  return until > Date.now() ? { permanent: false, until } : null;
}

function renderLoginLock(res, email, lock, warning = '') {
  return res.status(lock.permanent ? 403 : 429).render('login', {
    authMode: 'login', title: 'Sign in', email,
    error: (lock.permanent
      ? 'This account is locked. Contact an administrator to unlock it.'
      : 'Too many incorrect passwords. Try again after the countdown.') + warning,
    lockUntil: lock.until || null,
  });
}

async function notifySecurityLock(user, permanent) {
  const recipients = user.emailVerified ? ['user', 'admin'] : ['admin'];
  let failed = false;
  for (const recipient of recipients) {
    try {
      await accountEmail.sendSecurityNotification(user, permanent, recipient);
    } catch (error) {
      failed = true;
      logAccountEmailFailure(`Security notification to ${recipient}`, error);
    }
  }
  return failed ? ' A security notification could not be sent; contact support.' : '';
}

function emailConfirmation() {
  const token = crypto.randomBytes(32).toString('base64url');
  return {
    token,
    tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
    expiresAt: new Date(Date.now() + EMAIL_CONFIRMATION_TTL_MS),
  };
}

function confirmationWhere(token) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return {
    emailVerified: false,
    emailVerificationTokenHash: crypto.createHash('sha256').update(token).digest('hex'),
    emailVerificationExpiresAt: { [Op.gt]: new Date() },
  };
}

async function notifyRegistration(user) {
  if (!user.registrationNoticePending) return;
  await accountEmail.sendRegistrationNotification(user);
  await user.update({ registrationNoticePending: false });
}

function logAccountEmailFailure(kind, error) {
  console.error(`[auth] ${kind} email failed (code=${error.code || 'unknown'}, command=${error.command || 'unknown'}).`);
}

async function completeUserSignIn(req, res, user, method) {
  await new Promise((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
  req.session.userId = user.id;
  req.session.authVersion = Number(user.authVersion || 0);
  await new Promise((resolve, reject) => req.session.save((error) => error ? reject(error) : resolve()));
  const warnings = [];
  try {
    await notifyRegistration(user);
  } catch (error) {
    logAccountEmailFailure('Registration notification', error);
    warnings.push('The registration notification could not be sent to the site owner.');
  }
  try {
    await accountEmail.sendSignInNotification(user, method);
  } catch (error) {
    logAccountEmailFailure('Sign-in notification', error);
    warnings.push('Your sign-in notification email could not be sent.');
  }
  if (warnings.length) {
    req.session.accountEmailWarning = `${warnings.join(' ')} Please contact support if the problem continues.`;
    await new Promise((resolve, reject) => req.session.save((error) => error ? reject(error) : resolve()));
  }
  return res.redirect('/dashboard');
}

exports.showLogin = (req, res) =>
  res.render('login', {
    authMode: 'login',
    title: 'Sign in',
    error: null,
    email: '',
    success: req.query.reset === '1' ? 'Your password has been reset. Sign in with your new password.' : null,
    googleError: req.query.google === 'failed' ? 'Google sign-in could not be completed. Please try again or use your password.' : null,
  });
exports.showRegister = (req, res) => res.render('register', { authMode: 'register', title: 'Create account', error: null, form: {} });

exports.showForgotPassword = (req, res) =>
  res.render('forgot-password', { title: 'Reset your password', error: null, success: null, email: '' });

exports.requestPasswordReset = async (req, res) => {
  const email = sanitizeEmail(req.body.email);
  const renderForm = (status, error, success) =>
    res.status(status).render('forgot-password', { title: 'Reset your password', error, success, email });
  if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 160) {
    return renderForm(422, 'Enter a valid email address.', null);
  }
  if (!getSmtpConfig()) {
    return renderForm(
      503,
      'Password reset is temporarily unavailable because email delivery is not configured. Please contact support.',
      null
    );
  }
  try {
    await verifySmtpConnection();
  } catch (error) {
    console.error(`[auth] Password reset email service unavailable (code=${error.code || 'unknown'}, command=${error.command || 'unknown'}).`);
    return renderForm(
      503,
      'Email delivery is temporarily unavailable. Please try again later or contact support.',
      null
    );
  }

  await PasswordReset.destroy({ where: { expiresAt: { [Op.lte]: new Date() } } });
  const user = await User.findOne({ where: { email } });
  if (user) {
    await PasswordReset.destroy({ where: { userId: user.id } });
    const token = crypto.randomBytes(32).toString('base64url');
    const reset = await PasswordReset.create({
      userId: user.id,
      tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
    });
    try {
      await sendPasswordResetEmail(user, token);
    } catch (error) {
      await reset.destroy();
      console.error(`[auth] Password reset email delivery failed (code=${error.code || 'unknown'}, command=${error.command || 'unknown'}).`);
      return renderForm(
        503,
        'Email delivery is temporarily unavailable. Please try again later or contact support.',
        null
      );
    }
  }

  return renderForm(
    200,
    null,
    'If an account exists for that email, a password reset link has been sent. Check your inbox.'
  );
};

exports.showResetPassword = async (req, res) => {
  const token = sanitizeText(req.query.token);
  const reset = /^[A-Za-z0-9_-]{43}$/.test(token)
    ? await PasswordReset.findOne({
        where: {
          tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
          expiresAt: { [Op.gt]: new Date() },
        },
      })
    : null;
  return res.status(reset ? 200 : 400).render('reset-password', {
    title: 'Choose a new password',
    token: reset ? token : '',
    error: reset ? null : 'This password reset link is invalid or has expired. Request a new link to continue.',
  });
};

exports.resetPassword = async (req, res) => {
  const token = sanitizeText(req.body.token);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const confirmation = typeof req.body.confirmPassword === 'string' ? req.body.confirmPassword : '';
  const renderInvalid = (error) =>
    res.status(400).render('reset-password', { title: 'Choose a new password', token: '', error });

  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return renderInvalid('This password reset link is invalid or has expired. Request a new link to continue.');
  if (password.length < 8) {
    return res.status(422).render('reset-password', {
      title: 'Choose a new password',
      token,
      error: 'Your password must be at least 8 characters.',
    });
  }
  if (password !== confirmation) {
    return res.status(422).render('reset-password', {
      title: 'Choose a new password',
      token,
      error: 'The passwords do not match.',
    });
  }

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const passwordHash = await bcrypt.hash(password, 12);
  const changed = await sequelize.transaction(async (transaction) => {
    const reset = await PasswordReset.findOne({
      where: { tokenHash, expiresAt: { [Op.gt]: new Date() } },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!reset) return false;
    await User.update({ passwordHash }, { where: { id: reset.userId }, transaction });
    await PasswordReset.destroy({ where: { userId: reset.userId }, transaction });
    return true;
  });

  if (!changed) return renderInvalid('This password reset link is invalid or has expired. Request a new link to continue.');
  return res.redirect('/login?reset=1');
};

exports.register = async (req, res) => {
  const fullName = sanitizeText(req.body.fullName);
  const email = sanitizeEmail(req.body.email);
  const phone = sanitizeText(req.body.phone);
  const invitationContactName = sanitizeText(req.body.invitationContactName);
  const invitationContactPhone = sanitizeText(req.body.invitationContactPhone);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const form = { fullName, email, phone, invitationContactName, invitationContactPhone };
  const fail = (error) => res.status(422).render('register', { authMode: 'register', title: 'Create account', error, form });

  if (form.fullName.length < 2 || form.fullName.length > 120) return fail('Please enter your full name (2–120 characters).');
  if (form.email.length > 160 || !/^\S+@\S+\.\S+$/.test(form.email)) return fail('Please enter a valid email address.');
  if (password.length < 8) return fail('Password must be at least 8 characters.');
  const normalizedPhone = form.phone ? normalizeTzPhone(form.phone) : null;
  if (form.phone && !normalizedPhone) return fail('Phone number is not a valid Tanzanian mobile number.');
  if (Boolean(form.invitationContactName) !== Boolean(form.invitationContactPhone)) {
    return fail('Enter both invitation contact name and phone, or leave both blank.');
  }
  if (form.invitationContactName && (form.invitationContactName.length < 2 || form.invitationContactName.length > 120)) {
    return fail('Invitation contact name must be 2–120 characters.');
  }
  const normalizedInvitationPhone = form.invitationContactPhone ? normalizeTzPhone(form.invitationContactPhone) : null;
  if (form.invitationContactPhone && !normalizedInvitationPhone) {
    return fail('Invitation contact phone must be a valid Tanzanian mobile number.');
  }
  if (await User.findOne({ where: { email: form.email } })) return fail('An account with that email already exists.');
  if (!getSmtpConfig()) {
    return res.status(503).render('register', { authMode: 'register', title: 'Create account', error: 'Account confirmation email is temporarily unavailable. Please try again later.', form });
  }

  const confirmation = emailConfirmation();
  let user;
  try {
    user = await User.create({
      fullName: form.fullName,
      email: form.email,
      phone: normalizedPhone,
      invitationContactName: form.invitationContactName || null,
      invitationContactPhone: normalizedInvitationPhone,
      passwordHash: await bcrypt.hash(password, 12),
      emailVerified: false,
      emailVerificationTokenHash: confirmation.tokenHash,
      emailVerificationExpiresAt: confirmation.expiresAt,
      registrationNoticePending: true,
      smsCredits: FREE_SMS,
      whatsappCredits: FREE_WA,
      signupMethod: 'PASSWORD',
      lastSignInMethod: 'PASSWORD',
    });
  } catch (error) {
    if (error.name === 'SequelizeUniqueConstraintError' && error.fields?.email) {
      return fail('An account with that email already exists.');
    }
    throw error;
  }

  try {
    await accountEmail.sendConfirmationEmail(user, confirmation.token);
  } catch (error) {
    logAccountEmailFailure('Account confirmation', error);
    return res.status(503).render('register', {
      authMode: 'register', title: 'Create account',
      error: 'Your account was created, but the confirmation email could not be sent. Request another confirmation link below.',
      form,
    });
  }
  return res.render('confirmation-sent', { title: 'Check your email', email: user.email });
};

exports.showResendConfirmation = (_req, res) =>
  res.render('resend-confirmation', { title: 'Resend confirmation', email: '', error: null, success: null });

exports.resendConfirmation = async (req, res) => {
  const email = sanitizeEmail(req.body.email);
  const render = (status, error, success) =>
    res.status(status).render('resend-confirmation', { title: 'Resend confirmation', email, error, success });
  if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 160) return render(422, 'Enter a valid email address.', null);
  if (!getSmtpConfig()) return render(503, 'Account confirmation email is temporarily unavailable. Please try again later.', null);
  const user = await User.findOne({ where: { email, emailVerified: false } });
  if (user) {
    const confirmation = emailConfirmation();
    await user.update({ emailVerificationTokenHash: confirmation.tokenHash, emailVerificationExpiresAt: confirmation.expiresAt });
    try {
      await accountEmail.sendConfirmationEmail(user, confirmation.token);
    } catch (error) {
      logAccountEmailFailure('Account confirmation', error);
      return render(503, 'The confirmation email could not be sent. Please try again later.', null);
    }
  }
  return render(200, null, 'If an unconfirmed account exists for that email, a confirmation link has been sent.');
};

exports.showConfirmEmail = async (req, res) => {
  const token = sanitizeText(req.query.token);
  const where = confirmationWhere(token);
  const user = where ? await User.findOne({ where }) : null;
  return res.status(user ? 200 : 400).render('confirm-email', {
    title: 'Confirm your account', token: user ? token : '', success: false, warning: null,
    error: user ? null : 'This confirmation link is invalid or has expired. Request a new link.',
  });
};

exports.confirmEmail = async (req, res) => {
  const token = sanitizeText(req.body.token);
  const where = confirmationWhere(token);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const confirmation = typeof req.body.confirmPassword === 'string' ? req.body.confirmPassword : '';
  const render = (status, error, validToken = token) => res.status(status).render('confirm-email', {
    title: 'Confirm your account', token: validToken, success: false, warning: null, error,
  });
  if (!where) return render(400, 'This confirmation link is invalid or has expired. Request a new link.', '');
  if (password.length < 8) return render(422, 'Your password must be at least 8 characters.');
  if (password !== confirmation) return render(422, 'The passwords do not match.');
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await sequelize.transaction(async (transaction) => {
    const account = await User.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
    if (!account) return null;
    await account.update({
      passwordHash, emailVerified: true, emailVerificationTokenHash: null, emailVerificationExpiresAt: null,
    }, { transaction });
    return account;
  });
  if (!user) return render(400, 'This confirmation link is invalid or has expired. Request a new link.', '');
  let warning = null;
  try {
    await notifyRegistration(user);
  } catch (error) {
    logAccountEmailFailure('Registration notification', error);
    warning = 'Your account is confirmed, but the registration notification could not be sent to the site owner. It will be retried when you sign in.';
  }
  return res.render('confirm-email', { title: 'Account confirmed', token: '', success: true, warning, error: null });
};

exports.updateInvitationContact = async (req, res) => {
  const invitationContactName = sanitizeText(req.body.invitationContactName);
  const invitationContactPhone = sanitizeText(req.body.invitationContactPhone);
  if (Boolean(invitationContactName) !== Boolean(invitationContactPhone)) {
    return res.redirect('/dashboard?contact=invalid');
  }
  if (invitationContactName && (invitationContactName.length < 2 || invitationContactName.length > 120)) {
    return res.redirect('/dashboard?contact=invalid');
  }
  const normalizedPhone = invitationContactPhone ? normalizeTzPhone(invitationContactPhone) : null;
  if (invitationContactPhone && !normalizedPhone) return res.redirect('/dashboard?contact=invalid');

  const user = await User.findByPk(req.session.userId);
  if (!user) return res.status(404).render('error', { errorStatus: 404, title: 'Account not found', message: 'Your account could not be found.' });
  await user.update({
    invitationContactName: invitationContactName || null,
    invitationContactPhone: normalizedPhone,
  });
  return res.redirect('/dashboard?contact=updated');
};

exports.updateProfile = async (req, res) => {
  const fullName = sanitizeText(req.body.fullName);
  const phone = sanitizeText(req.body.phone);
  if (fullName.length < 2 || fullName.length > 120) {
    return res.redirect('/dashboard?profile=invalid-name');
  }
  const normalizedPhone = phone ? normalizeTzPhone(phone) : null;
  if (phone && !normalizedPhone) return res.redirect('/dashboard?profile=invalid-phone');

  const user = await User.findByPk(req.session.userId);
  if (!user) {
    return res.status(404).render('error', { errorStatus: 404, title: 'Account not found', message: 'Your account could not be found.' });
  }
  await user.update({ fullName, phone: normalizedPhone });
  return res.redirect('/dashboard?profile=updated');
};

exports.login = async (req, res) => {
  const email = sanitizeEmail(req.body.email);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const result = await sequelize.transaction(async (transaction) => {
    const user = email ? await User.findOne({ where: { email }, transaction, lock: transaction.LOCK.UPDATE }) : null;
    if (!user) {
      await bcrypt.compare(password, '$2b$12$KV0foB587eG2IQO7k62Y7.2SwmT1tT7zni3/OTb0h.rhYjZ0VNy0y');
      return { user: null };
    }
    const lock = loginLock(user);
    if (lock) return { user, lock };
    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      if (user.loginLockedUntil) {
        await user.update({
          loginPermanentlyLocked: true,
          loginLockedUntil: null,
          authVersion: Number(user.authVersion || 0) + 1,
        }, { transaction });
        return { user, lock: { permanent: true }, notify: true };
      }
      const failures = Number(user.failedLoginCount || 0) + 1;
      const until = failures >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOGIN_LOCK_MS) : null;
      await user.update({ failedLoginCount: failures, loginLockedUntil: until }, { transaction });
      return until ? { user, lock: { permanent: false, until: until.getTime() }, notify: true } : { user, valid: false };
    }
    if (!user.emailVerified) return { user, unverified: true };
    await user.update({ failedLoginCount: 0, loginLockedUntil: null, lastSignInMethod: 'PASSWORD' }, { transaction });
    return { user, valid: true };
  });
  if (result.lock) {
    const warning = result.notify ? await notifySecurityLock(result.user, result.lock.permanent) : '';
    return renderLoginLock(res, email, result.lock, warning);
  }
  if (!result.user || !result.valid && !result.unverified) {
    return res.status(401).render('login', { authMode: 'login', title: 'Sign in', error: 'Incorrect email or password.', email });
  }
  if (result.unverified) {
    return res.status(403).render('login', {
      authMode: 'login', title: 'Sign in', email,
      error: 'Confirm your email before signing in. Request a new confirmation link if needed.',
    });
  }
  return completeUserSignIn(req, res, result.user, 'PASSWORD');
};

function googleConfig() {
  const clientId = String(process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    callbackUrl: String(process.env.GOOGLE_CALLBACK_URL || `${appUrl()}/auth/google/callback`).trim(),
  };
}

exports.googleAuthEnabled = () => Boolean(googleConfig());

exports.startGoogleAuth = async (req, res) => {
  const config = googleConfig();
  if (!config) return res.redirect('/login?google=failed');

  const state = crypto.randomBytes(32).toString('base64url');
  req.session.googleOAuthState = state;
  await new Promise((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));
  const query = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.callbackUrl,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${query}`);
};

exports.googleAuthCallback = async (req, res) => {
  const config = googleConfig();
  const expectedState = req.session.googleOAuthState;
  delete req.session.googleOAuthState;

  const receivedState = sanitizeText(req.query.state);
  const stateMatches =
    typeof expectedState === 'string' &&
    receivedState.length === expectedState.length &&
    crypto.timingSafeEqual(Buffer.from(receivedState), Buffer.from(expectedState));
  if (!config || !stateMatches || !req.query.code || req.query.error) return res.redirect('/login?google=failed');

  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      code: sanitizeText(req.query.code),
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.callbackUrl,
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!tokenResponse.ok) {
    console.error(`[auth] Google token exchange failed (HTTP ${tokenResponse.status}).`);
    return res.redirect('/login?google=failed');
  }
  const tokenData = await tokenResponse.json();
  if (typeof tokenData.access_token !== 'string') return res.redirect('/login?google=failed');

  const profileResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!profileResponse.ok) {
    console.error(`[auth] Google user-info lookup failed (HTTP ${profileResponse.status}).`);
    return res.redirect('/login?google=failed');
  }

  const profile = await profileResponse.json();
  const googleId = sanitizeText(profile.sub);
  const email = sanitizeEmail(profile.email);
  const fullName = sanitizeText(profile.name);
  if (!googleId || googleId.length > 80 || profile.email_verified !== true || !/^\S+@\S+\.\S+$/.test(email) || email.length > 160 || fullName.length < 2) {
    console.error('[auth] Google returned an incomplete or unverified account profile.');
    return res.redirect('/login?google=failed');
  }

  const result = await sequelize.transaction(async (transaction) => {
    let user = await User.findOne({ where: { googleId }, transaction, lock: transaction.LOCK.UPDATE });
    if (!user) {
      user = await User.findOne({ where: { email }, transaction, lock: transaction.LOCK.UPDATE });
      if (user && user.googleId && user.googleId !== googleId) return { conflict: true };
    }
    if (user) {
      const lock = loginLock(user);
      if (lock) return { user, lock };
      const updates = { googleId, lastSignInMethod: 'GOOGLE', failedLoginCount: 0, loginLockedUntil: null };
      if (!user.emailVerified) {
        updates.emailVerified = true;
        updates.emailVerificationTokenHash = null;
        updates.emailVerificationExpiresAt = null;
        updates.passwordHash = await bcrypt.hash(crypto.randomBytes(48).toString('base64url'), 12);
      }
      await user.update(updates, { transaction });
    } else {
      user = await User.create({
        fullName: fullName.slice(0, 120), email, phone: null,
        passwordHash: await bcrypt.hash(crypto.randomBytes(48).toString('base64url'), 12),
        googleId, signupMethod: 'GOOGLE', lastSignInMethod: 'GOOGLE',
        emailVerified: true, registrationNoticePending: true, smsCredits: FREE_SMS, whatsappCredits: FREE_WA,
      }, { transaction });
    }
    return { user };
  });
  if (result.conflict) return res.redirect('/login?google=failed');
  if (result.lock) return renderLoginLock(res, email, result.lock);
  return completeUserSignIn(req, res, result.user, 'GOOGLE');
};

exports.logout = (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('sid');
    res.redirect('/');
  });
};
