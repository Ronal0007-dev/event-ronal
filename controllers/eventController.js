'use strict';
const fs = require('fs/promises');
const path = require('path');
const crypto = require('node:crypto');
const sharp = require('sharp');
const { Op, fn, col } = require('sequelize');
const { sequelize, User, CardTemplate, Event, Guest } = require('../models');
const { parseLocalEat, formatDateTime, formatEventDayMonth, formatEventYear, formatLocalEatInput } = require('../utils/format');
const { appUrl } = require('../services/cardGeneratorService');
const { deleteEvent: removeEvent, removeCustomBackground } = require('../services/eventDeletionService');
const { BY_KEY, CATEGORY_COLORS, SWATCHES, HEX_RE, renderDesign } = require('../services/templateDesigns');
const { WEDDING_IMAGE_BY_KEY } = require('../services/weddingImageTemplates');
const { startCardJob, isEventBusy: isInvitationEventBusy } = require('./guestController');
const { defaultDesign, valuesForEvent, validateAndUpdates } = require('../services/canvasDesignService');
const CardDesign = require('../public/js/card-design');
const { packages } = require('../services/packageCatalog');
const { sanitizeText } = require('../utils/sanitizeInput');
const { invitedCounts } = require('../services/invitationStatsService');
const { BOOKING_CATEGORIES, parseBookingDetails, formatBookingDetails } = require('../utils/bookingEventDetails');
const { publicEventUrl } = require('../utils/publicEventUrl');
const { startEventTicketJob, isTicketJobRunning, TICKET_DESIGNS } = require('../services/ticketGeneratorService');
const {
  defaultTypographySettings,
  getTypographySettings,
  parseTypographySettings,
} = require('../utils/eventTypography');

const CATEGORY_META = {
  birthday: { label: 'Birthday', sw: 'Siku ya kuzaliwa', blurb: 'Parties, milestones, first birthdays' },
  wedding: { label: 'Wedding', sw: 'Harusi', blurb: 'Ceremony, reception, send-off dinners' },
  anniversary: { label: 'Anniversary', sw: 'Kumbukizi ya ndoa', blurb: 'Silver, ruby, golden — every year counts' },
  engagement: { label: 'Engagement', sw: 'Uchumba', blurb: 'Introductions and engagement parties' },
  'baby-shower': { label: 'Baby shower', sw: 'Baby shower', blurb: 'Welcoming a little one' },
  'bridal-shower': { label: 'Bridal shower', sw: 'Kitchen party', blurb: 'Kitchen parties and bridal gatherings' },
  'retirement-farewell': { label: 'Retirement & farewell', sw: 'Kustaafu & kuaga', blurb: 'Thanking someone for the years' },
  graduation: { label: 'Graduation party', sw: 'Mahafali', blurb: 'Primary school to university' },
  'send-off': { label: 'Send-off', sw: 'Send-off', blurb: 'New journeys, new homes' },
  confirmation: { label: 'Confirmation', sw: 'Kipaimara', blurb: 'Church and faith celebrations' },
  movie: { label: 'Movies', sw: 'Filamu', blurb: 'Screenings, premieres and film nights' },
  'sports-marathon': { label: 'Sports & marathons', sw: 'Michezo na marathoni', blurb: 'Race entries, sports and active events' },
  'comedy-show': { label: 'Comedy shows', sw: 'Vichekesho', blurb: 'Live stand-up and comedy nights' },
  'music-concert': { label: 'Music concerts', sw: 'Tamasha la muziki', blurb: 'Live performances and music festivals' },
  education: { label: 'Educational events', sw: 'Matukio ya elimu', blurb: 'Workshops, seminars and learning events' },
  business: { label: 'Business events', sw: 'Matukio ya biashara', blurb: 'Conferences, networking and business forums' },
};
async function isEventBusy(eventId) {
  return isTicketJobRunning(eventId) || isInvitationEventBusy(eventId);
}
for (const key of Object.keys(CATEGORY_META)) CATEGORY_META[key].color = CATEGORY_COLORS[key];

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && Boolean(url.hostname) && !url.username && !url.password;
  } catch (_) {
    return false;
  }
}

async function validateEventCover(file) {
  const image = sharp(file.path, { limitInputPixels: 40000000, failOn: 'error' });
  const { format } = await image.metadata();
  if (!['jpeg', 'png', 'webp'].includes(format) || `image/${format}` !== file.mimetype) {
    throw new Error('Unsupported event cover format.');
  }
  await image.stats();
}

