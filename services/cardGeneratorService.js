'use strict';
const crypto = require('crypto');
const path = require('path');
const fs = require('fs/promises');
const sharp = require('sharp');
const QRCode = require('qrcode');
const {
  renderDesign,
  DESIGNS
} = require('./templateDesigns');
const {
  WEDDING_IMAGE_BY_KEY
} = require('./weddingImageTemplates');
const objectStorage = require('./objectStorageService');
const {
  measureScriptText,
  scriptTextPath
} = require('./scriptTypography');
const {
  getTypographySettings
} = require('../utils/eventTypography');
const {
  formatEventYear
} = require('../utils/format');
const CardDesign = require('../public/js/card-design');
const {
  anniversaryDesign,
  babyShowerDesign,
  birthdayDesign,
  bridalShowerDesign,
  confirmationDesign,
  retirementDesign,
  valuesForEvent
} = require('./canvasDesignService');
const cardVersion = () => 'v32';

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const OUTPUT_DIR = path.join(PUBLIC_DIR, 'generated-cards');

// Card canvas (portrait). Templates are authored at this size; any other image is cover-cropped.
const CARD_W = 1080;
const CARD_H = 1500;
const QR_SIZE = 260;
const CARD_EXPORT_SCALE = 2;
const EXPORT_W = CARD_W * CARD_EXPORT_SCALE;
const EXPORT_H = CARD_H * CARD_EXPORT_SCALE;
const BRAND_LOGO_WIDTH = 160;
const BRAND_LOGO_HEIGHT = 60;
const QR_BRAND_GAP = 32;
const QR_BRAND_GROUP_WIDTH = QR_SIZE + QR_BRAND_GAP + BRAND_LOGO_WIDTH;
const QR_BRAND_GROUP_LEFT = Math.round((CARD_W - QR_BRAND_GROUP_WIDTH) / 2);
const FONT = "'DejaVu Sans', 'Segoe UI', Arial, Helvetica, sans-serif";
const CARD_HONORIFICS = new Set(['Mr', 'Ms', 'Dr.', 'Prof.', 'Mr&Mrs']);
const guestDisplayName = (guest) => [CARD_HONORIFICS.has(guest.honorific) ? guest.honorific : '', String(guest.guestName || '').trim()].filter(Boolean).join(' ');
const EVENT_TITLE_LABELS = {
  birthday: {
    en: 'Birthday',
    sw: 'Siku ya Kuzaliwa'
  },
  wedding: {
    en: 'Wedding',
    sw: 'Harusi'
  },
  anniversary: {
    en: 'Anniversary',
    sw: 'Kumbukizi'
  },
  engagement: {
    en: 'Engagement',
    sw: 'Uchumba'
  },
  'baby-shower': {
    en: 'Baby Shower',
    sw: 'Baby Shower'
  },
  'bridal-shower': {
    en: 'Bridal Shower',
    sw: 'Kitchen Party'
  },
  'retirement-farewell': {
    en: 'Retirement & Farewell',
    sw: 'Kustaafu na Kuaga'
  },
  graduation: {
    en: 'Graduation',
    sw: 'Mahafali'
  },
  'send-off': {
    en: 'Send-off',
    sw: 'Send-off'
  },
  confirmation: {
    en: 'Confirmation',
    sw: 'Kipaimara'
  },
  movie: {
    en: 'Movie Screening',
    sw: 'Filamu'
  },
  'sports-marathon': {
    en: 'Sports & Marathon',
    sw: 'Michezo na Marathoni'
  },
  'comedy-show': {
    en: 'Comedy Show',
    sw: 'Kipindi cha Vichekesho'
  },
  'music-concert': {
    en: 'Music Concert',
    sw: 'Tamasha la Muziki'
  },
};

function roseCorner(x, y, rotation = 0) {
  return `<g transform="translate(${x} ${y}) rotate(${rotation})">
    <path d="M8 104C24 79 42 57 70 35" fill="none" stroke="#375534" stroke-width="5" stroke-linecap="round"/>
    <path d="M27 81C7 80 2 65 4 54c15 1 27 9 23 27zm21-24c1-19 14-27 28-26-1 15-10 27-28 26z" fill="#527a48"/>
    <path d="M65 39c-7-10-4-24 6-31 13 8 15 20 8 31 12-5 24 1 27 12-10 12-23 13-34 4-2 14-15 20-28 13-2-14 6-24 21-29z" fill="#bd5367"/>
    <circle cx="70" cy="39" r="8" fill="#e99a9d"/>
    <circle cx="70" cy="39" r="3" fill="#f3c06b"/>
  </g>`;
}

const DEFAULT_LAYOUT = {
  textColor: '#2b2b2b',
  qrPositionX: 390,
  qrPositionY: 1040,
  namePositionX: 540,
  namePositionY: 700,
};

function appUrl() {
  return (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

function verificationUrl(token) {
  return `${appUrl()}/verify-checkin/${token}`;
}

function cardPageUrl(token) {
  return `${appUrl()}/c/${token}`;
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Greedy word-wrap by character count; truncates with an ellipsis after maxLines. */
function wrapText(text, maxChars, maxLines) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word.length > maxChars ? `${word.slice(0, maxChars - 1)}…` : word;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1].replace(/…$/, '').slice(0, maxChars - 1)}…`;
    return kept;
  }
  return lines;
}

function estimateTextWidth(text, fontSize) {
  const widthUnits = Array.from(text).reduce((total, character) => {
    if (/\s/.test(character)) return total + 0.3;
    if (/[ilI.,'`:;!|]/.test(character)) return total + 0.3;
    if (/[mwMW@%&]/.test(character)) return total + 0.85;
    if (/[A-Z0-9]/.test(character)) return total + 0.64;
    return total + 0.55;
  }, 0);
  return widthUnits * fontSize * 1.08;
}

function wrapTextToWidth(text, fontSize, maxWidth, measure = estimateTextWidth) {
  const lines = [];
  let current = '';
  for (const word of String(text || '').trim().split(/\s+/).filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = '';
    let segment = '';
    for (const character of Array.from(word)) {
      if (segment && measure(segment + character, fontSize) > maxWidth) {
        lines.push(segment);
        segment = '';
      }
      segment += character;
    }
    current = segment;
  }
  if (current) lines.push(current);
  return lines;
}

function fitTextToWidth(text, maxWidth, {
  preferredSize,
  minSize,
  maxLines,
  font = 'editorial'
}) {
  const measure = font === 'script' ? measureScriptText : estimateTextWidth;
  for (let size = preferredSize; size >= minSize; size -= 2) {
    const lines = wrapTextToWidth(text, size, maxWidth, measure);
    if (lines.length <= maxLines) return {
      lines,
      size
    };
  }

  const lines = wrapTextToWidth(text, minSize, maxWidth, measure).slice(0, maxLines);
  const lastLine = lines[lines.length - 1] || '';
  let trimmedLine = lastLine;
  while (trimmedLine && measure(`${trimmedLine}…`, minSize) > maxWidth) {
    trimmedLine = Array.from(trimmedLine).slice(0, -1).join('');
  }
  if (lines.length) lines[lines.length - 1] = `${trimmedLine}…`;
  return {
    lines,
    size: minSize
  };
}

