'use strict';
const { formatBookingDetails } = require('../utils/bookingEventDetails');
const { formatEventTime } = require('../utils/format');
const { wrapTextToWidth } = require('../utils/textLayout');
const fontkit = require('fontkit');

// Master layout (all designs share it): main section on the left, perforation, detachable stub on the right.
const WIDTH = 1800;
const HEIGHT = 660;
const TICKET = { x: 30, y: 30, w: 1740, h: 600 };
const DIVIDER_X = 1230;
const QR_SIZE = 260;
const QR_POSITION = { left: 1370, top: 110 };
const LOGO_BOX = { x: 1350, y: 452, w: 300, h: 84 };
const TICKET_DESIGNS = ['classic', 'marquee', 'spotlight', 'retro', 'luxury', 'corporate'];
const DESIGN_LABELS = {
  classic: { label: 'Modern', description: 'Clean minimalist palette with soft shapes' },
  marquee: { label: 'Vibrant', description: 'Bold colour waves, like a festival poster' },
  spotlight: { label: 'Bold', description: 'Dark stage with high-energy stripes' },
  retro: { label: 'Retro', description: 'Vintage cream paper with halftone dots' },
  luxury: { label: 'Luxury', description: 'Dark premium look with gold lines' },
  corporate: { label: 'Corporate', description: 'Professional grid with a solid brand bar' },
};
const CATEGORY_LABELS = {
  movie: 'MOVIE',
  'sports-marathon': 'MARATHON',
  'comedy-show': 'COMEDY',
  'music-concert': 'CONCERT',
  education: 'EDUCATION',
  business: 'BUSINESS',
};
const CATEGORY_SECONDARY = {
  movie: '#E9C46A',
  'sports-marathon': '#FFD23F',
  'comedy-show': '#FFD23F',
  'music-concert': '#FFC83D',
  education: '#E9C46A',
  business: '#E9C46A',
};
const FONT = 'Arial, Helvetica, sans-serif';
const HEAVY = '"Arial Black", Impact, Arial, Helvetica, sans-serif';
const SERIF = 'Georgia, "Times New Roman", serif';
const detailFont = fontkit.openSync(require.resolve('@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf'));
const glyphWidths = new Map();

const escapeXml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
}[c]));
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (values) => `#${values.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
const shade = (hex, factor) => toHex(rgb(hex).map((v) => v * factor));
const mix = (a, b, t) => toHex(rgb(a).map((v, i) => v * (1 - t) + rgb(b)[i] * t));

function measureTicketText(value, size) {
  const width = Array.from(value).reduce((sum, character) => {
    const code = character.codePointAt(0);
    if (glyphWidths.has(code)) return sum + glyphWidths.get(code);
    const glyph = detailFont.glyphForCodePoint(code);
    const advance = glyph.id === 0 ? Math.max(glyph.advanceWidth, detailFont.unitsPerEm) : glyph.advanceWidth;
    if (glyphWidths.size < 4096) glyphWidths.set(code, advance);
    return sum + advance;
  }, 0);
  return width * size / detailFont.unitsPerEm * 1.2;
}

function shortenLines(lines, maxLines, width, size) {
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  const chars = Array.from(kept[kept.length - 1].replace(/[.…]+$/, ''));
  while (chars.length && measureTicketText(`${chars.join('')}…`, size) > width) chars.pop();
  kept[kept.length - 1] = `${chars.join('').trimEnd()}…`;
  return kept;
}

function fitTicketText(value, width, size, maxLines = 1) {
  return shortenLines(wrapTextToWidth(value, size, width, measureTicketText), maxLines, width, size);
}

function ticketDetailLayout(fields) {
  const width = 520;
  const maxHeight = 250;
  let size = 22;
  let wrapped;
  let lineHeight;
  for (; size >= 16; size -= 2) {
    lineHeight = size + 4;
    wrapped = fields.map(({ value }) => wrapTextToWidth(value, size, width, measureTicketText));
    if (fields.length * 28 + wrapped.reduce((sum, lines) => sum + lines.length * lineHeight, 0) <= maxHeight) break;
  }
  if (size < 16) {
    size = 16;
    lineHeight = size + 4;
    wrapped = fields.map(({ value }) => wrapTextToWidth(value, size, width, measureTicketText));
    let remaining = Math.floor((maxHeight - fields.length * 28) / lineHeight) - fields.length;
    const limits = fields.map(() => 1);
    while (remaining > 0) {
      let advanced = false;
      for (let i = 0; i < fields.length && remaining > 0; i += 1) {
        if (limits[i] < wrapped[i].length) {
          limits[i] += 1;
          remaining -= 1;
          advanced = true;
        }
      }
      if (!advanced) break;
    }
    wrapped = wrapped.map((lines, index) => shortenLines(lines, limits[index], width, size));
  }
  let y = 273;
  const entries = fields.map((field, index) => {
    const entry = { ...field, y, lines: wrapped[index] };
    y += 28 + entry.lines.length * lineHeight;
    return entry;
  });
  return { entries, size, lineHeight };
}

function text(value, x, y, size, fill, { weight = 400, anchor = 'start', font = FONT, extra = '' } = {}) {
  return `<text x="${x}" y="${y}" font-family='${font}' font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" ${extra}>${escapeXml(value)}</text>`;
}