exports.dashboard = async (req, res) => {
  const [user, events] = await Promise.all([
    User.findByPk(req.session.userId),
    Event.findAll({
      where: { userId: req.session.userId },
      order: [['eventDate', 'DESC']],
    }),
  ]);

  const ids = events.map((e) => e.id);
  const groupCount = (extraWhere = {}) =>
    ids.length
      ? Guest.findAll({
          attributes: ['eventId', [fn('COUNT', col('id')), 'n']],
          where: { eventId: { [Op.in]: ids }, ...extraWhere },
          group: ['eventId'],
          raw: true,
        })
      : [];
  const [totals, attendedRows, invited] = await Promise.all([groupCount(), groupCount({ attendanceStatus: 'ATTENDED' }), invitedCounts(ids)]);
  const countMap = {};
  totals.forEach((r) => (countMap[r.eventId] = { total: Number(r.n), attended: 0 }));
  attendedRows.forEach((r) => {
    if (countMap[r.eventId]) countMap[r.eventId].attended = Number(r.n);
  });

  const accountEmailWarning = req.session?.accountEmailWarning || null;
  if (req.session) delete req.session.accountEmailWarning;
  res.render('dashboard', {
    title: 'Dashboard',
    user,
    accountEmailWarning,
    profileNotice:
      req.query.profile === 'updated'
        ? { type: 'success', message: 'Your profile has been updated.' }
        : req.query.profile === 'invalid-name'
        ? { type: 'danger', message: 'Enter your name using 2–120 characters.' }
        : req.query.profile === 'invalid-phone'
        ? { type: 'danger', message: 'Enter a valid Tanzanian mobile number, or leave the phone field blank.' }
        : null,
    contactNotice: req.query.contact === 'updated' ? 'Invitation contact details saved.' : req.query.contact === 'invalid' ? 'Enter both a name and a valid Tanzanian mobile number, or leave both fields blank.' : null,
    packages,
    categories: Object.entries(CATEGORY_META).map(([key, meta], i) => ({ key, index: String(i + 1).padStart(2, '0'), ...meta })),
    swatches: SWATCHES,
    typographySettings: defaultTypographySettings('general'),
    events: events.map((e) => {
      const meta = CATEGORY_META[e.category];
      if (!meta) console.error(`[events] Event ${e.id} has an invalid category; administrator attention is required.`);
      return {
        id: e.id,
        eventName: e.eventName,
        category: e.category,
        isTicketEvent: Boolean(e.publicBookingToken),
        meta: meta || { label: 'Needs attention', color: '#8a2d21' },
        categoryNeedsAttention: !meta,
        when: formatDateTime(e.eventDate),
        venue: e.venue,
        venueAddress: e.venueAddress || '',
        cover: e.publicBookingToken ? e.bookingDetails?.eventCover : null,
        total: countMap[e.id]?.total || 0,
        attended: countMap[e.id]?.attended || 0,
        invited: invited.get(Number(e.id)) || 0,
      };
    }),
  });
};

exports.listTemplates = async (req, res) => {
  const where = {};
  const category = sanitizeText(req.query.category);
  if (category) {
    if (!CardTemplate.CATEGORIES.includes(category)) {
      return res.status(400).json({ ok: false, message: 'Unknown category.' });
    }
    if (BOOKING_CATEGORIES.has(category)) {
      return res.json({ ok: true, defaultColor: CATEGORY_COLORS[category], templates: [] });
    }
    where.category = category;
  } else {
    where.category = { [Op.notIn]: [...BOOKING_CATEGORIES] };
  }
  const templates = await CardTemplate.findAll({
    where,
    order: [['id', 'ASC']],
    attributes: ['id', 'name', 'category', 'designKey', 'backgroundImageUrl'],
  });
  res.json({
    ok: true,
    defaultColor: CATEGORY_COLORS[category] || null,
    templates: templates.map((t) => ({
      id: t.id,
      name: t.name,
      category: t.category,
      previewUrl: t.backgroundImageUrl,
      dynamic: Boolean(t.designKey && !WEDDING_IMAGE_BY_KEY[t.designKey]), // SVG previews accept ?color=#rrggbb
    })),
  });
};