function formatCardText(text, format) {
  if (format === 'uppercase') return String(text).toLocaleUpperCase();
  if (format === 'title-case') {
    return String(text).toLocaleLowerCase().replace(/\p{L}[\p{L}\p{M}'’-]*/gu, (word) =>
      word.charAt(0).toLocaleUpperCase() + word.slice(1)
    );
  }
  return String(text);
}

function typographyFontFamily(font) {
  return {
    editorial: "Georgia, 'DejaVu Serif', serif",
    modern: "'DejaVu Sans', Arial, sans-serif",
    classic: "'DejaVu Serif', Georgia, serif",
  } [font] || FONT;
}

function fitTypographyText(text, maxWidth, settings, {
  minSize,
  maxLines
}) {
  const formatted = formatCardText(text, settings.format);
  const safeWidth = settings.font === 'script' ? maxWidth : maxWidth * 0.9;
  return {
    ...fitTextToWidth(formatted, safeWidth, {
      preferredSize: settings.size,
      minSize,
      maxLines,
      font: settings.font,
    }),
    font: settings.font,
    weight: settings.weight,
  };
}

function typographyTextBlock(lines, x, y, {
  size,
  color,
  lineHeight,
  letterSpacing = 0,
  anchor = 'middle',
  font = 'editorial',
  weight = 'regular'
}) {
  if (font === 'script') {
    return lines.map((line, index) => scriptTextPath(line, {
      x,
      y: y + index * (lineHeight || size * 1.2),
      size,
      anchor,
      fill: color,
    })).join('');
  }
  const isBold = weight.includes('bold');
  const isItalic = weight.includes('italic');
  return textBlock(lines, x, y, {
    size,
    weight: isBold ? 'bold' : 'normal',
    color,
    lineHeight,
    letterSpacing,
    anchor,
    fontFamily: typographyFontFamily(font),
    fontStyle: isItalic ? 'italic' : 'normal',
  });
}

function textBlock(lines, x, y, {
  size,
  weight = 'normal',
  color,
  lineHeight,
  letterSpacing = 0,
  anchor = 'middle',
  fontFamily = FONT,
  fontStyle = 'normal'
}) {
  return lines
    .map(
      (line, i) =>
      `<text x="${x}" y="${y + i * (lineHeight || size * 1.25)}" font-family="${fontFamily}" font-size="${size}" ` +
      `font-weight="${weight}" font-style="${fontStyle}" fill="${color}" text-anchor="${anchor}" letter-spacing="${letterSpacing}">${esc(line)}</text>`
    )
    .join('');
}

function informationTriptych(event, accent, ink, top, centers = [190, 540, 890]) {
  const swahili = event.cardLanguage === 'sw';
  const detailsStyle = getTypographySettings(event).details;
  const dateParts = new Intl.DateTimeFormat(swahili ? 'sw-TZ' : 'en-GB', {
    timeZone: 'Africa/Dar_es_Salaam',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).formatToParts(new Date(event.eventDate));
  const values = Object.fromEntries(dateParts.map(({
    type,
    value
  }) => [type, value]));
  const day = values.day || '';
  const ordinal = !swahili && /1$/.test(day) && !/11$/.test(day) ?
    'ST' :
    !swahili && /2$/.test(day) && !/12$/.test(day) ?
    'ND' :
    !swahili && /3$/.test(day) && !/13$/.test(day) ?
    'RD' :
    !swahili ? 'TH' : '';
  const dateLine = `${day}${ordinal} ${String(values.month || '').toUpperCase()}, ${values.year || ''}`;
  const weekday = String(values.weekday || '').toUpperCase();
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Dar_es_Salaam',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(event.eventDate)).toUpperCase();
  const venueLayout = fitTypographyText(String(event.venue || '').trim(), 280, {
    ...detailsStyle,
    size: Math.min(25, Math.round(detailsStyle.size * 0.8)),
  }, {
    minSize: 11,
    maxLines: 2,
  });
  const addressLayout = fitTypographyText(String(event.venueAddress || '').trim(), 280, {
    ...detailsStyle,
    size: Math.min(20, Math.round(detailsStyle.size * 0.65)),
  }, {
    minSize: 10,
    maxLines: 2,
  });
  const labels = swahili ? ['Tarehe', 'Muda', 'Mahali'] : ['Date', 'Time', 'Venue'];
  const centersAreDefault = centers[0] === 190;
  const separators = centersAreDefault ? [365, 715] : [(centers[0] + centers[1]) / 2, (centers[1] + centers[2]) / 2];
  const icon = (kind, x) => {
    const cx = x;
    const cy = top + 23;
    const glyph = kind === 'date' ?
      `<rect x="${cx - 9}" y="${cy - 9}" width="18" height="18" rx="2"/><path d="M${cx - 9} ${cy - 3}h18M${cx - 5} ${cy - 12}v6m10-6v6M${cx - 5} ${cy + 1}h3m3 0h3m-9 5h3m3 0h3"/>` :
      kind === 'time' ?
      `<circle cx="${cx}" cy="${cy}" r="10"/><path d="M${cx} ${cy - 6}v7l5 3"/>` :
      `<path d="M${cx} ${cy + 11}s-9-9-9-16a9 9 0 1 1 18 0c0 7-9 16-9 16z"/><circle cx="${cx}" cy="${cy - 5}" r="3"/>`;
    return `<circle cx="${cx}" cy="${cy}" r="21" fill="#f3e6e1"/>
      <g fill="none" stroke="${accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${glyph}</g>`;
  };
  const venueValue = typographyTextBlock(venueLayout.lines, centers[2], top + 102, {
    size: venueLayout.size,
    weight: detailsStyle.weight,
    font: detailsStyle.font,
    color: ink,
    lineHeight: venueLayout.size * 1.15,
    letterSpacing: .7,
  });
  const addressValue = addressLayout.lines.length ?
    typographyTextBlock(addressLayout.lines, centers[2], top + 124 + (venueLayout.lines.length - 1) * venueLayout.size * 1.15, {
      size: addressLayout.size,
      weight: detailsStyle.weight,
      font: detailsStyle.font,
      color: ink,
      lineHeight: addressLayout.size * 1.15,
    }) :
    '';
  return `<g>
    ${separators.map((x) => `<path d="M${x} ${top - 2}v151" stroke="${accent}" stroke-opacity=".28" stroke-width="1"/>`).join('')}
    ${icon('date', centers[0])}
    ${icon('time', centers[1])}
    ${icon('venue', centers[2])}
    ${textBlock([labels[0]], centers[0], top + 67, { size: 20, color: accent, letterSpacing: .3 })}
    ${textBlock([dateLine], centers[0], top + 101, { size: 15, weight: 'bold', color: ink, letterSpacing: .2 })}
    ${textBlock([weekday], centers[0], top + 123, { size: 12, color: ink, letterSpacing: 1.1 })}
    ${textBlock([labels[1]], centers[1], top + 67, { size: 20, color: accent, letterSpacing: .3 })}
    ${textBlock([time], centers[1], top + 102, { size: 18, weight: 'bold', color: ink, letterSpacing: .5 })}
    ${textBlock([swahili ? 'KUENDELEA' : 'ONWARDS'], centers[1], top + 124, { size: 12, color: ink, letterSpacing: 1.2 })}
    ${textBlock([labels[2]], centers[2], top + 67, { size: 20, color: accent, letterSpacing: .3 })}
    ${venueValue}
    ${addressValue}
  </g>`;
}

function resolvePublicPath(urlPath) {
  // urlPath is like "/templates/wedding-1.jpg" or "/uploads/abc.png"
  const clean = path.normalize(urlPath).replace(/^([/\\])+/, '');
  const full = path.join(PUBLIC_DIR, clean);
  if (!full.startsWith(PUBLIC_DIR)) throw new Error('Invalid background path');
  return full;
}

async function loadBackground(backgroundUrl, fallbackColor = '#f4f1ea') {
  try {
    if (backgroundUrl) {
      const file = resolvePublicPath(backgroundUrl);
      await fs.access(file);
      return await sharp(file).rotate().resize(EXPORT_W, EXPORT_H, {
        fit: 'cover',
        position: 'centre'
      }).jpeg({
        quality: 92
      }).toBuffer();
    }
  } catch (err) {
    console.warn(`[cards] background unavailable (${backgroundUrl}): ${err.message}`);
  }
  return sharp({
      create: {
        width: EXPORT_W,
        height: EXPORT_H,
        channels: 3,
        background: fallbackColor
      }
    })
    .jpeg()
    .toBuffer();
}

async function loadWeddingImageBackground(imageFile) {
  const imagePath = path.join(PUBLIC_DIR, 'templates', imageFile);
  return sharp(imagePath)
    .rotate()
    .resize(EXPORT_W, EXPORT_H, {
      fit: 'contain',
      background: '#fffefa'
    })
    .jpeg({
      quality: 92
    })
    .toBuffer();
}

async function loadPersonalLogo(logoUrl) {
  if (!logoUrl) return null;
  return sharp(resolvePublicPath(logoUrl))
    .rotate()
    .resize(130 * CARD_EXPORT_SCALE, 100 * CARD_EXPORT_SCALE, {
      fit: 'contain'
    })
    .png()
    .toBuffer();
}

function buildWeddingOverlaySvg({
  guest,
  event,
  layout,
  design
}) {
  const accent = /^#[0-9a-f]{6}$/i.test(event.accentColor || '') ? event.accentColor : '#7b273d';
  const typography = getTypographySettings(event);
  const style = design.weddingLayout;
  const textColor = style === 'sage' ? '#294838' : '#382b2d';
  const centerX = style === 'editorial' ? 635 : style === 'sage' ? 365 : 540;
  const left = style === 'editorial' ? 240 : style === 'sage' ? 70 : 150;
  const right = style === 'editorial' ? 1020 : style === 'sage' ? 700 : 930;
  const maxWidth = right - left;
  const host = String(event.hostFamily || '').trim() ||
    (event.cardLanguage === 'sw' ? 'PAMOJA NA FAMILIA ZAO' : 'TOGETHER WITH THEIR FAMILIES');
  const hostLayout = fitTypographyText(host, maxWidth - 40, {
    ...typography.details,
    size: Math.min(typography.details.size, 20),
  }, {
    minSize: 12,
    maxLines: 2,
  });
  const hostLines = hostLayout.lines;
  const bride = String(event.brideName || '').trim();
  const groom = String(event.groomName || '').trim();
  const eventTitle = fitTypographyText(String(event.eventName || '').trim() || 'Wedding Celebration', maxWidth - 40, {
    ...typography.eventName,
    size: Math.min(32, Math.max(12, Math.round(typography.eventName.size * 0.4))),
  }, {
    minSize: 16,
    maxLines: 2,
  });
  const occasionText = event.cardLanguage === 'sw' ? 'WANAKUALIKA KUSHEREHEKEA NDOA YAO' : 'INVITE YOU TO CELEBRATE THEIR WEDDING';
  const occasionLayout = fitTypographyText(occasionText, maxWidth - 40, {
    ...typography.title,
    size: typography.title.size,
  }, {
    minSize: 12,
    maxLines: 2,
  });
  const receptionLabel = event.cardLanguage === 'sw' ? 'MAPOKEZI' : 'RECEPTION';
  const rsvpText = String(event.rsvpDetails || '').trim() ||
    (event.invitationContactPhone ? `${event.invitationContactName || ''} ${event.invitationContactPhone}`.trim() : '');
  const scriptWidth = style === 'sage' ? 590 : style === 'editorial' ? 700 : 760;
  const formattedBride = formatCardText(bride, typography.eventName.format);
  const formattedGroom = formatCardText(groom, typography.eventName.format);
  const brideSize = Math.min(115, Math.max(26, typography.eventName.size * 1.7), scriptWidth / Math.max(measureScriptText(formattedBride, 115), 1) * 115);
  const groomSize = Math.min(115, Math.max(26, typography.eventName.size * 1.7), scriptWidth / Math.max(measureScriptText(formattedGroom, 115), 1) * 115);
  const brideLayout = fitTypographyText(bride, scriptWidth, {
    ...typography.eventName,
    size: Math.max(20, Math.round(typography.eventName.size * 1.5)),
  }, {
    minSize: 22,
    maxLines: 1
  });
  const groomLayout = fitTypographyText(groom, scriptWidth, {
    ...typography.eventName,
    size: Math.max(20, Math.round(typography.eventName.size * 1.5)),
  }, {
    minSize: 22,
    maxLines: 1
  });
  const isEditorial = style === 'editorial';
  const isSage = style === 'sage';
  const hostY = isEditorial ? 190 : isSage ? 165 : 175;
  const brideY = isEditorial ? 405 : isSage ? 375 : 405;
  const groomY = isEditorial ? 575 : isSage ? 565 : 595;
  const inviteY = isEditorial ? 690 : isSage ? 655 : 705;
  const guestY = isEditorial ? 755 : isSage ? 715 : 775;
  const informationY = isEditorial ? 830 : isSage ? 785 : 835;
  const informationCenters = isEditorial ? [315, 585, 855] : isSage ? [155, 380, 605] : [190, 540, 890];
  const receptionY = isEditorial ? 1010 : isSage ? 955 : 995;
  const rsvpY = isEditorial ? 1070 : isSage ? 1020 : 1060;
  const qrX = layout.qrPositionX;
  const qrY = Math.max(layout.qrPositionY, 1140);
  const entryLabelCenterX = CARD_W / 2;
  const scriptName = (name, y, size) => scriptTextPath(name, {
    x: centerX,
    y,
    size,
    anchor: 'middle',
    fill: textColor,
  });
  const hostBlock = typographyTextBlock(hostLines, centerX, hostY, {
    size: hostLayout.size,
    weight: hostLayout.weight,
    font: hostLayout.font,
    color: textColor,
    lineHeight: hostLayout.size * 1.25,
    letterSpacing: 4,
  });
  const guestBlock = `<g>${textBlock([event.cardLanguage === 'sw' ? 'MWALIKO KWA' : 'WITH JOY, WE INVITE'], centerX, guestY - 30, {
    size: 16,
    color: textColor,
    letterSpacing: 2.5,
  })}${CardDesign.guestNameplate(guestDisplayName(guest), {
    x: centerX - (maxWidth - 40) / 2, y: guestY - 18, width: maxWidth - 40, height: 42, color: textColor,
  })}</g>`;
  const admissionText = event.cardLanguage === 'sw' ?
    guest.cardType === 'Double' ? 'KADI YA WATU 2' : 'KADI YA MTU 1' :
    guest.cardType === 'Double' ? 'ADMITS 2 GUESTS' : 'ADMITS 1 GUEST';
  const admissionY = guestY + 42;

  const informationBlock = informationTriptych(event, accent, textColor, informationY, informationCenters);

  const reception = event.receptionDetails ?
    `${textBlock([receptionLabel], centerX, receptionY - 17, { size: 15, weight: 'bold', color: accent, letterSpacing: 3 })}
       ${(() => {
         const receptionLayout = fitTypographyText(event.receptionDetails, maxWidth - 60, typography.details, { minSize: 12, maxLines: 2 });
         return typographyTextBlock(receptionLayout.lines, centerX, receptionY + 13, { size: receptionLayout.size, font: receptionLayout.font, weight: receptionLayout.weight, color: textColor, lineHeight: receptionLayout.size * 1.25, letterSpacing: 1.3 });
       })()}` :
    '';
  const rsvp = rsvpText ?
    `${textBlock([event.cardLanguage === 'sw' ? 'TAFADHALI THIBITISHA' : 'KINDLY RSVP'], centerX, rsvpY, { size: 15, weight: 'bold', color: accent, letterSpacing: 3 })}
       ${(() => {
         const rsvpLayout = fitTypographyText(rsvpText, maxWidth - 60, typography.details, { minSize: 12, maxLines: 2 });
         return typographyTextBlock(rsvpLayout.lines, centerX, rsvpY + 27, { size: rsvpLayout.size, font: rsvpLayout.font, weight: rsvpLayout.weight, color: textColor, lineHeight: rsvpLayout.size * 1.25, letterSpacing: .7 });
       })()}` :
    '';
  const qrPanel = `<rect x="${qrX - 16}" y="${qrY - 16}" width="${QR_SIZE + 32}" height="${QR_SIZE + 32}" rx="5" fill="#fffdf8" stroke="url(#foilGold)" stroke-width="2"/>
    ${textBlock([event.cardLanguage === 'sw' ? 'WASILISHA KADI HII MLANGONI' : 'KINDLY PRESENT THIS CARD AT ENTRY'], entryLabelCenterX, Math.min(1450, qrY + QR_SIZE + 44), {
      size: 15,
      weight: 'bold',
      color: textColor,
      letterSpacing: 2.4,
    })}`;
  const topDecor = isEditorial ?
    `<path d="M${centerX - 170} 130h120m40 0h120" stroke="url(#foilGold)" stroke-width="1.5"/>
       <path d="M${centerX} 122l8 8-8 8-8-8z" fill="url(#foilGold)"/>` :
    `<path d="M${centerX - 185} 116h130m110 0h130" stroke="url(#foilGold)" stroke-width="1.5"/>
       <path d="M${centerX} 107l9 9-9 9-9-9z" fill="url(#foilGold)"/>`;
  const coupleBlock = typography.eventName.font === 'script' ?
    `${scriptName(formattedBride, brideY, brideSize)}
       ${textBlock(['&'], centerX, (brideY + groomY) / 2 + 11, { size: 29, color: accent, letterSpacing: 1 })}
       ${scriptName(formattedGroom, groomY, groomSize)}` :
    `${typographyTextBlock(brideLayout.lines, centerX, brideY, { size: brideLayout.size, font: brideLayout.font, weight: brideLayout.weight, color: textColor })}
       ${textBlock(['&'], centerX, (brideY + groomY) / 2 + 11, { size: 29, color: accent, letterSpacing: 1 })}
       ${typographyTextBlock(groomLayout.lines, centerX, groomY, { size: groomLayout.size, font: groomLayout.font, weight: groomLayout.weight, color: textColor })}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}" viewBox="0 0 ${CARD_W} ${CARD_H}">
    ${topDecor}
    ${hostBlock}
    ${typographyTextBlock(occasionLayout.lines, centerX, hostY + hostLines.length * hostLayout.size * 1.25 + 36, { size: occasionLayout.size, weight: occasionLayout.weight, font: occasionLayout.font, color: accent, lineHeight: occasionLayout.size * 1.2, letterSpacing: 2.7 })}
    ${coupleBlock}
    ${typographyTextBlock(eventTitle.lines, centerX, inviteY, { size: eventTitle.size, weight: eventTitle.weight, font: eventTitle.font, color: textColor, lineHeight: eventTitle.size * 1.2, letterSpacing: 3 })}
    ${guestBlock}
    ${textBlock([admissionText], centerX, admissionY, { size: 14, weight: 'bold', color: accent, letterSpacing: 2 })}
    ${informationBlock}
    ${reception}
    ${rsvp}
    ${qrPanel}
  </svg>`;
}

function buildWeddingImageOverlaySvg({
  guest,
  event,
  design
}) {
  const center = 540;
  const ink = '#715b35';
  const accent = '#9b7c42';
  const sw = event.cardLanguage === 'sw';
  const bride = String(event.brideName || '').trim();
  const groom = String(event.groomName || '').trim();
  const host = String(event.hostFamily || '').trim() || (sw ? 'PAMOJA NA FAMILIA ZAO' : 'TOGETHER WITH THEIR FAMILIES');
  const couple = [bride, groom].filter(Boolean);
  const layout = design.weddingImageLayout;
  const mask = layout === 'rustic' ?
    '<ellipse cx="540" cy="755" rx="360" ry="390" fill="#fffefa"/>' :
    layout === 'column' ?
    '<rect x="310" y="115" width="460" height="1345" rx="12" fill="#fffefa"/>' :
    '<rect x="270" y="250" width="540" height="1180" rx="260" fill="#fffefa"/>';
  const y = layout === 'rustic' ?
    {
      host: 480,
      bride: 560,
      amp: 605,
      groom: 660,
      invite: 715,
      guest: 795,
      info: 860,
      rsvp: 1035
    } :
    layout === 'column' ?
    {
      host: 250,
      bride: 390,
      amp: 440,
      groom: 510,
      invite: 600,
      guest: 735,
      info: 810,
      rsvp: 1050
    } :
    {
      host: 315,
      bride: 430,
      amp: 480,
      groom: 550,
      invite: 630,
      guest: 750,
      info: 835,
      rsvp: 1050
    };
  const typography = getTypographySettings(event);
  const hostLayout = fitTypographyText(host, 470, typography.details, {
    minSize: 10,
    maxLines: 2
  });
  const brideLayout = fitTypographyText(bride, 440, typography.eventName, {
    minSize: 20,
    maxLines: 1
  });
  const groomLayout = fitTypographyText(groom, 440, typography.eventName, {
    minSize: 20,
    maxLines: 1
  });
  const rsvpLayout = event.rsvpDetails ?
    fitTypographyText(event.rsvpDetails, 460, typography.details, {
      minSize: 10,
      maxLines: 2
    }) :
    null;
  const coupleText = couple.length === 2 ?
    `${typographyTextBlock(brideLayout.lines, center, y.bride, { size: brideLayout.size, font: brideLayout.font, weight: brideLayout.weight, color: ink })}
       ${textBlock(['&'], center, y.amp, { size: 26, color: accent })}
       ${typographyTextBlock(groomLayout.lines, center, y.groom, { size: groomLayout.size, font: groomLayout.font, weight: groomLayout.weight, color: ink })}` :
    textBlock([event.eventName || (sw ? 'HARUSI' : 'WEDDING CELEBRATION')], center, y.bride + 35, {
      size: 40,
      color: ink
    });
  const eventTitle = String(event.eventName || (sw ? 'Sherehe ya Harusi' : 'Wedding Celebration'));
  const inviteText = sw ? 'WANAKUALIKA KUSHEREHEKEA NDOA YAO' : 'INVITE YOU TO THEIR WEDDING CELEBRATION';
  const fittedTitle = fitTypographyText(eventTitle, 460, getTypographySettings(event).eventName, {
    minSize: 13,
    maxLines: 2
  });
  const rsvpText = String(event.rsvpDetails || '').trim();
  const guestName = guestDisplayName(guest);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}" viewBox="0 0 ${CARD_W} ${CARD_H}">
    ${mask}
    ${typographyTextBlock(hostLayout.lines, center, y.host, { size: hostLayout.size, weight: 'bold', font: hostLayout.font, color: ink, lineHeight: hostLayout.size * 1.2, letterSpacing: 2 })}
    ${coupleText}
    ${textBlock([inviteText], center, y.invite, { size: 14, color: accent, letterSpacing: 1.4 })}
    ${typographyTextBlock(fittedTitle.lines, center, y.invite + 34, { size: Math.min(fittedTitle.size, 20), font: fittedTitle.font, weight: fittedTitle.weight, color: ink, lineHeight: 24 })}
    ${textBlock([sw ? 'MWALIKO KWA' : 'INVITED GUEST'], center, y.guest - 24, { size: 11, color: ink, letterSpacing: 1.5 })}
    ${CardDesign.guestNameplate(guestName, { x: 300, y: y.guest - 12, width: 480, height: 36, color: ink })}
    ${informationTriptych(event, accent, ink, y.info, [365, 540, 715])}
    ${rsvpLayout ? typographyTextBlock(rsvpLayout.lines, center, y.rsvp, { size: rsvpLayout.size, font: rsvpLayout.font, weight: rsvpLayout.weight, color: ink, lineHeight: rsvpLayout.size * 1.2 }) : ''}
    ${textBlock([sw ? 'ONYESHA KADI MLANGONI' : 'PRESENT THIS CARD AT ENTRY'], center, layout === 'rustic' ? 1480 : 1430, { size: 12, weight: 'bold', color: ink, letterSpacing: 1.4 })}
  </svg>`;
}

function buildEngagementOverlaySvg({
  guest,
  event,
  isCustomBackground
}) {
  const typography = getTypographySettings(event);
  const ink = '#382b2d';
  const accent = /^#[0-9a-f]{6}$/i.test(event.accentColor || '') ? event.accentColor : '#78253b';
  const sw = event.cardLanguage === 'sw';
  const wording = (sw ? event.familyDescriptionSw : event.familyDescriptionEn) || event.familyDescription ||
    (sw ? 'Tunawaalika kusherehekea pamoja nasi.' : 'Together with our families, we invite you to celebrate.');
  const block = (value, y, settings, width = 750, maxLines = 2, minSize = 12) => {
    if (!value) return '';
    const text = String(value).replace(/\{\{eventName\}\}/g, event.eventName || '');
    const fitted = fitTypographyText(text, width, settings, {
      minSize,
      maxLines
    });
    return typographyTextBlock(fitted.lines, 540, y, {
      size: fitted.size,
      font: fitted.font,
      weight: fitted.weight,
      color: ink,
      lineHeight: fitted.size * 1.2,
    });
  };
  const nameSettings = {
    ...typography.eventName,
    size: Math.min(80, Math.round(typography.eventName.size * 1.25))
  };
  const couple = event.brideName && event.groomName;
  const guestName = CardDesign.guestNameplate(guestDisplayName(guest), {
    x: 190,
    y: 642,
    width: 700,
    height: 44,
    color: ink
  });
  const admission = sw ?
    guest.cardType === 'Double' ? 'KADI YA WATU 2' : 'KADI YA MTU 1' :
    guest.cardType === 'Double' ? 'ADMITS 2 GUESTS' : 'ADMITS 1 GUEST';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}" viewBox="0 0 ${CARD_W} ${CARD_H}">
    ${isCustomBackground ? '<rect x="95" y="95" width="890" height="1350" rx="18" fill="#fffdf8" opacity=".92"/>' : ''}
    ${block(event.hostFamily, 145, typography.details, 690, 2)}
    ${block(wording, 230, typography.details, 720, 3)}
    ${block(event.eventName || (sw ? 'UCHUMBA' : 'ENGAGEMENT'), 330, typography.title, 720)}
    ${couple
      ? `${block(event.brideName, 420, nameSettings, 720, 1, 20)}
         ${textBlock(['&'], 540, 470, { size: 25, color: accent })}
         ${block(event.groomName, 545, nameSettings, 720, 1, 20)}`
      : block(event.eventName, 470, nameSettings, 720, 2, 20)}
    ${textBlock([sw ? 'MWALIKO KWA' : 'WITH JOY, WE INVITE'], 540, 630, { size: 13, color: ink, letterSpacing: 2 })}
    ${guestName}
    ${textBlock([admission], 540, 700, { size: 11, color: ink, letterSpacing: 1.5 })}
    ${informationTriptych(event, accent, ink, 720, [250, 540, 830])}
    ${block(event.receptionDetails, 935, typography.details, 720, 2)}
    ${block(event.rsvpDetails, 1020, typography.details, 720, 2)}
    ${textBlock([sw ? 'WASILISHA KADI HII MLANGONI' : 'KINDLY PRESENT THIS CARD AT ENTRY'], 540, 1425, { size: 14, weight: 'bold', color: ink, letterSpacing: 2 })}
  </svg>`;
}

function buildGraduationOverlaySvg({
  guest,
  event,
  layout,
  design
}) {
  const typography = getTypographySettings(event);
  const style = design?.graduationLayout || 'minimal-luxury';
  const center = 540;
  const ink = style === 'navy-party' ? '#18243a' : '#29261f';
  const gold = style === 'minimal-luxury' ? '#778044' : '#ad8446';
  const year = String(event.graduationYear || formatEventYear(event.eventDate));
  const graduate = String(event.graduateName || event.eventName || '').trim();
  const eventTitle = String(event.eventName || 'Graduation Celebration').trim();
  const legacyMessage = event.cardLanguage === 'sw' ? event.familyDescriptionSw : event.familyDescriptionEn;
  const message = String(event.graduationMessage || (
    legacyMessage || (style === 'modern-celebration' ?
      'The tassel was worth the hassle. New chapter. New dreams. Bright future.' :
      'Please join us to celebrate this achievement.')
  )).trim();
  const closing = String(event.graduationClosing || (
    style === 'modern-celebration' ? 'The best is yet to come.' : ''
  )).trim();
  const fitted = (text, width, settings, minSize, maxLines = 1) =>
    fitTypographyText(text, width, settings, {
      minSize,
      maxLines
    });
  const detail = typography.details;
  const infoY = style === 'minimal-luxury' ? 850 : style === 'modern-celebration' ? 850 : 835;
  const infoCenters = [250, 540, 830];
  const infoBlock = informationTriptych(event, gold, ink, infoY, infoCenters);
  const graduateLayout = fitted(graduate, 860, typography.eventName, 22, 2);
  const messageLayout = fitted(message, 850, detail, 12, 2);
  const closingLayout = fitted(closing, 850, detail, 12, 2);
  const titleLayout = fitted(eventTitle, 850, detail, 14, 2);
  const calligraphy = (text, y, settings, color, width = 900) => {
    const textLayout = fitted(text, width, settings, 20, 2);
    return typographyTextBlock(textLayout.lines, center, y, {
      size: textLayout.size,
      font: textLayout.font,
      weight: textLayout.weight,
      color,
      lineHeight: textLayout.size * 1.12,
    });
  };
  const textAt = (text, y, size, color = ink, spacing = 0, weight = 'normal') =>
    `<text x="${center}" y="${y}" text-anchor="middle" fill="${color}" font-family="${typographyFontFamily(detail.font)}" font-size="${size}" font-weight="${weight}" letter-spacing="${spacing}">${esc(text)}</text>`;
  const border = style === 'minimal-luxury' ?
    `<rect x="40" y="40" width="1000" height="1420" fill="none" stroke="#b89960" stroke-width="3"/><rect x="56" y="56" width="968" height="1388" fill="none" stroke="${gold}" stroke-opacity=".55" stroke-width="1"/>` :
    style === 'navy-party' ?
    `<rect x="46" y="46" width="988" height="1408" fill="none" stroke="#b89960" stroke-width="3"/><rect x="62" y="62" width="956" height="1376" fill="none" stroke="${ink}" stroke-opacity=".35" stroke-width="1.5"/>` :
    '';
  const watermark = style === 'minimal-luxury' ?
    `<text x="${center}" y="405" text-anchor="middle" fill="${gold}" opacity=".13" font-family="${typographyFontFamily('classic')}" font-size="272" font-weight="700">${esc(year)}</text>` :
    '';
  const title = style === 'minimal-luxury' ?
    `${calligraphy('Graduate', 430, { ...typography.title, size: Math.max(typography.title.size * 3, 54) }, gold)}
       ${textAt(`${event.cardLanguage === 'sw' ? 'DARASA LA' : 'CLASS OF'} ${year}`, 535, 22, ink, 5, 'bold')}` :
    style === 'modern-celebration' ?
    `${textAt(event.cardLanguage === 'sw' ? 'TUNASHEREHEKEA' : 'CELEBRATING', 170, 20, ink, 9)}
         ${calligraphy('Graduation', 345, { ...typography.title, size: Math.max(typography.title.size * 4, 76) }, ink)}
         ${textAt(year, 465, 27, '#b48b4e', 3, 'normal')}` :
    `${textAt(event.cardLanguage === 'sw' ? 'KARIBU KUSHEREHEKEA' : 'PLEASE JOIN US TO CELEBRATE', 185, 20, ink, 5)}
         ${calligraphy('Graduation', 345, { ...typography.title, size: Math.max(typography.title.size * 3.6, 70) }, ink)}
         ${calligraphy('Party', 445, { ...typography.title, size: Math.max(typography.title.size * 2.4, 48) }, gold)}`;
  const nameY = style === 'minimal-luxury' ? 680 : style === 'modern-celebration' ? 630 : 665;
  const eventNameY = style === 'minimal-luxury' ? 780 : style === 'modern-celebration' ? 705 : 750;
  const detailMessageY = style === 'modern-celebration' ? 535 : style === 'minimal-luxury' ? 605 : 580;
  const closingY = style === 'modern-celebration' ? 765 : 0;
  const rsvpText = String(event.rsvpDetails || '').trim();
  const rsvpLayout = rsvpText ? fitted(rsvpText, 850, detail, 12, 2) : null;
  const rsvpY = infoY + 177;
  const entryLabel = event.cardLanguage === 'sw' ? 'WASILISHA KADI HII MLANGONI' : 'KINDLY PRESENT THIS CARD AT ENTRY';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}" viewBox="0 0 ${CARD_W} ${CARD_H}">
    ${border}
    ${watermark}
    ${title}
    ${style === 'navy-party' ? textAt(event.cardLanguage === 'sw' ? 'KWA HESHIMA YA' : 'HONOURING', 520, 17, gold, 5, 'bold') : ''}
    ${calligraphy(graduateLayout.lines.join(' '), nameY, typography.eventName, ink)}
    ${style !== 'minimal-luxury' ? textAt(year, style === 'modern-celebration' ? 465 : 485, style === 'modern-celebration' ? 27 : 21, gold, 3) : ''}
    ${message ? calligraphy(messageLayout.lines.join(' '), detailMessageY, { ...detail, font: detail.font === 'script' ? 'script' : detail.font, size: messageLayout.size }, style === 'modern-celebration' ? ink : gold, 860) : ''}
    ${closing ? calligraphy(closingLayout.lines.join(' '), closingY, { ...detail, font: closingLayout.font, size: closingLayout.size }, gold, 860) : ''}
    ${style === 'navy-party' ? textAt(`${event.cardLanguage === 'sw' ? 'TAREHE' : 'DATE'} · ${year}`, 730, 17, gold, 3) : ''}
    ${calligraphy(titleLayout.lines.join(' '), eventNameY, { ...detail, size: Math.min(titleLayout.size, 22) }, ink, 850)}
    ${infoBlock}
    ${rsvpLayout ? typographyTextBlock(rsvpLayout.lines, center, rsvpY, { size: rsvpLayout.size, font: rsvpLayout.font, weight: rsvpLayout.weight, color: ink, lineHeight: rsvpLayout.size * 1.2 }) : ''}
    ${CardDesign.guestNameplate(guestDisplayName(guest), { x: 190, y: 1080, width: 700, height: 48, color: ink })}
    ${textAt(entryLabel, 1425, 14, ink, 2, 'bold')}
  </svg>`;
}

function buildOverlaySvg({
  guest,
  event,
  layout,
  isCustomBackground
}) {
  const color = layout.textColor;
  const accentColor = /^#[0-9a-f]{6}$/i.test(event.accentColor || '') ? event.accentColor : color;
  const typography = getTypographySettings(event);
  const typeface = typographyFontFamily(event.typeface);
  const cx = layout.namePositionX;
  const alignment = ['left', 'center', 'right'].includes(event.textAlignment) ? event.textAlignment : 'center';
  const textAnchor = alignment === 'left' ? 'start' : alignment === 'right' ? 'end' : 'middle';
  const textX = alignment === 'left' ? 155 : alignment === 'right' ? CARD_W - 155 : cx;
  const scale = Number.isInteger(Number(event.textScale)) ? Math.min(115, Math.max(85, Number(event.textScale))) / 100 : 1;
  const positionOffset = Number.isInteger(Number(event.textPosition)) ? Math.min(60, Math.max(-60, Number(event.textPosition))) : 0;
  const letterSpacing = Number.isInteger(Number(event.letterSpacing)) ? Math.min(8, Math.max(0, Number(event.letterSpacing))) : 0;
  const guestName = String(guest.guestName || '').trim();
  const honorific = CARD_HONORIFICS.has(guest.honorific) ? guest.honorific : '';
  const swahili = event.cardLanguage === 'sw';
  const isWedding = event.category === 'wedding';

  const fittedGuestName = CardDesign.guestNameLayout(guestName, CARD_W - 390, 100, Math.round(42 * scale));
  const nameSize = fittedGuestName.size;
  const nameLines = fittedGuestName.lines;
  const eventTitleLabel = EVENT_TITLE_LABELS[event.category] || {
    en: 'Event',
    sw: 'Tukio'
  };
  const eventTitle = swahili ? `Mwaliko wa ${eventTitleLabel.sw}` : `${eventTitleLabel.en} Invitation`;
  const eventTitleLayout = fitTypographyText(eventTitle, CARD_W - 300, {
    ...typography.title,
    size: Math.round(typography.title.size * scale),
  }, {
    minSize: 12,
    maxLines: 2,
  });
  const eventTitleLines = eventTitleLayout.lines;
  const eventName = String(event.eventName || '').trim();
  const eventNameMaxWidth = Math.min(CARD_W - 260, 2 * Math.min(cx - 90, CARD_W - cx - 90));
  const eventNameLayout = fitTypographyText(eventName, eventNameMaxWidth, {
    ...typography.eventName,
    size: Math.round(typography.eventName.size * scale),
  }, {
    minSize: 18,
    maxLines: 3,
  });
  const eventNameLines = eventNameLayout.lines;
  const eventTitleSize = eventTitleLayout.size;
  const eventNameSize = eventNameLayout.size;
  const eventTitleY = 165 + positionOffset;
  const eventNameY = eventTitleY + eventTitleLines.length * eventTitleSize * 1.15 + 30;
  let eventNameBottom = eventNameY + (eventNameLines.length - 1) * eventNameSize * 1.12;
  const coupleNames = [event.brideName, event.groomName]
    .map((name) => formatCardText(String(name || '').trim(), typography.eventName.format))
    .filter(Boolean);
  const coupleText = coupleNames.length === 2 ? `${coupleNames[0]}  &  ${coupleNames[1]}` : '';
  const couplePreferredSize = Math.round((isWedding ? 78 : 42) * scale);
  const coupleAvailableWidth = CARD_W - 280;
  const couplePreferredWidth = coupleNames.length === 2 ?
    measureScriptText(coupleNames[0], couplePreferredSize) +
    measureScriptText(coupleNames[1], couplePreferredSize) +
    measureScriptText('&', Math.round(couplePreferredSize * 0.48)) + 36 :
    0;
  const coupleSize = coupleText ?
    Math.max(26, Math.min(couplePreferredSize, couplePreferredSize * coupleAvailableWidth / couplePreferredWidth)) :
    0;
  const coupleLeftWidth = coupleText ? measureScriptText(coupleNames[0], coupleSize) : 0;
  const coupleRightWidth = coupleText ? measureScriptText(coupleNames[1], coupleSize) : 0;
  const coupleAmpSize = Math.round(coupleSize * 0.48);
  const coupleAmpWidth = coupleText ? measureScriptText('&', coupleAmpSize) : 0;
  const coupleGap = coupleText ? Math.round(coupleSize * 0.24) : 0;
  const coupleTotalWidth = coupleLeftWidth + coupleRightWidth + coupleAmpWidth + coupleGap * 2;
  const coupleStartX = alignment === 'left' ?
    155 :
    alignment === 'right' ?
    CARD_W - 155 - coupleTotalWidth :
    cx - coupleTotalWidth / 2;
  const coupleY = coupleText ? eventNameBottom + coupleSize * 1.15 : 0;
  if (coupleText) eventNameBottom = coupleY + coupleSize * 0.25;
  const coupleLineLayout = coupleText && typography.eventName.font !== 'script' ?
    fitTypographyText(coupleText, coupleAvailableWidth, {
      ...typography.eventName,
      size: Math.round(couplePreferredSize * 0.72),
    }, {
      minSize: 20,
      maxLines: 1
    }) :
    null;
  const coupleBlock = coupleText ?
    typography.eventName.font === 'script' ?
    `${scriptTextPath(coupleNames[0], { x: coupleStartX, y: coupleY, size: coupleSize, anchor: 'start', fill: color })}
         ${textBlock(['&'], coupleStartX + coupleLeftWidth + coupleGap + coupleAmpWidth / 2, coupleY - coupleSize * 0.12, { size: coupleAmpSize, color: accentColor, anchor: 'middle' })}
         ${scriptTextPath(coupleNames[1], { x: coupleStartX + coupleLeftWidth + coupleGap * 2 + coupleAmpWidth, y: coupleY, size: coupleSize, anchor: 'start', fill: color })}` :
    typographyTextBlock(coupleLineLayout.lines, cx, coupleY, {
      size: coupleLineLayout.size,
      font: coupleLineLayout.font,
      weight: coupleLineLayout.weight,
      color,
      anchor: 'middle',
    }) :
    '';
  const translatedFamilyDescription = swahili ? event.familyDescriptionSw : event.familyDescriptionEn;
  const legacyFamilyDescription = !event.familyDescriptionEn && !event.familyDescriptionSw ?
    event.familyDescription :
    '';
  const familyDescription = String(translatedFamilyDescription || legacyFamilyDescription || '')
    .replace(/\{\{\s*eventName\s*\}\}/gi, eventName)
    .trim();
  const familyLayout = fitTypographyText(familyDescription, CARD_W - 240, {
    ...typography.details,
    size: Math.round(typography.details.size * scale),
  }, {
    minSize: 12,
    maxLines: 4,
  });
  const familyLines = familyLayout.lines;
  const familyLineHeight = familyLayout.size * 1.25;
  const familyBlockHeight = familyLines.length * familyLineHeight;
  const hasFamilyDescription = familyLines.length > 0;
  const baseNameY = (nameLines.length > 1 ? 475 : 515) + positionOffset;
  const nameY = Math.max(
    baseNameY,
    eventNameBottom + (hasFamilyDescription ? familyBlockHeight + nameSize + 78 : nameSize + 82)
  );
  const honorificY = nameY - nameSize - 30;
  const familyY = honorificY - familyBlockHeight - 12;
  const contactName = String(event.invitationContactName || '').trim();
  const contactPhone = String(event.invitationContactPhone || '').replace(/[^\d+]/g, '');
  const hasContact = contactName.length > 0 && /^\+?255[67]\d{8}$/.test(contactPhone);

  const isDouble = guest.cardType === 'Double';
  const badgeText = swahili ?
    isDouble ? 'KADI DOUBLE  •  WATU 2' : 'KADI SINGLE  •  MTU 1' :
    isDouble ? 'DOUBLE CARD  •  ADMITS 2' : 'SINGLE CARD  •  ADMITS 1';
  const badgeW = 420;
  const badgeY = nameY + 55 + (nameLines.length - 1) * nameSize * 1.15;
  const badgeBlock = isWedding ?
    `<path d="M${cx - badgeW / 2} ${badgeY - 5}h120m180 0h120M${cx - badgeW / 2} ${badgeY + 54}h120m180 0h120" stroke="url(#foilGold)" stroke-width="1.5"/>
       <path d="M${cx} ${badgeY - 11}l7 7-7 7-7-7zM${cx} ${badgeY + 48}l7 7-7 7-7-7z" fill="url(#foilGold)"/>
       ${textBlock([badgeText], cx, badgeY + 31, { size: 20, weight: 'bold', color, letterSpacing: 3 })}` :
    `<rect x="${cx - badgeW / 2}" y="${badgeY}" width="${badgeW}" height="58" rx="29" fill="none" stroke="${color}" stroke-width="3"/>
       ${textBlock([badgeText], cx, badgeY + 38, { size: 24, weight: 'bold', color, letterSpacing: 2 })}`;
  const datePanelY = badgeY + 77;
  const informationTop = datePanelY + 8;
  let contactY = informationTop + 184;
  const rsvpText = String(event.rsvpDetails || '').trim();
  const rsvpLayout = rsvpText ? fitTypographyText(rsvpText, CARD_W - 300, typography.details, {
    minSize: 12,
    maxLines: 2
  }) : null;
  const rsvpLines = rsvpLayout?.lines || [];
  const rsvpY = rsvpLines.length ? contactY + 21 : 0;
  if (rsvpLines.length) contactY += rsvpLines.length * 21 + 10;

  const qrX = layout.qrPositionX;
  const qrY = Math.max(layout.qrPositionY, 1050);
  const qrPanelTop = qrY - 20;
  const dressCodeSwatchY = qrPanelTop - 32 - 14;
  const dressCodeLabelY = dressCodeSwatchY - 31;
  const dressColors = [event.dressCodeColor1, event.dressCodeColor2].filter((value) => /^#[0-9a-f]{6}$/i.test(value || ''));
  const dressCode = dressColors.length ?
    `${textBlock([swahili ? 'RANGI ZA MAVAZI' : 'DRESS CODE'], cx, dressCodeLabelY, { size: 18, weight: 'bold', color, letterSpacing: 2 })}` +
    dressColors.map((value, index) => `<circle cx="${cx + (index === 0 ? -30 : 30)}" cy="${dressCodeSwatchY}" r="14" fill="${esc(value)}" stroke="${color}" stroke-width="2"/>`).join('') :
    '';
  const scanLabel = swahili ? 'ONYESHA KADI MLANGONI' : 'SHOW YOUR CARD AT THE ENTRANCE';
  const informationBlock = informationTriptych(event, accentColor, color, informationTop);
  const contactDigits = contactPhone.replace(/\D/g, '').replace(/^255/, '');
  const displayContactPhone = `+255 ${contactDigits.slice(0, 3)} ${contactDigits.slice(3, 6)} ${contactDigits.slice(6)}`;
  const contactNameLines = wrapText(contactName, 70, 2);
  const contactBlock = hasContact ?
    `<circle cx="240" cy="${contactY - 7}" r="9" fill="none" stroke="${esc(accentColor)}" stroke-width="3"/>
       <path d="M222 ${contactY + 20}c1-11 8-17 18-17s17 6 18 17" fill="none" stroke="${esc(accentColor)}" stroke-width="3" stroke-linecap="round"/>
       ${typographyTextBlock(contactNameLines, 285, contactY, { size: 17, font: typography.details.font, weight: typography.details.weight, color, lineHeight: 19, anchor: 'start' })}
       ${textBlock([displayContactPhone], 285, contactY + contactNameLines.length * 19, { size: 17, color, anchor: 'start' })}` :
    '';

  // Custom uploads have unknown contrast: add a dark rounded panel and force white text.
  const panel = isCustomBackground ?
    `<rect x="70" y="120" width="${CARD_W - 140}" height="${CARD_H - 240}" rx="36" fill="#000000" fill-opacity="0.50"/>` :
    '';
  const roseCorners = event.roseCorners ? `${roseCorner(18, 30)}${roseCorner(CARD_W - 118, CARD_H - 138, 180)}` : '';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}" viewBox="0 0 ${CARD_W} ${CARD_H}">
    ${panel}
    ${roseCorners}
    ${typographyTextBlock(eventTitleLines, textX, eventTitleY, { size: eventTitleSize, weight: eventTitleLayout.weight, font: eventTitleLayout.font, color: accentColor, lineHeight: eventTitleSize * 1.12, anchor: textAnchor, letterSpacing })}
    ${typographyTextBlock(eventNameLines, textX, eventNameY, { size: eventNameSize, weight: eventNameLayout.weight, font: eventNameLayout.font, color, lineHeight: eventNameSize * 1.12, anchor: textAnchor, letterSpacing })}
    ${coupleBlock}
    ${hasFamilyDescription ? typographyTextBlock(familyLines, textX, familyY, { size: familyLayout.size, weight: familyLayout.weight, font: familyLayout.font, color, lineHeight: familyLineHeight, anchor: textAnchor, letterSpacing }) : ''}
    ${honorific ? textBlock([honorific], textX, honorificY, { size: 23, weight: 600, color, anchor: textAnchor }) : ''}
    ${nameLines.map((line, index) => `<text x="${textX}" y="${nameY + index * nameSize * 1.12}" font-family="${typeface}" font-style="italic" font-size="${nameSize}" font-weight="700" fill="${color}" text-anchor="${textAnchor}" letter-spacing="${Math.min(letterSpacing, 1)}">${esc(line)}</text>`).join('')}
    <path d="M${cx - 150} ${nameY + (nameLines.length - 1) * nameSize * 1.12 + 15}h120m60 0h120M${cx} ${nameY + (nameLines.length - 1) * nameSize * 1.12 + 9}l6 6-6 6-6-6z" fill="none" stroke="${accentColor}" stroke-width="1.5"/>
    ${badgeBlock}
    ${informationBlock}
    ${rsvpLines.length ? typographyTextBlock(rsvpLines, cx, rsvpY, { size: rsvpLayout.size, font: rsvpLayout.font, weight: rsvpLayout.weight, color, lineHeight: rsvpLayout.size * 1.2, letterSpacing: 0.5 }) : ''}
    ${contactBlock}
    ${dressCode}
    <rect x="${qrX - 20}" y="${qrY - 20}" width="${QR_SIZE + 40}" height="${QR_SIZE + 40}" rx="22" fill="#ffffff"/>
    ${textBlock([scanLabel], cx, qrY + QR_SIZE + 55, { size: 20, weight: 'bold', color, letterSpacing: 3 })}
  </svg>`;
  return svg.replaceAll(`font-family="${FONT}"`, `font-family="${typeface}"`);
}