function star(x, y, r, fill) {
  const points = Array.from({ length: 10 }, (_, i) => {
    const radius = i % 2 ? r * 0.45 : r;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    return `${(x + radius * Math.cos(angle)).toFixed(1)},${(y + radius * Math.sin(angle)).toFixed(1)}`;
  }).join(' ');
  return `<polygon points="${points}" fill="${fill}"/>`;
}

function note(x, y, fill) {
  return `<g transform="translate(${x} ${y})"><ellipse rx="13" ry="10" transform="rotate(-20)" fill="${fill}"/><path d="M11 -3V-52q18 4 20 24" fill="none" stroke="${fill}" stroke-width="5" stroke-linecap="round"/></g>`;
}

function microphone(x, y, angle, c) {
  return `<g transform="translate(${x} ${y}) rotate(${angle})"><rect x="-9" y="20" width="18" height="120" rx="9" fill="${c.s}" stroke="${c.ink}" stroke-width="5"/>
    <circle r="28" fill="${c.s}" stroke="${c.ink}" stroke-width="5"/><path d="M-26 -8h52M-24 8h48" stroke="${c.ink}" stroke-width="4" opacity=".6"/></g>`;
}

const ILLUSTRATIONS = {
  education: (c) => `
    <path d="M75 85q85-45 170 0v135q-85-45-170 0zM245 85q85-45 170 0v135q-85-45-170 0z" fill="${c.w}" stroke="${c.ink}" stroke-width="7" stroke-linejoin="round"/>
    <path d="M245 85v135M105 115q55-20 110 0M105 150q55-20 110 0M275 115q55-20 110 0M275 150q55-20 110 0" fill="none" stroke="${c.ink}" stroke-width="5"/>
    <path d="M360 35l75-30 75 30-75 30z" fill="${c.s}" stroke="${c.ink}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M395 53v25q40 27 80 0V53M510 35v55" fill="none" stroke="${c.ink}" stroke-width="6"/>`,
  business: (c) => `
    <rect x="95" y="75" width="330" height="160" rx="18" fill="${c.w}" stroke="${c.ink}" stroke-width="7"/>
    <path d="M200 75V55q0-20 20-20h80q20 0 20 20v20M95 145q165 52 330 0M245 157h30v22h-30z" fill="none" stroke="${c.ink}" stroke-width="7" stroke-linejoin="round"/>
    <path d="M350 50l35-22 35 22" fill="none" stroke="${c.s}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>`,
  music: (c) => {
    const drum = (x, y, rotate, scale) => `<g transform="translate(${x} ${y}) rotate(${rotate}) scale(${scale})">
      <path d="M-78 0C-78 20-60 150-48 150h96c12 0 30-130 30-150z" fill="${c.d}" stroke="${c.ink}" stroke-width="5"/>
      <path d="M-72 60h144M-62 100h124" stroke="${c.s}" stroke-width="8"/>
      <ellipse rx="78" ry="24" fill="${c.l}" stroke="${c.ink}" stroke-width="6"/></g>`;
    const bars = [40, 90, 60, 120, 75, 105, 50].map((h, i) => `<rect x="${330 + i * 24}" y="${245 - h}" width="15" height="${h}" rx="5" fill="${i % 2 ? c.s : c.ink}"/>`).join('');
    return `${drum(105, 85, -6, 1)}${drum(265, 115, 8, 0.9)}${microphone(445, 55, 24, c)}${bars}
      ${note(330, 60, c.ink)}${note(500, 205, c.s)}${star(30, 40, 14, c.s)}`;
  },
  running: (c) => `
    <path d="M335 42v203M520 42v203" stroke="${c.ink}" stroke-width="10" stroke-linecap="round"/>
    <rect x="335" y="38" width="185" height="42" fill="${c.w}" stroke="${c.ink}" stroke-width="5"/>
    ${Array.from({ length: 12 }, (_, i) => `<rect x="${340 + (i % 6) * 29}" y="${42 + Math.floor(i / 6) * 17}" width="29" height="17" fill="${(i + Math.floor(i / 6)) % 2 ? c.ink : c.w}"/>`).join('')}
    <g fill="none" stroke="${c.ink}" stroke-width="15" stroke-linecap="round" stroke-linejoin="round">
      <path d="M200 80L172 150"/><path d="M194 100L232 120L258 98"/><path d="M188 104L150 118L128 92"/>
      <path d="M172 150L214 188L198 236"/><path d="M172 150L138 192L92 184"/></g>
    <circle cx="208" cy="52" r="22" fill="${c.w}" stroke="${c.ink}" stroke-width="6"/>
    <path d="M10 110h70M0 150h60M20 190h50" stroke="${c.s}" stroke-width="8" stroke-linecap="round"/>
    <path d="M410 150l22-40 22 40" fill="none" stroke="${c.s}" stroke-width="12"/><circle cx="432" cy="186" r="34" fill="${c.s}" stroke="${c.ink}" stroke-width="6"/>
    ${text('1', 432, 200, 38, c.ink, { weight: 800, anchor: 'middle', font: HEAVY })}`,
  football: (c) => `
    <circle cx="150" cy="130" r="95" fill="${c.w}" stroke="${c.ink}" stroke-width="7"/>
    <polygon points="150,85 193,116 177,166 123,166 107,116" fill="${c.ink}"/>
    <path d="M150 85V40M193 116l44-14M177 166l28 38M123 166l-28 38M107 116l-44-14" stroke="${c.ink}" stroke-width="6" stroke-linecap="round"/>
    <path d="M340 235V80h170v155" fill="none" stroke="${c.ink}" stroke-width="10" stroke-linejoin="round"/>
    <path d="M375 85v150M410 85v150M445 85v150M480 85v150M345 120h160M345 160h160M345 200h160" stroke="${c.ink}" stroke-width="2.5" opacity=".5"/>
    ${star(440, 40, 14, c.s)}`,
  basketball: (c) => `
    <circle cx="140" cy="135" r="90" fill="#F28C28" stroke="${c.ink}" stroke-width="7"/>
    <path d="M50 135h180M140 45v180M78 70C115 110 115 160 78 200M202 70C165 110 165 160 202 200" fill="none" stroke="${c.ink}" stroke-width="6"/>
    <rect x="400" y="20" width="110" height="80" rx="6" fill="${c.w}" stroke="${c.ink}" stroke-width="7"/>
    <rect x="432" y="52" width="46" height="34" fill="none" stroke="${c.s}" stroke-width="5"/>
    <ellipse cx="455" cy="112" rx="42" ry="9" fill="none" stroke="#E4572E" stroke-width="8"/>
    <path d="M415 116l16 70M455 121v72M495 116l-16 70M425 140h60" stroke="${c.ink}" stroke-width="4" fill="none"/>`,
  boxing: (c) => {
    const glove = (x, y, rotate, fill) => `<g transform="translate(${x} ${y}) rotate(${rotate})">
      <path d="M-55 -30C-55 -80 40 -85 55 -35C70 10 50 50 30 62L-35 62C-55 40-55 0-55 -30Z" fill="${fill}" stroke="${c.ink}" stroke-width="7"/>
      <rect x="-40" y="62" width="76" height="46" rx="8" fill="${c.w}" stroke="${c.ink}" stroke-width="7"/>
      <path d="M-18 -20C0 -40 35 -30 38 -5" fill="none" stroke="${c.ink}" stroke-width="5" opacity=".5"/></g>`;
    return `${glove(120, 100, -18, '#D62828')}${glove(290, 110, 18, c.s)}
      <path d="M380 40h150M380 100h150M380 160h150M380 40v205M530 40v205" stroke="${c.ink}" stroke-width="7" fill="none" stroke-linecap="round" opacity=".85"/>`;
  },
  cycling: (c) => `
    <circle cx="105" cy="175" r="60" fill="none" stroke="${c.ink}" stroke-width="10"/><circle cx="315" cy="175" r="60" fill="none" stroke="${c.ink}" stroke-width="10"/>
    <path d="M105 175L170 95H265L315 175M170 95L205 175H105M205 175L265 95M255 70h40M170 95l-8-25h-25" fill="none" stroke="${c.ink}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="105" cy="175" r="8" fill="${c.s}"/><circle cx="315" cy="175" r="8" fill="${c.s}"/>
    <path d="M410 100h100M400 150h120M420 200h80" stroke="${c.s}" stroke-width="9" stroke-linecap="round"/>`,
  comedy: (c) => `
    <g transform="translate(110 115)"><circle r="75" fill="${c.s}" stroke="${c.ink}" stroke-width="7"/>
      <path d="M-42 -18q17-24 34 0M8 -18q17-24 34 0" fill="none" stroke="${c.ink}" stroke-width="7" stroke-linecap="round"/>
      <path d="M-44 14Q0 82 44 14Z" fill="${c.ink}"/></g>
    <g transform="translate(255 150) rotate(12)"><circle r="65" fill="${c.w}" stroke="${c.ink}" stroke-width="7"/>
      <path d="M-40 -8q17 22 34 0M6 -8q17 22 34 0" fill="none" stroke="${c.ink}" stroke-width="7" stroke-linecap="round"/>
      <path d="M-30 48Q0 16 30 48" fill="none" stroke="${c.ink}" stroke-width="7" stroke-linecap="round"/></g>
    ${microphone(410, 130, 28, c)}
    <path d="M395 20h125a14 14 0 0 1 14 14v34a14 14 0 0 1-14 14h-80l-30 24 6-24h-21a14 14 0 0 1-14-14V34a14 14 0 0 1 14-14z" fill="${c.w}" stroke="${c.ink}" stroke-width="5"/>
    ${text('HA HA!', 462, 63, 25, c.ink, { weight: 800, anchor: 'middle', font: HEAVY })}
    ${star(30, 30, 15, c.s)}${star(330, 40, 11, c.ink)}${star(520, 205, 14, c.s)}`,
  movie: (c) => `
    <g><rect x="25" y="105" width="240" height="135" rx="8" fill="${c.d}" stroke="${c.ink}" stroke-width="6"/>
      ${text('SCENE 1  TAKE 1', 145, 180, 22, c.w, { weight: 700, anchor: 'middle' })}
      <g transform="rotate(-12 25 105)"><rect x="25" y="62" width="240" height="40" rx="6" fill="${c.w}" stroke="${c.ink}" stroke-width="6"/>
      ${Array.from({ length: 5 }, (_, i) => `<path d="M${50 + i * 46} 64l-22 36h22l22-36z" fill="${c.ink}"/>`).join('')}</g></g>
    <g transform="translate(385 95)"><circle r="72" fill="${c.s}" stroke="${c.ink}" stroke-width="7"/>
      ${[0, 72, 144, 216, 288].map((a) => `<circle cx="${(Math.cos(a * Math.PI / 180) * 40).toFixed(1)}" cy="${(Math.sin(a * Math.PI / 180) * 40).toFixed(1)}" r="14" fill="${c.d}"/>`).join('')}
      <circle r="10" fill="${c.d}"/></g>
    <g transform="translate(480 190)"><path d="M-40-10H40L30 60h-60z" fill="${c.w}" stroke="${c.ink}" stroke-width="5"/><path d="M-20-10L-15 60M0-10V60M20-10L15 60" stroke="${c.s}" stroke-width="7"/>
      ${[[-26, -26], [0, -34], [26, -26], [-12, -46], [14, -46]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="15" fill="#FFF3C4" stroke="${c.s}" stroke-width="3"/>`).join('')}</g>
    <path d="M300 235h120" stroke="${c.ink}" stroke-width="22"/><path d="M310 235h100" stroke="${c.w}" stroke-width="8" stroke-dasharray="10 12"/>`,
};

function sportKey(event) {
  if (event.category === 'education' || event.category === 'business') return event.category;
  if (event.category === 'music-concert') return 'music';
  if (event.category === 'comedy-show') return 'comedy';
  if (event.category === 'movie') return 'movie';
  const sport = `${event.bookingDetails?.distance || ''} ${event.bookingDetails?.route || ''} ${event.eventName || ''}`.toLowerCase();
  if (/football|soccer|futbol/.test(sport)) return 'football';
  if (/basket/.test(sport)) return 'basketball';
  if (/box/.test(sport)) return 'boxing';
  if (/cycl|bike|bicycle/.test(sport)) return 'cycling';
  return 'running';
}

function waves(color, opacity = 1) {
  return [0, 1, 2].map((i) => {
    const y = 110 + i * 190;
    return `<path d="M0 ${y}Q225 ${y - 120} 450 ${y}T900 ${y}T1350 ${y}T1800 ${y}V${y + 80}Q1575 ${y - 40} 1350 ${y + 80}T900 ${y + 80}T450 ${y + 80}T0 ${y + 80}Z" fill="${color}" opacity="${opacity}"/>`;
  }).join('');
}

function styleFor(design, a, s) {
  const d = shade(a, 0.38);
  const l = mix(a, '#FFFFFF', 0.88);
  const base = { a, s, d, l, w: '#FFFFFF' };
  if (design === 'marquee') {
    return { ...base, bg: a, text: d, muted: d, ink: d, titleFill: '#FFFFFF', titleStroke: d, strokeWidth: 12, titleFont: HEAVY, line: d, pill: d, pillText: '#FFFFFF',
      pattern: waves(mix(a, '#FFFFFF', 0.24)) };
  }
  if (design === 'spotlight') {
    return { ...base, bg: d, text: '#FFFFFF', muted: mix(d, '#FFFFFF', 0.7), ink: s, titleFill: s, titleStroke: '#000000', strokeWidth: 10, titleFont: HEAVY, line: '#FFFFFF', pill: a, pillText: '#FFFFFF',
      pattern: [0, 1, 2, 3, 4, 5, 6].map((i) => `<path d="M${i * 280 - 60} 30h130l-170 600h-130z" fill="${a}" opacity="${i % 2 ? 0.55 : 0.3}"/>`).join('') };
  }
  if (design === 'retro') {
    const paper = '#F5E6C4';
    return { ...base, bg: paper, text: '#3A2A1A', muted: '#6B5438', ink: d, titleFill: a, titleStroke: paper, strokeWidth: 8, titleFont: HEAVY, line: '#3A2A1A', pill: d, pillText: paper,
      defs: `<pattern id="dots" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="13" cy="13" r="3.5" fill="${mix(a, paper, 0.72)}"/></pattern>`,
      pattern: `<rect x="30" y="30" width="1740" height="600" fill="url(#dots)"/><rect x="58" y="58" width="1684" height="544" rx="12" fill="none" stroke="${a}" stroke-width="5"/>` };
  }
  if (design === 'luxury') {
    const gold = '#E9C46A';
    const bg = shade(a, 0.22);
    return { ...base, bg, text: '#F4E9C9', muted: mix(bg, '#F4E9C9', 0.75), ink: gold, titleFill: gold, titleStroke: null, strokeWidth: 0, titleFont: SERIF, line: gold, pill: gold, pillText: bg,
      pattern: `<rect x="30" y="30" width="1740" height="16" fill="${a}"/><rect x="30" y="614" width="1740" height="16" fill="${a}"/>
        <rect x="58" y="62" width="1684" height="536" rx="10" fill="none" stroke="${gold}" stroke-width="3"/><rect x="70" y="74" width="1660" height="512" rx="6" fill="none" stroke="${gold}" stroke-width="1" opacity=".6"/>` };
  }
  if (design === 'corporate') {
    return { ...base, bg: '#FFFFFF', stubBg: l, text: d, muted: mix(d, '#FFFFFF', 0.35), ink: a, titleFill: d, titleStroke: null, strokeWidth: 0, titleFont: HEAVY, line: a, pill: a, pillText: '#FFFFFF',
      pattern: `${Array.from({ length: 29 }, (_, i) => `<path d="M${30 + i * 60} 30v600" stroke="${mix(a, '#FFFFFF', 0.9)}" stroke-width="2"/>`).join('')}
        <rect x="30" y="30" width="28" height="600" fill="${a}"/><rect x="30" y="602" width="1740" height="28" fill="${a}"/><rect x="30" y="30" width="1740" height="10" fill="${s}"/>` };
  }
  return { ...base, bg: l, stubBg: mix(a, '#FFFFFF', 0.8), text: d, muted: mix(d, '#FFFFFF', 0.3), ink: d, titleFill: d, titleStroke: null, strokeWidth: 0, titleFont: HEAVY, line: d, pill: a, pillText: '#FFFFFF',
    pattern: `<circle cx="560" cy="10" r="170" fill="${a}" opacity=".45"/><circle cx="1130" cy="40" r="130" fill="${s}" opacity=".75"/><circle cx="1700" cy="610" r="180" fill="${a}" opacity=".35"/>` };
}

function admissionNumber(booking) {
  const id = String(booking.id ?? '').replace(/\D/g, '');
  const digits = (id || '012345678910').padStart(12, '0').slice(-12);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

function titleLayout(name) {
  const upper = String(name || 'Your event').toUpperCase();
  for (let size = 72; size >= 32; size -= 2) {
    const lines = wrapTextToWidth(upper, size, 430, measureTicketText);
    if (lines.length === 1 || (lines.length === 2 && size <= 62) || (lines.length === 3 && size <= 42)) {
      return { lines, size };
    }
  }
  return { lines: fitTicketText(upper, 430, 32, 3), size: 32 };
}

function priceLabel(booking) {
  if (booking.source === 'SAMPLE') return { badge: ['SAMPLE', ''], full: 'SAMPLE - NOT VALID' };
  if (booking.source === 'FREE' && booking.providerReference === 'LOCAL_TEST_PAYMENT') return { badge: ['TEST', ''], full: 'TEST TICKET - NO PAYMENT' };
  if (booking.source === 'COMPLIMENTARY') return { badge: ['FREE', ''], full: 'COMPLIMENTARY' };
  const amount = Number(booking.amount).toLocaleString('en-US');
  return { badge: ['TSh', amount], full: `TSh ${amount}` };
}

function ticketSvg({ booking, guest, event, tier }) {
  const design = event.bookingDetails?.ticketDesign || 'classic';
  const accent = (event.accentColor || '#0f2a1d').toLowerCase();
  if (!TICKET_DESIGNS.includes(design)) throw new Error('Invalid ticket design.');
  if (!/^#[0-9a-f]{6}$/.test(accent)) throw new Error('Invalid ticket colour.');
  const c = styleFor(design, accent, CATEGORY_SECONDARY[event.category] || '#E9C46A');
  const canvas = '#EFEDE6';
  const artwork = sportKey(event);
  const illustration = ILLUSTRATIONS[artwork](c);
  const details = event.bookingDetails || {};
  const date = event.eventDate
    ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Dar_es_Salaam', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(event.eventDate)).toUpperCase()
    : '';
  const time = event.eventDate ? formatEventTime(event.eventDate) : '';
  const venue = fitTicketText(event.venue, 520, 20)[0] || '';
  const address = fitTicketText(event.venueAddress, 520, 18)[0] || '';
  const isMovie = event.category === 'movie';
  const fields = formatBookingDetails(event.category, details)
    .filter(({ label }) => !isMovie || label !== 'Film title');
  if (!isMovie && event.description) fields.push({ label: 'About the event', value: event.description });
  const detailLayout = ticketDetailLayout(fields);
  const extras = detailLayout.entries.map(({ label, y, lines }) => (
    `<g data-ticket-detail="${escapeXml(label)}">${text(label.toUpperCase(), 90, y, 13, c.muted, { weight: 700 })}` +
    lines.map((line, index) => text(line, 90, y + 26 + index * detailLayout.lineHeight, detailLayout.size, c.text, { weight: 700 })).join('') +
    '</g>'
  )).join('');
  const titleName = isMovie && typeof details.movieTitle === 'string' && details.movieTitle.trim()
    ? details.movieTitle.trim()
    : event.eventName;
  const { lines, size } = titleLayout(titleName);
  const blockHeight = lines.length * size * 1.6;
  const titleTop = 245 - blockHeight / 2 + size * 1.1;
  const stroke = c.titleStroke ? `stroke="${c.titleStroke}" stroke-width="${Math.min(c.strokeWidth, Math.max(2, Math.floor(size * .1)))}" stroke-linejoin="round" paint-order="stroke"` : '';
  const title = lines.map((line, index) => text(line, 920, Math.round(titleTop + index * size * 1.6), size, c.titleFill, { weight: 900, anchor: 'middle', font: c.titleFont, extra: stroke })).join('');
  const pillY = Math.round(245 + blockHeight / 2 + 14);
  const label = CATEGORY_LABELS[event.category] || 'EVENT';
  const rating = (fitTicketText(details.rating, 115, 24)[0] || 'PG').toUpperCase();
  const attendee = fitTicketText(guest.guestName, 430, 24)[0] || 'Ticket holder';
  const tierName = fitTicketText(tier.name, 480, 15)[0] || 'Standard';
  const price = priceLabel(booking);
  const stubBg = c.stubBg || c.bg;
  const edge = Array.from({ length: 24 }, (_, i) => 50 + i * 24).map((y) =>
    `<circle cx="${TICKET.x}" cy="${y}" r="6" fill="${canvas}"/><circle cx="${TICKET.x + TICKET.w}" cy="${y}" r="6" fill="${canvas}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
    <title>${escapeXml(titleName)} - event ticket</title>
    <defs>${c.defs || ''}<clipPath id="ticketShape"><rect x="${TICKET.x}" y="${TICKET.y}" width="${TICKET.w}" height="${TICKET.h}" rx="20"/></clipPath></defs>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="${canvas}"/>
    <rect x="${TICKET.x + 8}" y="${TICKET.y + 10}" width="${TICKET.w}" height="${TICKET.h}" rx="20" fill="${shade(accent, 0.38)}" opacity=".45"/>
    <g clip-path="url(#ticketShape)">
      <rect x="${TICKET.x}" y="${TICKET.y}" width="${TICKET.w}" height="${TICKET.h}" fill="${c.bg}"/>
      ${c.pattern}
      ${stubBg !== c.bg ? `<rect x="${DIVIDER_X}" y="${TICKET.y}" width="${TICKET.x + TICKET.w - DIVIDER_X}" height="${TICKET.h}" fill="${stubBg}"/>` : ''}
      <g data-ticket-artwork="${artwork}" transform="translate(800 414) scale(.44)">${illustration}</g>
    </g>
    ${edge}
    <circle cx="${DIVIDER_X}" cy="${TICKET.y}" r="26" fill="${canvas}"/><circle cx="${DIVIDER_X}" cy="${TICKET.y + TICKET.h}" r="26" fill="${canvas}"/>
    <path d="M${DIVIDER_X} 66V594" stroke="${c.line}" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 13"/>
    ${text(date, 90, 112, 30, c.text, { weight: 800 })}
    ${text(venue, 90, 158, 20, c.text, { weight: 700 })}${text(address, 90, 184, 18, c.muted)}
    ${text('STARTS AT:', 90, 232, 16, c.muted, { weight: 700 })}${text(time, 190, 234, 26, c.text, { weight: 800 })}
    ${extras}
    ${title}
    <rect x="${920 - 110}" y="${pillY}" width="220" height="44" rx="22" fill="${c.pill}"/>${text(label, 920, pillY + 30, 22, c.pillText, { weight: 800, anchor: 'middle', font: HEAVY })}
    ${isMovie ? `<rect x="1050" y="${pillY}" width="${Math.max(80, Math.min(8, rating.length) * 18 + 36)}" height="44" rx="10" fill="none" stroke="${c.titleFill}" stroke-width="4"/>${text(rating, 1050 + Math.max(80, Math.min(8, rating.length) * 18 + 36) / 2, pillY + 31, 24, c.titleFill, { weight: 900, anchor: 'middle', font: HEAVY })}` : ''}
    <circle cx="1130" cy="104" r="54" fill="${c.s}" stroke="${c.ink}" stroke-width="4"/>
    ${text('PRICE', 1130, price.badge[1] ? 74 : 82, 13, '#1B1B1B', { weight: 700, anchor: 'middle' })}
    ${price.badge[1]
    ? `${text(price.badge[0], 1130, 100, 16, '#1B1B1B', { weight: 800, anchor: 'middle' })}${text(price.badge[1], 1130, 124, price.badge[1].length > 7 ? 17 : price.badge[1].length > 5 ? 20 : 24, '#1B1B1B', { weight: 900, anchor: 'middle', font: HEAVY })}`
    : text(price.badge[0], 1130, 118, 20, '#1B1B1B', { weight: 900, anchor: 'middle', font: HEAVY })}
    ${text('ATTENDEE', 90, 545, 13, c.muted, { weight: 700 })}${text(attendee, 90, 585, 24, c.text, { weight: 800 })}
    ${text(`${event.category === 'sports-marathon' ? 'DISTANCE' : 'TIER'} · ${tierName}`, 560, 545, 15, c.muted, { weight: 700 })}${text(price.full, 560, 585, 20, c.text, { weight: 800 })}
    <rect x="1350" y="90" width="300" height="345" rx="22" fill="#FFFFFF"/>
    ${text('ADMIT ONE', 1500, 412, 24, '#111111', { weight: 800, anchor: 'middle' })}
    <rect x="${LOGO_BOX.x}" y="${LOGO_BOX.y}" width="${LOGO_BOX.w}" height="${LOGO_BOX.h}" rx="16" fill="#FFFFFF"/>
    ${text(`ADMISSION NO. ${admissionNumber(booking)}`, 1500, 556, 17, c.text, { weight: 700, anchor: 'middle' })}
    ${text(`REF ${booking.reference || ''}`, 1500, 576, 13, c.muted, { anchor: 'middle' })}
  </svg>`;
}

module.exports = { LOGO_BOX, WIDTH, HEIGHT, QR_SIZE, QR_POSITION, TICKET_DESIGNS, DESIGN_LABELS, ticketSvg, sportKey };