exports.createEvent = async (req, res) => {
  const body = req.body || {};
  const bgFile = req.files?.customBackground?.[0] || null;
  const logoUpload = req.files?.ticketLogo?.[0] || null;
  const coverUpload = req.files?.eventCover?.[0] || null;
  const uploaded = bgFile ? `/uploads/${bgFile.filename}` : null;
  const removeUploads = async () => {
    await Promise.all([bgFile, logoUpload, coverUpload].filter(Boolean).map(async (file) => {
      try {
        await fs.unlink(file.path);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }));
  };
  const fail = async (status, message) => {
    await removeUploads();
    return res.status(status).json({ ok: false, message });
  };

  const category = sanitizeText(body.category);
  const eventName = sanitizeText(body.eventName);
  const description = sanitizeText(body.description);
  const isBookingEvent = BOOKING_CATEGORIES.has(category);
  const parsedBookingDetails = isBookingEvent ? parseBookingDetails(category, body) : { details: null, error: null };
  const familyDescriptionEn = sanitizeText(body.familyDescriptionEn);
  const familyDescriptionSw = sanitizeText(body.familyDescriptionSw);
  const brideName = sanitizeText(body.brideName);
  const groomName = sanitizeText(body.groomName);
  const graduateName = sanitizeText(body.graduateName);
  const graduationYearValue = sanitizeText(body.graduationYear);
  const graduationYear = graduationYearValue ? Number(graduationYearValue) : null;
  const graduationMessage = sanitizeText(body.graduationMessage);
  const graduationClosing = sanitizeText(body.graduationClosing);
  const hostFamily = sanitizeText(body.hostFamily);
  const receptionDetails = sanitizeText(body.receptionDetails);
  const rsvpDetails = sanitizeText(body.rsvpDetails);
  const venue = sanitizeText(body.venue);
  const venueAddress = sanitizeText(body.venueAddress);
  const mapsLink = sanitizeText(body.mapsLink);
  const eventDate = parseLocalEat(sanitizeText(body.eventDate));
  const accentColor = sanitizeText(body.accentColor).toLowerCase() || CATEGORY_COLORS[category] || '#e4572e';
  const ticketColor = sanitizeText(body.ticketColor).toLowerCase() || '#0f2a1d';
  const ticketDesign = sanitizeText(body.ticketDesign) || 'classic';
  const cardLanguage = sanitizeText(body.cardLanguage);
  const roseCorners = body.roseCorners === 'true' || body.roseCorners === true;
  const templateChoice = sanitizeText(body.templateId);
  const dressCodeEnabled = body.dressCodeEnabled === 'true' || body.dressCodeEnabled === true;
  const dressCodeColor1 = sanitizeText(body.dressCodeColor1).toLowerCase();
  const dressCodeColor2 = sanitizeText(body.dressCodeColor2).toLowerCase();
  const typography = parseTypographySettings(body, defaultTypographySettings(category));

  if (!CardTemplate.CATEGORIES.includes(category)) return fail(422, 'Please choose a valid event category.');
  if (eventName.length < 3 || eventName.length > 160) return fail(422, 'Event name must be 3–160 characters.');
  if (description.length > 2000) return fail(422, 'Event description must be no longer than 2,000 characters.');
  if (parsedBookingDetails.error) return fail(422, parsedBookingDetails.error);
  if (isBookingEvent && (!TICKET_DESIGNS.includes(ticketDesign) || !HEX_RE.test(ticketColor))) {
    return fail(422, 'Choose a valid ticket design and colour.');
  }
  if (isBookingEvent && uploaded) return fail(422, 'Ticket events use a generated ticket design and do not accept invitation backgrounds.');
  if (!isBookingEvent && coverUpload) return fail(422, 'Event covers are only available for ticket events.');
  if (familyDescriptionEn.length > 500 || familyDescriptionSw.length > 500) {
    return fail(422, 'Family invitation wording must be no longer than 500 characters in each language.');
  }
  if ([brideName, groomName].some((name) => name.length > 120) || hostFamily.length > 180 ||
      receptionDetails.length > 255 || rsvpDetails.length > 255) {
    return fail(422, 'Couple names, host, reception, or RSVP details exceed the allowed length.');
  }
  if (graduateName.length > 120 || graduationMessage.length > 255 || graduationClosing.length > 160 ||
      (category === 'graduation' && (!graduateName || !Number.isInteger(graduationYear) || graduationYear < 1900 || graduationYear > 2200))) {
    return fail(422, 'Enter the graduate name and a valid graduation year from 1900 to 2200.');
  }
  if (['wedding', 'engagement'].includes(category) && (!brideName || !groomName)) {
    return fail(422, 'Enter both couple names for this invitation.');
  }
  if (!eventDate) return fail(422, 'Please provide a valid event date and time.');
  if (!isBookingEvent && !HEX_RE.test(accentColor)) return fail(422, 'Pick a valid card colour.');
  if (venue.length < 2 || venue.length > 255 || venueAddress.length > 255) {
    return fail(422, 'Venue must be 2–255 characters and its address no longer than 255 characters.');
  }
  if (mapsLink.length > 500 || (mapsLink && !isHttpUrl(mapsLink))) return fail(422, 'The map link must be a valid HTTP or HTTPS URL no longer than 500 characters.');
  if (!isBookingEvent && !['en', 'sw'].includes(cardLanguage)) return fail(422, 'Choose English or Swahili for the invitation card.');
  if (!isBookingEvent && dressCodeEnabled && (!HEX_RE.test(dressCodeColor1) || !HEX_RE.test(dressCodeColor2))) {
    return fail(422, 'Choose two valid dress-code colours or leave the dress code turned off.');
  }
  if (!isBookingEvent && typography.error) return fail(422, typography.error);

  // Ticket events use a dedicated landscape renderer and don't need invitation templates.
  let template = null;
  if (!isBookingEvent && templateChoice) {
    const templateId = Number(templateChoice);
    if (!Number.isInteger(templateId) || templateId < 1) return fail(422, 'Choose a valid card template.');
    template = await CardTemplate.findOne({ where: { id: templateId, category } });
    if (!template && !uploaded) return fail(422, 'The selected template does not match this category.');
  }
  if (!isBookingEvent && !template) template = await CardTemplate.findOne({ where: { category }, order: [['id', 'ASC']] });
  if (!isBookingEvent && !template && !uploaded) return fail(422, 'No templates are available for this category yet.');

  if (uploaded) {
    // Verify the file really is an image and strip metadata/rotation issues.
    try {
      await sharp(bgFile.path).metadata();
    } catch (_) {
      return fail(422, 'That file is not a valid image.');
    }
  }
  if (logoUpload) {
    if (!isBookingEvent) return fail(422, 'Event logos are only available for ticket events.');
    try {
      await sharp(logoUpload.path).metadata();
    } catch (_) {
      return fail(422, 'The event logo is not a valid image.');
    }
  }
  if (coverUpload) {
    try {
      await validateEventCover(coverUpload);
    } catch (error) {
      return fail(422, 'The event cover must be a valid JPG, PNG or WebP image under 40 megapixels.');
    }
  }

  if (sequelize.getDialect() === 'mysql') {
    let columns;
    try {
      columns = await sequelize.getQueryInterface().describeTable('events');
    } catch (error) {
      console.error('[events] Unable to check the event category schema:', error.message);
      return fail(503, 'We could not create your event right now. Please try again later.');
    }
    const categoryType = String(columns.category?.type || '').toLowerCase();
    if (!categoryType.startsWith('enum(') || !categoryType.includes(`'${category}'`)) {
      console.error(`[events] Database schema does not support category "${category}". Run the event category migration.`);
      return fail(503, 'This event type is temporarily unavailable. Please contact the administrator and try again later.');
    }
  }

  let event;
  try {
    event = await Event.create({
      userId: req.session.userId,
      templateId: template ? template.id : null,
      category,
      publicBookingToken: BOOKING_CATEGORIES.has(category) ? crypto.randomBytes(32).toString('hex') : null,
      eventName,
      description: isBookingEvent ? description || null : null,
      bookingDetails: isBookingEvent ? {
        ...parsedBookingDetails.details,
        ticketDesign,
        ...(logoUpload ? { ticketLogo: `/uploads/${logoUpload.filename}` } : {}),
        ...(coverUpload ? { eventCover: `/uploads/${coverUpload.filename}` } : {}),
      } : null,
      familyDescription: null,
      familyDescriptionEn: familyDescriptionEn || null,
      familyDescriptionSw: familyDescriptionSw || null,
      brideName: brideName || null,
      groomName: groomName || null,
      graduateName: graduateName || null,
      graduationYear: category === 'graduation' ? graduationYear : null,
      graduationMessage: graduationMessage || null,
      graduationClosing: graduationClosing || null,
      hostFamily: hostFamily || null,
      receptionDetails: receptionDetails || null,
      rsvpDetails: rsvpDetails || null,
      eventDate,
      venue,
      venueAddress: venueAddress || null,
      mapsLink: mapsLink || null,
      accentColor: isBookingEvent ? ticketColor : accentColor.toLowerCase(),
      dressCodeColor1: !isBookingEvent && dressCodeEnabled ? dressCodeColor1 : null,
      dressCodeColor2: !isBookingEvent && dressCodeEnabled ? dressCodeColor2 : null,
      cardLanguage: isBookingEvent ? 'en' : cardLanguage,
      roseCorners: !isBookingEvent && roseCorners,
      typographySettings: isBookingEvent ? null : typography.settings,
      customBackgroundUrl: isBookingEvent ? null : uploaded,
      status: 'ACTIVE',
    });
  } catch (error) {
    await removeUploads();
    throw error;
  }

  res.status(201).json({ ok: true, eventId: event.id, redirect: `/events/${event.id}` });
};

exports.showEvent = async (req, res) => {
  const event = req.event;
  if (!Object.hasOwn(CATEGORY_META, event.category)) {
    console.error(`[events] Event ${event.id} has an invalid category; administrator attention is required.`);
    return res.status(409).render('error', {
      title: 'This event needs attention',
      message: 'We are sorry, this event cannot be opened right now. Please contact the administrator for help.',
    });
  }
  if (BOOKING_CATEGORIES.has(event.category)) startEventTicketJob(event.id);
  else startCardJob(event, false);
  const [user, templates] = await Promise.all([
    User.findByPk(event.userId),
    BOOKING_CATEGORIES.has(event.category)
      ? Promise.resolve([])
      : CardTemplate.findAll({
          where: { category: event.category },
          order: [['id', 'ASC']],
          attributes: ['id', 'name', 'designKey', 'backgroundImageUrl'],
        }),
  ]);
  if (!user) {
    return res.status(404).render('error', { errorStatus: 404, title: 'Not found', message: 'The event owner account could not be found.' });
  }
  res.render('event-details', {
    title: event.eventName,
    user,
    adminMode: Boolean(req.session?.adminAuthenticated),
    event: {
      id: event.id,
      eventName: event.eventName,
      description: event.description || '',
      bookingDetails: event.bookingDetails || {},
      bookingDetailsRows: formatBookingDetails(event.category, event.bookingDetails),
      familyDescriptionEn: event.familyDescriptionEn || (
        !event.familyDescriptionEn && !event.familyDescriptionSw && event.cardLanguage === 'en'
          ? event.familyDescription || ''
          : ''
      ),
      familyDescriptionSw: event.familyDescriptionSw || (
        !event.familyDescriptionEn && !event.familyDescriptionSw && event.cardLanguage === 'sw'
          ? event.familyDescription || ''
          : ''
      ),
      brideName: event.brideName || '',
      groomName: event.groomName || '',
      graduateName: event.graduateName || (event.category === 'graduation' ? event.eventName : ''),
      graduationYear: event.graduationYear || (event.category === 'graduation' ? formatEventYear(event.eventDate) : ''),
      graduationMessage: event.graduationMessage || '',
      graduationClosing: event.graduationClosing || '',
      hostFamily: event.hostFamily || '',
      receptionDetails: event.receptionDetails || '',
      rsvpDetails: event.rsvpDetails || '',
      category: event.category,
      bookingToken: event.publicBookingToken,
      bookingUrl: event.publicBookingToken ? publicEventUrl(event) : null,
      meta: CATEGORY_META[event.category],
      when: formatDateTime(event.eventDate),
      eventDateInput: formatLocalEatInput(event.eventDate),
      venue: event.venue,
      venueAddress: event.venueAddress || '',
      mapsLink: event.mapsLink,
      accentColor: event.accentColor,
      dressCodeColor1: event.dressCodeColor1,
      dressCodeColor2: event.dressCodeColor2,
      cardLanguage: event.cardLanguage,
      roseCorners: event.roseCorners,
      typeface: event.typeface || 'editorial',
      textAlignment: event.textAlignment || 'center',
      textScale: event.textScale ?? 100,
      textPosition: event.textPosition ?? 0,
      letterSpacing: event.letterSpacing ?? 0,
      typographySettings: getTypographySettings(event),
      personalLogoUrl: event.personalLogoUrl,
      templateId: event.templateId,
      usesCustomBackground: Boolean(event.customBackgroundUrl),
      usesImageTemplate: Boolean(WEDDING_IMAGE_BY_KEY[event.template?.designKey]),
      background: event.customBackgroundUrl || event.template?.backgroundImageUrl || null,
    },
    templates: templates.map((template, index) => ({
      id: template.id,
      name: template.name,
      imageTemplate: Boolean(WEDDING_IMAGE_BY_KEY[template.designKey]),
      previewUrl: template.designKey
        ? `/template-preview/${template.designKey}?color=${encodeURIComponent(event.accentColor)}`
        : template.backgroundImageUrl,
      selected: template.id === event.templateId || (!event.templateId && index === 0),
    })),
    owner: req.session?.adminAuthenticated ? { fullName: user.fullName, email: user.email } : null,
    swatches: SWATCHES,
    smsProvider: (process.env.SMS_PROVIDER || 'log').toLowerCase(),
    waProvider: (process.env.WHATSAPP_PROVIDER || 'reawap').toLowerCase(),
    baseUrl: appUrl(),
  });
};

exports.showScanner = (req, res) => {
  const event = req.event;
  res.render('scanner', {
    title: `Scanner · ${event.eventName}`,
    layoutMode: 'bare',
    adminMode: Boolean(req.session?.adminAuthenticated),
    event: { id: event.id, eventName: event.eventName, when: formatDateTime(event.eventDate), venue: event.venue },
  });
};

exports.stats = async (req, res) => {
  const eventId = req.event.id;
  const [total, attended, withCards, smsSent, waSent, smsFailed, waFailed] = await Promise.all([
    Guest.count({ where: { eventId } }),
    Guest.count({ where: { eventId, attendanceStatus: 'ATTENDED' } }),
    Guest.count({ where: { eventId, generatedCardUrl: { [Op.ne]: null } } }),
    Guest.count({ where: { eventId, smsStatus: 'SENT' } }),
    Guest.count({ where: { eventId, whatsappStatus: 'SENT' } }),
    Guest.count({ where: { eventId, smsStatus: 'FAILED' } }),
    Guest.count({ where: { eventId, whatsappStatus: 'FAILED' } }),
  ]);
  // Expected headcount: Double cards admit two people
  const [doubles, attendedDoubles] = await Promise.all([
    Guest.count({ where: { eventId, cardType: 'Double' } }),
    Guest.count({ where: { eventId, cardType: 'Double', attendanceStatus: 'ATTENDED' } }),
  ]);
  res.json({
    ok: true,
    stats: {
      total,
      attended,
      remaining: total - attended,
      withCards,
      smsSent,
      waSent,
      smsFailed,
      waFailed,
      expectedPeople: total + doubles,
      arrivedPeople: attended + attendedDoubles,
    },
  });
};

exports.deleteEvent = async (req, res) => {
  if (await isEventBusy(req.event.id)) {
    return res.status(409).json({ ok: false, message: 'Wait for the current card or message job to finish before deleting this event.' });
  }
  await removeEvent(req.event);
  res.json({ ok: true, redirect: req.session?.adminAuthenticated ? '/admin' : '/dashboard' });
};

exports.updateEvent = async (req, res) => {
  const uploadedFiles = Object.values(req.files || {}).flat();
  const removeUploads = async () => {
    await Promise.all(uploadedFiles.map(async (file) => {
      try {
        await fs.unlink(file.path);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }));
  };
  const fail = async (status, message) => {
    await removeUploads();
    return res.status(status).json({ ok: false, message });
  };
  if (await isEventBusy(req.event.id)) {
    await removeUploads();
    return res.status(409).json({ ok: false, message: 'Wait for the current card or message job to finish before editing this event.' });
  }
  const body = req.body || {};
  const backgroundFile = req.files?.customBackground?.[0] || null;
  const logoFile = req.files?.personalLogo?.[0] || null;
  const ticketLogoFile = req.files?.ticketLogo?.[0] || null;
  const coverFile = req.files?.eventCover?.[0] || null;
  const eventName = sanitizeText(body.eventName);
  const familyDescriptionEn = sanitizeText(body.familyDescriptionEn);
  const familyDescriptionSw = sanitizeText(body.familyDescriptionSw);
  const brideName = sanitizeText(body.brideName);
  const groomName = sanitizeText(body.groomName);
  const graduateName = sanitizeText(body.graduateName);
  const graduationYearValue = sanitizeText(body.graduationYear);
  const graduationYear = graduationYearValue ? Number(graduationYearValue) : null;
  const graduationMessage = sanitizeText(body.graduationMessage);
  const graduationClosing = sanitizeText(body.graduationClosing);
  const hostFamily = sanitizeText(body.hostFamily);
  const receptionDetails = sanitizeText(body.receptionDetails);
  const rsvpDetails = sanitizeText(body.rsvpDetails);
  const venue = sanitizeText(body.venue);
  const venueAddress = sanitizeText(body.venueAddress);
  const mapsLink = sanitizeText(body.mapsLink);
  const templateChoice = sanitizeText(body.templateId);
  const eventDateValue = sanitizeText(body.eventDate);
  const eventDate = parseLocalEat(eventDateValue);
  const cardLanguage = sanitizeText(body.cardLanguage);
  const accentColor = sanitizeText(body.accentColor).toLowerCase() || req.event.accentColor;
  const roseCorners = body.roseCorners === true || body.roseCorners === 'true';
  const dressCodeEnabled = body.dressCodeEnabled === true || body.dressCodeEnabled === 'true';
  const dressCodeColor1 = sanitizeText(body.dressCodeColor1).toLowerCase();
  const dressCodeColor2 = sanitizeText(body.dressCodeColor2).toLowerCase();
  const typography = parseTypographySettings(body, getTypographySettings(req.event));
  const typeface = sanitizeText(body.typeface) || req.event.typeface || 'editorial';
  const textAlignment = sanitizeText(body.textAlignment) || req.event.textAlignment || 'center';
  const textScale = body.textScale === undefined ? req.event.textScale ?? 100 : Number(body.textScale);
  const textPosition = body.textPosition === undefined ? req.event.textPosition ?? 0 : Number(body.textPosition);
  const letterSpacing = body.letterSpacing === undefined ? req.event.letterSpacing ?? 0 : Number(body.letterSpacing);
  const removeLogo = body.removePersonalLogo === true || body.removePersonalLogo === 'true';
  const validDateFormat = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(eventDateValue);
  if (eventName.length < 3 || eventName.length > 160) {
    return fail(422, 'Event name must be 3–160 characters.');
  }
  if (familyDescriptionEn.length > 500 || familyDescriptionSw.length > 500) {
    return fail(422, 'Family invitation wording must be no longer than 500 characters in each language.');
  }
  if (brideName.length > 120 || groomName.length > 120 || hostFamily.length > 180 ||
      receptionDetails.length > 255 || rsvpDetails.length > 255) {
    return fail(422, 'Couple names, host, reception, or RSVP details exceed the allowed length.');
  }
  if (graduateName.length > 120 || graduationMessage.length > 255 || graduationClosing.length > 160 ||
      (req.event.category === 'graduation' && (!graduateName || !Number.isInteger(graduationYear) || graduationYear < 1900 || graduationYear > 2200))) {
    return fail(422, 'Enter the graduate name and a valid graduation year from 1900 to 2200.');
  }
  if (['wedding', 'engagement'].includes(req.event.category) && Boolean(brideName) !== Boolean(groomName)) {
    return fail(422, 'Enter both names or leave both couple-name fields blank.');
  }
  if (!validDateFormat || !eventDate || formatLocalEatInput(eventDate) !== eventDateValue) {
    return fail(422, 'Please provide a valid event date and time.');
  }
  if (venue.length < 2 || venue.length > 255 || venueAddress.length > 255) {
    return fail(422, 'Venue must be 2–255 characters and its address no longer than 255 characters.');
  }
  if (mapsLink.length > 500 || (mapsLink && !isHttpUrl(mapsLink))) {
    return fail(422, 'The map link must be a valid HTTP or HTTPS URL no longer than 500 characters.');
  }
  if (BOOKING_CATEGORIES.has(req.event.category)) {
    if (backgroundFile || logoFile) return fail(422, 'Ticket events use a generated ticket design and do not accept invitation artwork.');
    const description = sanitizeText(body.description);
    if (description.length > 2000) return fail(422, 'Event description must be no longer than 2,000 characters.');
    const parsedBookingDetails = parseBookingDetails(req.event.category, body);
    if (parsedBookingDetails.error) return fail(422, parsedBookingDetails.error);
    const ticketDesign = sanitizeText(body.ticketDesign) || req.event.bookingDetails?.ticketDesign || 'classic';
    const ticketColor = sanitizeText(body.ticketColor).toLowerCase() || req.event.accentColor;
    if (!TICKET_DESIGNS.includes(ticketDesign) || !HEX_RE.test(ticketColor)) {
      return fail(422, 'Choose a valid ticket design and colour.');
    }
    if (ticketLogoFile) {
      try {
        await sharp(ticketLogoFile.path).metadata();
      } catch (_) {
        return fail(422, 'The event logo is not a valid image.');
      }
    }
    if (coverFile) {
      try {
        await validateEventCover(coverFile);
      } catch (error) {
        return fail(422, 'The event cover must be a valid JPG, PNG or WebP image under 40 megapixels.');
      }
    }
    const oldTicketLogo = req.event.bookingDetails?.ticketLogo || null;
    const removeTicketLogo = body.removeTicketLogo === true || body.removeTicketLogo === 'true';
    const ticketLogo = ticketLogoFile ? `/uploads/${ticketLogoFile.filename}` : removeTicketLogo ? null : oldTicketLogo;
    const oldCover = req.event.bookingDetails?.eventCover || null;
    const removeCover = body.removeEventCover === true || body.removeEventCover === 'true';
    const eventCover = coverFile ? `/uploads/${coverFile.filename}` : removeCover ? null : oldCover;
    try {
      await req.event.update({
        eventName,
        description: description || null,
        bookingDetails: { ...parsedBookingDetails.details, ticketDesign, ...(ticketLogo ? { ticketLogo } : {}), ...(eventCover ? { eventCover } : {}) },
        accentColor: ticketColor,
        eventDate,
        venue,
        venueAddress: venueAddress || null,
        mapsLink: mapsLink || null,
      });
    } catch (error) {
      await removeUploads();
      throw error;
    }
    if (oldTicketLogo && oldTicketLogo !== ticketLogo) {
      await removeCustomBackground(oldTicketLogo).catch((error) => console.error('[events] old ticket logo cleanup failed:', error.message));
    }
    if (oldCover && oldCover !== eventCover) {
      await removeCustomBackground(oldCover).catch((error) => console.error('[events] old event cover cleanup failed:', error.message));
    }
    startEventTicketJob(req.event.id);
    return res.json({ ok: true, message: 'Event details updated. Issued tickets are being refreshed.' });
  }
  if (coverFile) return fail(422, 'Event covers are only available for ticket events.');
  if (!['en', 'sw'].includes(cardLanguage)) {
    return fail(422, 'Choose English or Swahili for the invitation card.');
  }
  if (!HEX_RE.test(accentColor)) {
    return fail(422, 'Choose a valid card colour.');
  }
  if (dressCodeEnabled && (!HEX_RE.test(dressCodeColor1) || !HEX_RE.test(dressCodeColor2))) {
    return fail(422, 'Choose two valid dress-code colours or leave the dress code turned off.');
  }
  if (typography.error) return fail(422, typography.error);
  if (!['editorial', 'modern', 'classic'].includes(typeface) ||
      !['left', 'center', 'right'].includes(textAlignment) ||
      !Number.isInteger(textScale) || textScale < 85 || textScale > 115 ||
      !Number.isInteger(textPosition) || textPosition < -60 || textPosition > 60 ||
      !Number.isInteger(letterSpacing) || letterSpacing < 0 || letterSpacing > 8) {
    return fail(422, 'Choose valid typography and layout settings.');
  }
  for (const file of uploadedFiles) {
    try {
      await sharp(file.path).metadata();
    } catch (_) {
      return fail(422, 'One of the uploaded files is not a valid image.');
    }
  }
  const keepCustomBackground = Boolean(backgroundFile) || templateChoice === 'custom';
  let template = null;
  if (keepCustomBackground) {
    if (!backgroundFile && !req.event.customBackgroundUrl) {
      return fail(422, 'Upload a background image or choose a card template.');
    }
    template = req.event.templateId
      ? await CardTemplate.findOne({ where: { id: req.event.templateId, category: req.event.category } })
      : null;
  } else {
    const templateId = Number(templateChoice);
    if (!Number.isInteger(templateId) || templateId < 1) {
      return fail(422, 'Choose a card template for this event.');
    }
    template = await CardTemplate.findOne({ where: { id: templateId, category: req.event.category } });
    if (!template) return fail(422, 'Choose a valid card template for this event category.');
  }

  const oldBackgroundUrl = req.event.customBackgroundUrl;
  const oldLogoUrl = req.event.personalLogoUrl;
  const customBackgroundUrl = backgroundFile ? `/uploads/${backgroundFile.filename}` : keepCustomBackground ? oldBackgroundUrl : null;
  const personalLogoUrl = logoFile ? `/uploads/${logoFile.filename}` : removeLogo ? null : oldLogoUrl;
  const templateChanged = (template?.id || null) !== (req.event.templateId || null) ||
    customBackgroundUrl !== oldBackgroundUrl;
  const selectedAccentColor = WEDDING_IMAGE_BY_KEY[template?.designKey] ? req.event.accentColor : accentColor;
  try {
    await req.event.update({
      eventName,
      familyDescription: null,
      familyDescriptionEn: familyDescriptionEn || null,
      familyDescriptionSw: familyDescriptionSw || null,
      brideName: brideName || null,
      groomName: groomName || null,
      graduateName: graduateName || null,
      graduationYear: req.event.category === 'graduation' ? graduationYear : null,
      graduationMessage: graduationMessage || null,
      graduationClosing: graduationClosing || null,
      hostFamily: hostFamily || null,
      receptionDetails: receptionDetails || null,
      rsvpDetails: rsvpDetails || null,
      eventDate,
      venue,
      venueAddress: venueAddress || null,
      mapsLink: mapsLink || null,
      accentColor: selectedAccentColor,
      cardLanguage,
      roseCorners,
      typeface,
      textAlignment,
      textScale,
      textPosition,
      letterSpacing,
      typographySettings: typography.settings,
      canvasDesign: templateChanged ? null : req.event.canvasDesign,
      dressCodeColor1: dressCodeEnabled ? dressCodeColor1 : null,
      dressCodeColor2: dressCodeEnabled ? dressCodeColor2 : null,
      templateId: template?.id || null,
      customBackgroundUrl,
      personalLogoUrl,
    });
  } catch (error) {
    await removeUploads();
    throw error;
  }
  req.event.template = template;
  const replacedBackground = oldBackgroundUrl && oldBackgroundUrl !== customBackgroundUrl;
  const replacedLogo = oldLogoUrl && oldLogoUrl !== personalLogoUrl;
  if (replacedBackground) {
    try {
      await removeCustomBackground(oldBackgroundUrl);
    } catch (error) {
      console.error('[events] replaced custom background cleanup failed:', error.message);
    }
  }
  if (replacedLogo) {
    try {
      await removeCustomBackground(oldLogoUrl);
    } catch (error) {
      console.error('[events] replaced personal logo cleanup failed:', error.message);
    }
  }
  startCardJob(req.event, true);
  return res.json({ ok: true, message: 'Event details updated. Re-creating guest cards…' });
};

/** PATCH /api/events/:id/appearance — change the card colour and re-render every card. */
exports.updateAppearance = async (req, res) => {
  if (BOOKING_CATEGORIES.has(req.event.category)) {
    return res.status(409).json({ ok: false, message: 'Ticket events use a generated ticket design instead of invitation styling.' });
  }
  if (await isEventBusy(req.event.id)) {
    return res.status(409).json({ ok: false, message: 'Wait for the current card or message job to finish before changing the appearance.' });
  }
  const accentColor = sanitizeText(req.body.accentColor).toLowerCase();
  if (!HEX_RE.test(accentColor)) return res.status(422).json({ ok: false, message: 'Pick a valid card colour.' });
  if (WEDDING_IMAGE_BY_KEY[req.event.template?.designKey]) {
    return res.status(422).json({ ok: false, message: 'This image template keeps its original colours.' });
  }
  if (req.event.customBackgroundUrl) {
    return res.status(422).json({ ok: false, message: 'This event uses your own background image, so the colour setting does not apply.' });
  }
  if (req.event.canvasDesign) {
    return res.status(422).json({ ok: false, message: 'Change colours in the card design studio or restore the original template first.' });
  }
  await req.event.update({ accentColor });
  startCardJob(req.event, true);
  res.json({ ok: true, message: 'Colour updated. Re-creating all cards…' });
};

exports.getCanvasDesign = async (req, res) => {
  let event = req.event;
  if (BOOKING_CATEGORIES.has(event.category)) {
    return res.status(409).json({ ok: false, message: 'Ticket events do not have invitation card designs.' });
  }
  if (WEDDING_IMAGE_BY_KEY[event.template?.designKey]) {
    return res.status(409).json({ ok: false, message: 'This template keeps its original artwork. Edit the event to change its details.' });
  }
  const designKey = event.template?.designKey || (event.category === 'anniversary' ? 'anniversary-05-gilded-lilies' :
    event.category === 'baby-shower' ? 'baby-shower-05-sage-nursery' :
      event.category === 'birthday' ? 'birthday-05-burgundy-envelope' :
        event.category === 'bridal-shower' ? 'bridal-shower-05-petal-watercolour' :
          event.category === 'confirmation' ? 'confirmation-05-crimson-dove' :
            event.category === 'retirement-farewell' ? 'retirement-farewell-05-editorial' : '');
  if (!event.canvasDesign && !event.customBackgroundUrl && (BY_KEY[designKey]?.anniversaryLayout || BY_KEY[designKey]?.babyShowerLayout || BY_KEY[designKey]?.birthdayLayout || BY_KEY[designKey]?.bridalShowerLayout || BY_KEY[designKey]?.confirmationLayout || BY_KEY[designKey]?.retirementLayout)) {
    const owner = await User.findByPk(event.userId, { attributes: ['invitationContactName', 'invitationContactPhone'] });
    if (!owner) throw new Error(`Account ${event.userId} was not found while loading the invitation design.`);
    event = { ...event.get({ plain: true }), invitationContactName: owner.invitationContactName, invitationContactPhone: owner.invitationContactPhone };
  }
  const design = event.canvasDesign || defaultDesign(event);
  if (!CardDesign.validate(design)) throw new Error('Saved canvas design is invalid.');
  const values = valuesForEvent(req.event);
  res.json({ ok: true, values, design: { ...design, elements: design.elements.map((element) =>
    element.binding ? { ...element, text: values[element.binding] } : element) } });
};

exports.saveCanvasDesign = async (req, res) => {
  if (BOOKING_CATEGORIES.has(req.event.category)) {
    return res.status(409).json({ ok: false, message: 'Ticket events do not have invitation card designs.' });
  }
  if (WEDDING_IMAGE_BY_KEY[req.event.template?.designKey]) {
    return res.status(409).json({ ok: false, message: 'This template keeps its original artwork. Edit the event to change its details.' });
  }
  if (await isEventBusy(req.event.id)) {
    return res.status(409).json({ ok: false, message: 'Wait for the current card or message job to finish before saving.' });
  }
  const { design } = req.body || {};
  const result = validateAndUpdates(design);
  if (result.error) return res.status(422).json({ ok: false, message: result.error });
  const bride = result.updates.brideName === undefined ? req.event.brideName : result.updates.brideName;
  const groom = result.updates.groomName === undefined ? req.event.groomName : result.updates.groomName;
  const graduate = result.updates.graduateName === undefined ? req.event.graduateName : result.updates.graduateName;
  if (['wedding', 'engagement'].includes(req.event.category) && Boolean(bride) !== Boolean(groom)) {
    return res.status(422).json({ ok: false, message: 'Enter both partner names or leave both blank.' });
  }
  if (req.event.category === 'graduation' && !graduate) {
    return res.status(422).json({ ok: false, message: 'Enter the graduate name.' });
  }
  await req.event.update({ ...result.updates, canvasDesign: design });
  startCardJob(req.event, true);
  return res.json({ ok: true, message: 'Design saved. Guest cards are being recreated.' });
};

exports.deleteCanvasDesign = async (req, res) => {
  if (BOOKING_CATEGORIES.has(req.event.category)) {
    return res.status(409).json({ ok: false, message: 'Ticket events do not have invitation card designs.' });
  }
  if (await isEventBusy(req.event.id)) {
    return res.status(409).json({ ok: false, message: 'Wait for the current card or message job to finish before restoring the template.' });
  }
  await req.event.update({ canvasDesign: null });
  startCardJob(req.event, true);
  return res.json({ ok: true, message: 'Original template restored. Guest cards are being recreated.' });
};

/** GET /template-preview/:key?color=#rrggbb — public SVG thumbnail of a design in a given colour. */
exports.previewDesign = (req, res) => {
  const key = sanitizeText(req.params.key);
  const imageDesign = WEDDING_IMAGE_BY_KEY[key];
  if (imageDesign) {
    res.set({ 'Cache-Control': 'public, max-age=300' });
    return res.sendFile(path.join(__dirname, '..', 'public', 'templates', imageDesign.imageFile));
  }
  const design = BY_KEY[key];
  if (!design) return res.status(404).type('text/plain').send('Unknown design');
  const requestedColor = sanitizeText(req.query.color);
  const color = HEX_RE.test(requestedColor) ? requestedColor : CATEGORY_COLORS[design.category];
  const { svg } = renderDesign(design.key, color, { preview: req.query.background !== '1' });
  res.set({ 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
  res.send(svg);
};

/** GET / — public landing page. */
function publicEventCard(event) {
  return {
    name: event.eventName,
    category: CATEGORY_META[event.category].label,
    categoryKey: event.category,
    date: formatDateTime(event.eventDate),
    dateBadge: formatEventDayMonth(event.eventDate),
    dateTime: event.eventDate ? new Date(event.eventDate).toISOString() : null,
    venue: event.venue,
    address: event.venueAddress,
    cover: event.bookingDetails?.eventCover || null,
    url: publicEventUrl(event),
  };
}

const publicEventWhere = () => ({
  status: 'ACTIVE',
  category: { [Op.in]: [...BOOKING_CATEGORIES] },
  publicBookingToken: { [Op.ne]: null },
});
const publicEventAttributes = ['id', 'eventName', 'category', 'eventDate', 'venue', 'venueAddress', 'bookingDetails', 'publicBookingToken'];

exports.landing = async (req, res) => {
  const latest = await Event.findAll({
    where: publicEventWhere(),
    attributes: publicEventAttributes,
    order: [['createdAt', 'DESC'], ['id', 'DESC']],
    limit: 5,
  });
  res.render('landing', {
    title: 'Digital invitations for every occasion',
    layoutMode: 'landing',
    categories: Object.entries(CATEGORY_META).map(([key, meta], i) => ({ key, index: String(i + 1).padStart(2, '0'), isTicket: BOOKING_CATEGORIES.has(key), ...meta })),
    isLoggedIn: Boolean(req.session?.userId),
    latestEvents: latest.map(publicEventCard),
  });
};

exports.discover = async (req, res) => {
  const filter = ['latest', 'upcoming', 'past'].includes(req.query.filter) ? req.query.filter : 'latest';
  const requestedPage = Number(req.query.page);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, 10000) : 1;
  const pageSize = 12;
  const where = publicEventWhere();
  if (filter === 'upcoming') where.eventDate = { [Op.gte]: new Date() };
  if (filter === 'past') where.eventDate = { [Op.lt]: new Date() };
  const order = filter === 'latest' ? [['createdAt', 'DESC'], ['id', 'DESC']]
    : [['eventDate', filter === 'upcoming' ? 'ASC' : 'DESC'], ['id', 'DESC']];
  const result = await Event.findAndCountAll({
    where, attributes: publicEventAttributes, order, limit: pageSize, offset: (page - 1) * pageSize,
  });
  const pages = Math.max(1, Math.ceil(result.count / pageSize));
  if (page > pages) return res.redirect(`/discover?filter=${filter}&page=${pages}`);
  res.render('discover', {
    title: 'Discover events',
    filter,
    events: result.rows.map(publicEventCard),
    page,
    pages,
  });
};