let logoBufferPromise;

function companyLogo() {
  if (!logoBufferPromise) {
    logoBufferPromise = sharp(path.join(PUBLIC_DIR, 'img', 'showcase', 'digify-logo.svg'))
      .resize(BRAND_LOGO_WIDTH * CARD_EXPORT_SCALE, BRAND_LOGO_HEIGHT * CARD_EXPORT_SCALE, {
        fit: 'contain'
      })
      .ensureAlpha()
      .raw()
      .toBuffer({
        resolveWithObject: true
      })
      .then(({
        data,
        info
      }) => {
        for (let i = 0; i < data.length; i += info.channels) {
          if (data[i] < 32 && data[i + 1] < 32 && data[i + 2] < 32) data[i + 3] = 0;
        }
        return sharp(data, {
          raw: info
        }).png().toBuffer();
      });
  }
  return logoBufferPromise;
}

/**
 * Render one guest's card and save it as /public/generated-cards/<eventId>-<token>.jpg
 * @returns {Promise<string>} public URL path of the generated card (e.g. "/generated-cards/12-abc.jpg")
 */
async function generateCard({
  guest,
  event,
  template,
  contact
}) {
  const isCustom = Boolean(event.customBackgroundUrl);

  const layout = {
    textColor: template?.textColor || DEFAULT_LAYOUT.textColor,
    qrPositionX: QR_BRAND_GROUP_LEFT,
    qrPositionY: template?.qrPositionY ?? DEFAULT_LAYOUT.qrPositionY,
    namePositionX: template?.namePositionX ?? DEFAULT_LAYOUT.namePositionX,
    namePositionY: template?.namePositionY ?? DEFAULT_LAYOUT.namePositionY,
  };
  if (event.category === 'graduation' || event.category === 'engagement') layout.qrPositionY = 1140;

  let backgroundPromise;
  let selectedDesign = null;
  if (isCustom) {
    layout.textColor = '#ffffff'; // uploads get a dark panel + white text
    backgroundPromise = loadBackground(event.customBackgroundUrl);
  } else if (template?.designKey && WEDDING_IMAGE_BY_KEY[template.designKey]) {
    selectedDesign = WEDDING_IMAGE_BY_KEY[template.designKey];
    layout.qrSize = selectedDesign.weddingImageLayout === 'rustic' ? 150 : 170;
    layout.qrPositionY = selectedDesign.weddingImageLayout === 'rustic' ? 1300 : 1210;
    backgroundPromise = loadWeddingImageBackground(selectedDesign.imageFile);
  } else if (template?.designKey || !template) {
    // Recolourable design: re-tinted from the organiser's accent colour.
    // (No template row, e.g. a retired legacy one: use the first design of the category.)
    const key = template?.designKey || (DESIGNS.find((d) => d.category === event.category) || DESIGNS[0]).key;
    selectedDesign = DESIGNS.find((item) => item.key === key) || null;
    const renderedDesign = renderDesign(key, event.accentColor);
    layout.textColor = renderedDesign.textColor;
    backgroundPromise = sharp(Buffer.from(renderedDesign.svg), {
      density: 144
    }).jpeg({
      quality: 92
    }).toBuffer();
    if (selectedDesign?.weddingLayout) {
      layout.qrPositionY = 1140;
    }
    if (selectedDesign?.graduationLayout) {
      layout.qrPositionY = 1140;
    }
  } else {
    backgroundPromise = loadBackground(template?.backgroundImageUrl);
  }

  const designEvent = {
    ...(typeof event.get === 'function' ? event.get({
      plain: true
    }) : event),
    ...contact
  };
  const canvasDesign = event.canvasDesign || (!isCustom && selectedDesign?.anniversaryLayout ?
    anniversaryDesign(designEvent, selectedDesign.key) : !isCustom && selectedDesign?.babyShowerLayout ?
    babyShowerDesign(designEvent, selectedDesign.key) : !isCustom && selectedDesign?.birthdayLayout ?
    birthdayDesign(designEvent, selectedDesign.key) : !isCustom && selectedDesign?.bridalShowerLayout ?
    bridalShowerDesign(designEvent, selectedDesign.key) : !isCustom && selectedDesign?.confirmationLayout ?
    confirmationDesign(designEvent, selectedDesign.key) : !isCustom && selectedDesign?.retirementLayout ?
    retirementDesign(designEvent, selectedDesign.key) : null);
  if (canvasDesign && !CardDesign.validate(canvasDesign)) throw new Error('Saved canvas design is invalid.');
  const dimensions = canvasDesign ? CardDesign.size(canvasDesign) : null;
  const canvasQr = dimensions ? CardDesign.guestQrLayout(dimensions.width, dimensions.height) : null;
  const qrSize = layout.qrSize || QR_SIZE;
  const brandGroupLeft = Math.round((CARD_W - (qrSize + QR_BRAND_GAP + BRAND_LOGO_WIDTH)) / 2);
  const [background, qrBuffer, logoBuffer, personalLogoBuffer] = await Promise.all([
    backgroundPromise,
    QRCode.toBuffer(verificationUrl(guest.qrToken), {
      type: 'png',
      width: canvasQr ? canvasQr.size * CARD_EXPORT_SCALE : qrSize * CARD_EXPORT_SCALE,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#000000',
        light: '#ffffff'
      },
    }),
    companyLogo(),
    loadPersonalLogo(event.personalLogoUrl),
  ]);

  if (canvasDesign) {
    const svg = CardDesign.svg(canvasDesign, {
      ...valuesForEvent(event, true),
      guestName: guestDisplayName(guest),
      cardType: guest.cardType,
      sw: event.cardLanguage === 'sw'
    }, false, scriptTextPath);
    const layers = [{
      input: qrBuffer,
      top: canvasQr.y * CARD_EXPORT_SCALE,
      left: canvasQr.x * CARD_EXPORT_SCALE
    }];
    if (logoBuffer) layers.push({
      input: logoBuffer,
      top: canvasQr.logoY * CARD_EXPORT_SCALE,
      left: canvasQr.logoX * CARD_EXPORT_SCALE
    });
    if (personalLogoBuffer) layers.push({
      input: personalLogoBuffer,
      top: 76,
      left: Math.round((dimensions.width - 130) * CARD_EXPORT_SCALE / 2)
    });
    const cardBuffer = await sharp(Buffer.from(svg), {
      density: 144
    }).composite(layers).jpeg({
      quality: 90,
      mozjpeg: true
    }).toBuffer();
    const fileName = `${event.id}-${guest.qrToken}-${cardVersion(event.category)}-${crypto.randomUUID()}.jpg`;
    if (objectStorage.isEnabled()) return objectStorage.uploadCard(fileName, cardBuffer);
    await fs.mkdir(OUTPUT_DIR, {
      recursive: true
    });
    await fs.writeFile(path.join(OUTPUT_DIR, fileName), cardBuffer);
    return `/generated-cards/${fileName}`;
  }

  const cardEvent = {
    ...(typeof event.get === 'function' ? event.get({
      plain: true
    }) : event),
    ...contact,
  };
  const overlaySvg = selectedDesign?.weddingImageLayout ?
    buildWeddingImageOverlaySvg({
      guest,
      event: cardEvent,
      design: selectedDesign
    }) :
    selectedDesign?.weddingLayout ?
    buildWeddingOverlaySvg({
      guest,
      event: cardEvent,
      layout,
      design: selectedDesign
    }) :
    event.category === 'engagement' ?
    buildEngagementOverlaySvg({
      guest,
      event: cardEvent,
      isCustomBackground: isCustom
    }) :
    event.category === 'graduation' ?
    buildGraduationOverlaySvg({
      guest,
      event: cardEvent,
      layout,
      design: selectedDesign
    }) :
    buildOverlaySvg({
      guest,
      event: cardEvent,
      layout,
      isCustomBackground: isCustom
    });
  const overlay = await sharp(Buffer.from(overlaySvg), {
    density: 144
  }).png().toBuffer();

  const fileName = `${event.id}-${guest.qrToken}-${cardVersion(event.category)}-${crypto.randomUUID()}.jpg`;
  const outPath = path.join(OUTPUT_DIR, fileName);

  const composites = [{
      input: overlay,
      top: 0,
      left: 0
    },
    {
      input: qrBuffer,
      top: Math.max(layout.qrPositionY, 1050) * CARD_EXPORT_SCALE,
      left: brandGroupLeft * CARD_EXPORT_SCALE
    },
  ];
  if (logoBuffer) {
    composites.push({
      input: logoBuffer,
      top: (Math.max(layout.qrPositionY, 1050) + Math.round((qrSize - BRAND_LOGO_HEIGHT) / 2)) * CARD_EXPORT_SCALE,
      left: (brandGroupLeft + qrSize + QR_BRAND_GAP) * CARD_EXPORT_SCALE,
    });
  }
  if (personalLogoBuffer) composites.push({
    input: personalLogoBuffer,
    top: 38 * CARD_EXPORT_SCALE,
    left: 475 * CARD_EXPORT_SCALE
  });

  const cardBuffer = await sharp(background)
    .resize(EXPORT_W, EXPORT_H, {
      fit: 'cover'
    })
    .composite(composites)
    .jpeg({
      quality: 90,
      mozjpeg: true
    })
    .toBuffer();

  if (objectStorage.isEnabled()) return objectStorage.uploadCard(fileName, cardBuffer);
  await fs.mkdir(OUTPUT_DIR, {
    recursive: true
  });
  await fs.writeFile(outPath, cardBuffer);

  return `/generated-cards/${fileName}`;
}

async function deleteCardFile(generatedCardUrl) {
  if (!generatedCardUrl) return;
  if (objectStorage.parseReference(generatedCardUrl)) {
    await objectStorage.deleteCardObject(generatedCardUrl);
    return;
  }
  try {
    await fs.unlink(path.join(PUBLIC_DIR, path.normalize(generatedCardUrl)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

module.exports = {
  generateCard,
  deleteCardFile,
  verificationUrl,
  cardPageUrl,
  resolveCardUrl: objectStorage.resolveCardUrl,
  appUrl,
  CARD_W,
  CARD_H,
  QR_SIZE,
  DEFAULT_LAYOUT,
  cardVersion,
};
