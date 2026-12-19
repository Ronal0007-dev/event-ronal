'use strict';
/**
 * Original, recolourable card designs.
 *
 * Every design is drawn in code as an SVG background (1080 x 1500) from a single accent colour,
 * so an organiser can pick ANY colour and the whole card re-tints: paper, ink, ornaments.
 * Decoration stays in the margins and the top band; the centre column is kept clear for the
 * guest details and the QR code that cardGeneratorService draws on top.
 */

const W = 1080;
const H = 1500;
const { scriptTextPath } = require('./scriptTypography');
const CardDesign = require('../public/js/card-design');
const { anniversaryDesign, babyShowerDesign, birthdayDesign, bridalShowerDesign, confirmationDesign, retirementDesign, defaultDesign, valuesForEvent } = require('./canvasDesignService');

/* ----------------------------- colour helpers ----------------------------- */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function hexToHsl(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  const n = parseInt((m ? m[1] : 'e4572e'), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}

function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s = clamp(s, 0, 1);
  l = clamp(l, 0, 1);
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const to = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

function palette(accent, dark) {
  const [h, s0, l0] = hexToHsl(accent);
  const s = clamp(s0, 0.28, 0.92);
  if (!dark) {
    const l = clamp(l0, 0.38, 0.62);
    return {
      dark: false,
      bg: hslToHex(h, clamp(s * 0.55, 0.14, 0.5), 0.955),
      text: hslToHex(h, clamp(s * 0.6, 0.15, 0.55), 0.16),
      mid: hslToHex(h, s, l),
      deep: hslToHex(h, s, 0.3),
      soft: hslToHex(h, s, 0.87),
      alt1: hslToHex(h + 18, s, l),
      alt2: hslToHex(h - 18, s, l),
    };
  }
  const bright = clamp(l0, 0.58, 0.72);
  return {
    dark: true,
    bg: hslToHex(h, clamp(s * 0.6, 0.15, 0.5), 0.12),
    text: hslToHex(h, clamp(s * 0.5, 0.1, 0.4), 0.93),
    mid: hslToHex(h, s, bright),
    deep: hslToHex(h, s, 0.78),
    soft: hslToHex(h, clamp(s * 0.6, 0.15, 0.6), 0.25),
    alt1: hslToHex(h + 18, s, bright),
    alt2: hslToHex(h - 18, s, bright),
  };
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------ shape helpers ------------------------------ */

const f = (n) => Math.round(n * 10) / 10;
const inCentre = (x, y, pad = 0) => x > 100 - pad && x < 980 + pad && y > 250 - pad && y < 1430 + pad;

const star4 = (x, y, r, fill, op = 1) =>
  `<path d="M${f(x)} ${f(y - r)}Q${f(x + r * 0.16)} ${f(y - r * 0.16)} ${f(x + r)} ${f(y)}Q${f(x + r * 0.16)} ${f(y + r * 0.16)} ${f(x)} ${f(y + r)}Q${f(x - r * 0.16)} ${f(y + r * 0.16)} ${f(x - r)} ${f(y)}Q${f(x - r * 0.16)} ${f(y - r * 0.16)} ${f(x)} ${f(y - r)}Z" fill="${fill}" opacity="${op}"/>`;

const heart = (x, y, s, { fill = 'none', stroke = 'none', sw = 4, rot = 0, op = 1 } = {}) =>
  `<path transform="translate(${f(x)} ${f(y)}) rotate(${rot})" d="M0 ${f(0.9 * s)}C${f(-1.4 * s)} ${f(-0.2 * s)} ${f(-0.7 * s)} ${f(-1 * s)} 0 ${f(-0.35 * s)}C${f(0.7 * s)} ${f(-1 * s)} ${f(1.4 * s)} ${f(-0.2 * s)} 0 ${f(0.9 * s)}Z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round" opacity="${op}"/>`;

const flower = (x, y, r, petal, centre) => {
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += `<ellipse cx="${f(x)}" cy="${f(y - r * 0.6)}" rx="${f(r * 0.34)}" ry="${f(r * 0.6)}" transform="rotate(${i * 60} ${f(x)} ${f(y)})" fill="${petal}"/>`;
  }
  return `${out}<circle cx="${f(x)}" cy="${f(y)}" r="${f(r * 0.24)}" fill="${centre}"/>`;
};

const leaf = (x, y, len, rot, fill, op = 1) =>
  `<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(len * 0.28)}" ry="${f(len * 0.5)}" transform="rotate(${rot} ${f(x)} ${f(y)})" fill="${fill}" opacity="${op}"/>`;

const rose = (x, y, size, base, highlight) => {
  let petals = '';
  for (let layer = 0; layer < 3; layer += 1) {
    const count = 7 + layer * 2;
    const radius = size * (0.72 - layer * 0.19);
    for (let i = 0; i < count; i += 1) {
      const angle = (360 / count) * i + layer * 17;
      const cx = x + Math.cos((angle * Math.PI) / 180) * radius * 0.25;
      const cy = y + Math.sin((angle * Math.PI) / 180) * radius * 0.25;
      petals += `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(radius * 0.43)}" ry="${f(radius * 0.66)}"
        transform="rotate(${angle} ${f(cx)} ${f(cy)})" fill="${layer % 2 ? highlight : base}" stroke="#fff9f0" stroke-opacity=".3" stroke-width="2"/>`;
    }
  }
  return `<g>${petals}<circle cx="${x}" cy="${y}" r="${f(size * .25)}" fill="${highlight}"/>
    <path d="M${x - size * .12} ${y + size * .06}q${size * .14} ${-size * .22} ${size * .31} 0q${-size * .12} ${size * .2} ${-size * .31} ${size * .12}" fill="none" stroke="${base}" stroke-width="4"/></g>`;
};

const cloud = (x, y, k, fill) =>
  `<g fill="${fill}"><circle cx="${f(x)}" cy="${f(y)}" r="${f(44 * k)}"/><circle cx="${f(x + 62 * k)}" cy="${f(y - 20 * k)}" r="${f(58 * k)}"/><circle cx="${f(x + 130 * k)}" cy="${f(y)}" r="${f(46 * k)}"/><rect x="${f(x)}" y="${f(y)}" width="${f(130 * k)}" height="${f(46 * k)}"/></g>`;

/* --------------------------------- motifs --------------------------------- */

const motifs = {
  confetti(P) {
    const r = rng(7);
    const cols = [P.mid, P.alt1, P.alt2, P.soft, P.deep];
    let out = `<circle cx="70" cy="90" r="190" fill="${P.soft}" opacity="0.7"/><circle cx="1030" cy="1440" r="210" fill="${P.soft}" opacity="0.7"/>`;
    for (let i = 0; i < 90; i += 1) {
      const x = r() * W;
      const y = r() * H;
      if (inCentre(x, y, 10)) continue;
      const c = cols[Math.floor(r() * cols.length)];
      const k = r();
      const rot = Math.floor(r() * 180);
      if (k < 0.4) out += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(6 + r() * 11)}" fill="${c}"/>`;
      else if (k < 0.75) out += `<rect x="${f(x)}" y="${f(y)}" width="${f(8 + r() * 6)}" height="${f(24 + r() * 14)}" rx="3" transform="rotate(${rot} ${f(x)} ${f(y)})" fill="${c}"/>`;
      else out += `<path d="M${f(x)} ${f(y)}l${f(18)} ${f(30)}h${f(-36)}z" transform="rotate(${rot} ${f(x)} ${f(y)})" fill="${c}"/>`;
    }
    return out;
  },

  balloons(P) {
    const cluster = (cx, cy, items) =>
      items
        .map(([dx, dy, rx, col, tx]) => {
          const x = cx + dx;
          const y = cy + dy;
          return `<path d="M${f(x)} ${f(y + rx * 1.3)}C${f(x + tx)} ${f(y + 200)} ${f(x - tx)} ${f(y + 320)} ${f(x + tx * 0.4)} ${f(y + 420)}" stroke="${P.deep}" stroke-width="2.5" fill="none" opacity="0.6"/>
          <ellipse cx="${f(x)}" cy="${f(y)}" rx="${rx}" ry="${f(rx * 1.22)}" fill="${col}"/>
          <ellipse cx="${f(x - rx * 0.35)}" cy="${f(y - rx * 0.45)}" rx="${f(rx * 0.16)}" ry="${f(rx * 0.3)}" fill="#fff" opacity="0.35" transform="rotate(25 ${f(x - rx * 0.35)} ${f(y - rx * 0.45)})"/>
          <path d="M${f(x - 9)} ${f(y + rx * 1.22 + 10)}l9 -12 9 12z" fill="${col}"/>`;
        })
        .join('');
    return (
      cluster(930, 120, [[0, 0, 62, P.mid, 14], [-92, 38, 52, P.alt1, -18], [78, 70, 48, P.alt2, 22]]) +
      cluster(120, 1180, [[0, 0, 54, P.alt2, 12], [78, 52, 46, P.mid, -14]]) +
      `<circle cx="1000" cy="1400" r="120" fill="${P.soft}" opacity="0.6"/>`
    );
  },

  florals(P, o = {}) {
    let out = '';
    // climbing vine along the left edge
    let d = 'M50 1500';
    for (let y = 1480; y >= 620; y -= 20) d += `L${f(52 + 24 * Math.sin(y / 85))} ${y}`;
    out += `<path d="${d}" stroke="${P.deep}" stroke-width="5" fill="none" stroke-linecap="round" opacity="0.75"/>`;
    let side = 1;
    for (let y = 1440; y >= 660; y -= 62) {
      const x = 52 + 24 * Math.sin(y / 85);
      out += leaf(x + side * 26, y, 62, side * 55, y % 124 === 0 ? P.mid : P.alt1, 0.9);
      side *= -1;
    }
    out += flower(70, 640, 30, P.soft, P.mid);
    out += flower(88, 1400, 36, P.soft, P.mid);
    // top-right spray
    out += `<path d="M1090 40C980 90 930 150 900 250" stroke="${P.deep}" stroke-width="5" fill="none" stroke-linecap="round" opacity="0.75"/>`;
    out += leaf(1000, 100, 70, 110, P.alt1, 0.9) + leaf(950, 160, 66, 130, P.mid, 0.9) + leaf(920, 220, 58, 150, P.alt1, 0.9);
    out += flower(1000, 190, 52, P.soft, P.mid) + flower(900, 110, 38, P.mid, P.bg) + flower(1040, 300, 30, P.soft, P.mid);
    return o.flip ? `<g transform="translate(${W} 0) scale(-1 1)">${out}</g>` : out;
  },

  arch(P) {
    return `
      <path d="M80 1450V575A460 460 0 0 1 1000 575V1450Z" fill="#fffdf8" opacity=".62"/>
      <path d="M66 1450V565A474 474 0 0 1 1014 565V1450" fill="none" stroke="url(#foilGold)" stroke-width="4"/>
      <path d="M88 1450V575A452 452 0 0 1 992 575V1450" fill="none" stroke="${P.mid}" stroke-width="1.5"/>
      <path d="M106 1450V585A434 434 0 0 1 974 585V1450" fill="none" stroke="${P.soft}" stroke-width="2"/>
      <path d="M540 60c-18 25-18 45 0 62 18-17 18-37 0-62zm0 20c-5 8-5 15 0 21 5-6 5-13 0-21z" fill="url(#foilGold)"/>
      <circle cx="540" cy="127" r="4" fill="${P.mid}"/>`;
  },

  gardenWreath(P) {
    let left = '';
    let right = '';
    for (let y = 260; y <= 1260; y += 92) {
      const shift = Math.sin(y / 150) * 28;
      left += `<path d="M98 ${y + 50}q${-18 + shift} -35 7 -70" fill="none" stroke="${P.deep}" stroke-width="3" stroke-linecap="round"/>
        ${leaf(82 + shift, y + 14, 42, -52, y % 2 ? P.mid : P.alt1, .84)}
        ${leaf(112, y - 2, 34, 48, P.soft, .85)}`;
      right += `<path d="M982 ${y + 50}q${18 - shift} -35 -7 -70" fill="none" stroke="${P.deep}" stroke-width="3" stroke-linecap="round"/>
        ${leaf(998 - shift, y + 14, 42, 52, y % 2 ? P.mid : P.alt1, .84)}
        ${leaf(968, y - 2, 34, -48, P.soft, .85)}`;
      if (y % 184 === 76) {
        left += flower(94, y, 18, P.soft, P.mid);
        right += flower(986, y, 18, P.soft, P.mid);
      }
    }
    return `<rect x="50" y="50" width="980" height="1400" fill="none" stroke="${P.mid}" stroke-width="1.4"/>
      <rect x="62" y="62" width="956" height="1376" fill="none" stroke="${P.soft}" stroke-width="2"/>
      ${left}${right}
      <path d="M260 166q280-68 560 0" fill="none" stroke="${P.deep}" stroke-width="2"/>
      ${flower(540, 150, 26, P.soft, P.mid)}${leaf(490, 158, 42, -55, P.mid)}${leaf(590, 158, 42, 55, P.alt1)}`;
  },

  crescentBouquet(P) {
    const bloom = (x, y, size, tint, rotation) =>
      `<g transform="rotate(${rotation} ${x} ${y})">${flower(x, y, size, tint, P.mid)}
        ${leaf(x - size, y + size, size * 1.65, -52, P.deep, .88)}
        ${leaf(x + size * .85, y + size * .7, size * 1.4, 48, P.alt1, .88)}</g>`;
    return `<path d="M66 1435V585A474 474 0 0 1 1014 585V1435" fill="none" stroke="url(#foilGold)" stroke-width="2"/>
      <path d="M84 1435V592A456 456 0 0 1 996 592V1435" fill="none" stroke="${P.mid}" stroke-width="1"/>
      <path d="M0 0h1080v1500H0z" fill="none" stroke="${P.soft}" stroke-width="24" opacity=".55"/>
      ${bloom(76, 1420, 37, P.soft, -15)}${bloom(124, 1345, 28, P.alt1, 18)}
      ${bloom(185, 1400, 23, P.soft, -8)}${bloom(1010, 92, 31, P.soft, 18)}
      ${bloom(958, 148, 23, P.alt1, -8)}
      <path d="M45 1450q80-12 165-84m738-1250q68-18 102-92" fill="none" stroke="${P.deep}" stroke-width="3" stroke-linecap="round"/>`;
  },

  roseGarden(P) {
    const corner = (x, y, flip = false) => {
      const transform = flip ? `translate(${x} ${y}) scale(-1 1)` : `translate(${x} ${y})`;
      return `<g transform="${transform}">
        <path d="M0 0c34 55 74 105 145 148M28 34q-3 42 38 55m-2-29q38-19 58 11m-20 1q-4 40 31 54" fill="none" stroke="${P.deep}" stroke-width="4" stroke-linecap="round"/>
        ${leaf(34, 75, 58, -48, P.mid)}${leaf(92, 105, 50, 51, P.alt1)}${leaf(127, 145, 44, -46, P.mid)}
        ${flower(67, 57, 34, P.soft, P.mid)}${flower(139, 151, 24, P.alt1, P.deep)}
        <path d="M20 20q10 40 47 37" fill="none" stroke="url(#foilGold)" stroke-width="2"/></g>`;
    };
    return `<rect x="46" y="46" width="988" height="1408" rx="8" fill="none" stroke="url(#foilGold)" stroke-width="3"/>
      <rect x="60" y="60" width="960" height="1380" rx="5" fill="none" stroke="${P.mid}" stroke-width="1.3"/>
      ${corner(76, 76)}${corner(1004, 1424, true)}
      <path d="M270 166h210m120 0h210" stroke="url(#foilGold)" stroke-width="2"/>
      <path d="M540 148c-16 17-16 34 0 51 16-17 16-34 0-51z" fill="${P.mid}"/>`;
  },

  gildedFrame(P) {
    return `
      <rect x="48" y="48" width="984" height="1404" rx="8" fill="none" stroke="${P.mid}" stroke-width="3"/>
      <rect x="62" y="62" width="956" height="1376" rx="5" fill="none" stroke="${P.alt1}" stroke-width="1.5"/>
      <path d="M470 150h-90m230 0h-90" stroke="${P.mid}" stroke-width="2"/>
      <path d="M540 133l18 17-18 17-18-17z" fill="${P.mid}"/>
      <circle cx="540" cy="150" r="35" fill="none" stroke="${P.mid}" stroke-width="1.5"/>`;
  },

  africanGeometry(P) {
    const band = (y) => Array.from({ length: 14 }, (_, i) => {
      const x = 70 + i * 72;
      return `<path d="M${x} ${y}l18 20-18 20-18-20z" fill="none" stroke="${P.mid}" stroke-width="2"/>
        <path d="M${x + 25} ${y + 5}l13 15-13 15-13-15z" fill="${P.alt1}" opacity="0.72"/>`;
    }).join('');
    return `<rect x="42" y="42" width="996" height="1416" fill="none" stroke="${P.deep}" stroke-width="2"/>
      <rect x="57" y="57" width="966" height="1386" fill="none" stroke="${P.mid}" stroke-width="1"/>
      ${band(118)}${band(1340)}
      <path d="M110 240v980M970 240v980" stroke="${P.mid}" stroke-width="2" opacity="0.55"/>`;
  },

  quietVows(P) {
    return `
      <rect x="72" y="72" width="936" height="1356" fill="none" stroke="${P.mid}" stroke-width="2"/>
      <rect x="87" y="87" width="906" height="1326" fill="none" stroke="${P.deep}" stroke-width="1" opacity=".55"/>
      <path d="M420 165h110m20 0h110" stroke="${P.mid}" stroke-width="1.5"/>
      <circle cx="540" cy="165" r="5" fill="${P.mid}"/>
      <path d="M512 139l28 26-28 26m56-52-28 26 28 26" fill="none" stroke="${P.mid}" stroke-width="1.25" opacity=".75"/>`;
  },

  heirloomEngraving(P) {
    const corner = (x, y, sx, sy) => `<g transform="translate(${x} ${y}) scale(${sx} ${sy})" fill="none" stroke="${P.mid}" stroke-linecap="round">
      <path d="M0 180C0 70 70 0 180 0M20 130C45 70 70 45 130 20M42 110C55 75 75 55 110 42" stroke-width="3"/>
      <path d="M15 88c35-4 49-18 53-53 27 25 31 52 4 78-22 20-48 12-57-25z" fill="${P.soft}" stroke-width="2"/>
      <circle cx="91" cy="90" r="12" fill="${P.mid}" stroke="none"/>
    </g>`;
    return `
      <rect x="48" y="48" width="984" height="1404" fill="none" stroke="${P.mid}" stroke-width="2"/>
      <rect x="62" y="62" width="956" height="1376" fill="none" stroke="${P.mid}" stroke-width="1" opacity=".55"/>
      ${corner(75, 75, 1, 1)}${corner(1005, 75, -1, 1)}
      ${corner(75, 1425, 1, -1)}${corner(1005, 1425, -1, -1)}
      <path d="M470 175h140M485 181h110" stroke="${P.mid}" stroke-width="1"/>
      <path d="M540 162l13 13-13 13-13-13z" fill="${P.mid}"/>`;
  },

  deco(P) {
    const corner = (x, y, sx, sy) =>
      `<path transform="translate(${x} ${y}) scale(${sx} ${sy})" d="M0 120V30L30 0H120" fill="none" stroke="${P.mid}" stroke-width="3"/>
       <path transform="translate(${x} ${y}) scale(${sx} ${sy})" d="M14 120V40L40 14H120" fill="none" stroke="${P.mid}" stroke-width="1.5" opacity="0.7"/>`;
    return `
      <rect x="40" y="40" width="1000" height="1420" fill="none" stroke="${P.mid}" stroke-width="1.5" opacity="0.6"/>
      ${corner(40, 40, 1, 1)}${corner(1040, 40, -1, 1)}${corner(40, 1460, 1, -1)}${corner(1040, 1460, -1, -1)}
      <path d="M170 170H470M610 170H910" stroke="${P.mid}" stroke-width="2"/>
      <path d="M540 146l24 24-24 24-24-24z" fill="${P.mid}"/>
      <path d="M492 170l10 10 10-10-10-10zM568 170l10 10 10-10-10-10z" fill="${P.alt1}"/>
      <path d="M170 176H470M610 176H910" stroke="${P.mid}" stroke-width="0.8" opacity="0.7"/>
      <path d="M440 1455h200" stroke="${P.mid}" stroke-width="2"/>`;
  },

  hearts(P) {
    return (
      `<circle cx="1000" cy="130" r="170" fill="${P.soft}" opacity="0.75"/>` +
      heart(930, 150, 74, { stroke: P.mid, sw: 5, rot: -10 }) +
      heart(1000, 210, 50, { fill: P.mid, rot: 12 }) +
      heart(120, 120, 24, { fill: P.alt1, rot: -18 }) +
      heart(200, 190, 14, { fill: P.mid, rot: 10 }) +
      heart(110, 1370, 46, { fill: P.alt1, rot: -14, op: 0.9 }) +
      heart(60, 1290, 24, { stroke: P.mid, sw: 4, rot: 8 }) +
      heart(990, 1400, 32, { fill: P.mid, rot: 14, op: 0.9 }) +
      heart(1030, 1320, 16, { fill: P.soft })
    );
  },

  rings(P) {
    const bracket = (x, y, sx, sy) => `<path transform="translate(${x} ${y}) scale(${sx} ${sy})" d="M0 110V0H110" fill="none" stroke="${P.mid}" stroke-width="4"/>`;
    return `
      ${bracket(56, 56, 1, 1)}${bracket(1024, 56, -1, 1)}${bracket(56, 1444, 1, -1)}${bracket(1024, 1444, -1, -1)}
      <circle cx="502" cy="150" r="54" fill="none" stroke="${P.mid}" stroke-width="8"/>
      <circle cx="578" cy="150" r="54" fill="none" stroke="${P.deep}" stroke-width="8"/>
      <path d="M502 96a54 54 0 0 1 38 15" stroke="${P.mid}" stroke-width="8" fill="none"/>
      <path d="M540 82l11 14-11 14-11-14z" fill="${P.alt1}"/>
      <path d="M170 150H380M700 150H910" stroke="${P.soft}" stroke-width="3"/>
      ${star4(940, 1370, 26, P.mid)}${star4(130, 1300, 16, P.alt1)}`;
  },

  sparkle(P) {
    const r = rng(21);
    const cols = [P.mid, P.alt1, P.soft, P.deep];
    let out = '';
    for (let i = 0; i < 38; i += 1) {
      const x = r() * W;
      const y = r() * H;
      if (inCentre(x, y, 6)) continue;
      const c = cols[Math.floor(r() * cols.length)];
      if (r() < 0.7) out += star4(x, y, 12 + r() * 34, c);
      else out += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(3 + r() * 5)}" fill="${c}"/>`;
    }
    return out + `<circle cx="960" cy="110" r="140" fill="${P.soft}" opacity="0.6"/>`;
  },

  bunting(P) {
    const cols = [P.mid, P.alt1, P.soft, P.alt2, P.deep];
    let out = `<path d="M-20 56Q540 176 1100 56" stroke="${P.deep}" stroke-width="4" fill="none"/>`;
    for (let i = 0; i < 12; i += 1) {
      const t = (i + 0.5) / 12;
      const x = -20 + 1120 * t;
      const y = (1 - t) ** 2 * 56 + 2 * (1 - t) * t * 176 + t ** 2 * 56;
      const slope = (2 * (1 - t) * (176 - 56) + 2 * t * (56 - 176)) / 1120;
      const rot = (Math.atan(slope) * 180) / Math.PI;
      out += `<path transform="rotate(${f(rot)} ${f(x)} ${f(y)})" d="M${f(x - 38)} ${f(y)}h76l-38 84z" fill="${cols[i % cols.length]}"/>`;
    }
    for (let i = 0; i < 9; i += 1) out += `<circle cx="${70 + i * 117}" cy="1456" r="${i % 2 ? 6 : 10}" fill="${cols[(i + 2) % cols.length]}"/>`;
    return out;
  },

  moonstars(P) {
    return `
      <circle cx="170" cy="150" r="76" fill="${P.mid}"/><circle cx="206" cy="128" r="66" fill="${P.bg}"/>
      ${star4(330, 90, 18, P.alt1)}${star4(900, 120, 30, P.mid)}${star4(990, 230, 16, P.alt1)}${star4(70, 300, 14, P.mid)}
      <circle cx="270" cy="210" r="5" fill="${P.soft}"/><circle cx="800" cy="60" r="5" fill="${P.soft}"/>
      ${cloud(-40, 1440, 1.1, P.soft)}${cloud(850, 1455, 1, P.soft)}`;
  },

  scallop(P) {
    let out = '';
    for (let row = 0; row < 2; row += 1) {
      const y = row === 0 ? 4 : H - 4;
      for (let i = 0; i < 12; i += 1) {
        const x = 45 + i * 90;
        out += `<circle cx="${x}" cy="${y}" r="62" fill="${P.mid}"/><circle cx="${x}" cy="${y}" r="46" fill="${P.bg}"/><circle cx="${x}" cy="${y}" r="30" fill="${P.soft}"/>`;
      }
    }
    return out + `<path d="M38 180V1320M1042 180V1320" stroke="${P.soft}" stroke-width="3" stroke-dasharray="2 12" stroke-linecap="round"/>`;
  },

  sunset(P) {
    const cols = [P.soft, P.alt1, P.mid, P.deep];
    let out = '';
    cols.forEach((c, i) => {
      out += `<circle cx="540" cy="-6" r="${230 - i * 52}" fill="${c}"/>`;
    });
    out += `<path d="M110 232H340M740 232H970" stroke="${P.mid}" stroke-width="3"/><path d="M180 248H300M780 248H900" stroke="${P.soft}" stroke-width="3"/>`;
    out += `<circle cx="70" cy="1380" r="140" fill="${P.soft}" opacity="0.7"/><circle cx="1020" cy="1230" r="80" fill="${P.soft}" opacity="0.6"/>`;
    return out;
  },

  waves(P, o = {}) {
    const wave = (y, amp, fill, up) =>
      `<path d="M0 ${y}Q90 ${y - amp} 180 ${y}T360 ${y}T540 ${y}T720 ${y}T900 ${y}T1080 ${y}V${up ? 0 : H}H0Z" fill="${fill}"/>`;
    const bottom = wave(1442, 16, P.soft) + wave(1462, 14, P.alt1) + wave(1482, 12, P.mid);
    const top = wave(58, -14, P.soft, true) + wave(38, -12, P.alt1, true) + wave(18, -10, P.mid, true);
    return o.flip ? bottom + top + `<circle cx="990" cy="180" r="70" fill="${P.soft}" opacity="0.7"/>` : bottom + top;
  },

  cap(P) {
    return `
      <path d="M440 150V204Q540 244 640 204V150Z" fill="${P.deep}"/>
      <path d="M540 56L720 118 540 182 360 118Z" fill="${P.text}"/>
      <path d="M540 118L706 124V214" stroke="${P.mid}" stroke-width="5" fill="none" stroke-linecap="round"/>
      <rect x="696" y="206" width="20" height="46" rx="6" fill="${P.mid}"/>
      ${star4(200, 120, 26, P.mid)}${star4(880, 90, 18, P.alt1)}${star4(980, 210, 12, P.mid)}${star4(110, 230, 12, P.alt1)}
      <circle cx="60" cy="1400" r="120" fill="${P.soft}" opacity="0.7"/><circle cx="1030" cy="1330" r="90" fill="${P.soft}" opacity="0.7"/>`;
  },

  graduation(P, { layout } = {}) {
    const gold = '#b28a47';
    const navy = '#18243a';
    const cap = (x, y, scale = 1, fill = '#171a20') => `<g transform="translate(${x} ${y}) scale(${scale})">
      <path d="M0 42L110 0l110 42-110 43z" fill="${fill}" stroke="#c6a45e" stroke-width="2"/>
      <path d="M35 55v48q75 46 150 0V55l-75 29z" fill="${fill}"/>
      <path d="M110 42l98 4v68" fill="none" stroke="#c6a45e" stroke-width="5"/>
      <circle cx="208" cy="118" r="8" fill="#c6a45e"/>
      <path d="M208 126v34m-9-3 9 10 9-10" fill="none" stroke="#c6a45e" stroke-width="5" stroke-linecap="round"/>
    </g>`;
    const diploma = (x, y, scale = 1) => `<g transform="translate(${x} ${y}) rotate(-16) scale(${scale})">
      <rect x="0" y="12" width="215" height="66" rx="32" fill="#fffdf8" stroke="#d5c7aa" stroke-width="4"/>
      <path d="M24 28h135m-135 16h92" stroke="#d8cfbf" stroke-width="4" stroke-linecap="round"/>
      <circle cx="170" cy="45" r="22" fill="${gold}"/><path d="M157 61l-7 43 20-12 17 17-3-47" fill="${navy}"/>
      <circle cx="170" cy="45" r="12" fill="none" stroke="#f4e4bc" stroke-width="3"/>
    </g>`;
    if (layout === 'minimal-luxury') {
      return `<rect x="40" y="40" width="1000" height="1420" fill="none" stroke="${gold}" stroke-width="3"/>
        <rect x="55" y="55" width="970" height="1390" fill="none" stroke="${P.deep}" stroke-opacity=".35" stroke-width="1.5"/>
        <path d="M150 215h255m320 0h205" stroke="${gold}" stroke-width="2"/>
        ${cap(840, 98, .62, '#14181d')}
        <circle cx="120" cy="1300" r="120" fill="${gold}" opacity=".06"/>`;
    }
    if (layout === 'modern-celebration') {
      return `<path d="M-20 1110Q270 1040 550 1120T1100 1090V1510H-20Z" fill="${gold}" opacity=".18"/>
        <path d="M-20 1175Q260 1085 560 1170T1100 1145" fill="none" stroke="${gold}" stroke-width="8" opacity=".55"/>
        <g opacity=".92">${cap(850, 48, .55, '#15171c')}${diploma(82, 45, .48)}</g>
        <circle cx="930" cy="260" r="145" fill="${gold}" opacity=".07"/>
        <path d="M105 150h190m490 0h190" stroke="${gold}" stroke-width="2"/>`;
    }
    return `<path d="M0 0h270Q210 60 250 140T0 270Z" fill="${navy}"/>
      <path d="M0 0h292Q230 66 267 150T0 300" fill="none" stroke="${gold}" stroke-width="8"/>
      <rect x="48" y="48" width="984" height="1404" fill="none" stroke="${gold}" stroke-width="3"/>
      <rect x="62" y="62" width="956" height="1376" fill="none" stroke="${navy}" stroke-opacity=".38" stroke-width="1.5"/>
      ${cap(830, 88, .68, navy)}${diploma(82, 1220, .62)}
      <path d="M108 1190h250m365 0h250" stroke="${gold}" stroke-width="2"/>`;
  },

  engagement(P, { style = 'luxury' } = {}) {
    const gold = '#b7975a';
    const burgundy = P.deep;
    const arch = `<path d="M170 1060V340a370 270 0 0 1 740 0v720" fill="none" stroke="${gold}" stroke-width="2"/>`;
    const frame = `<rect x="72" y="72" width="936" height="1390" fill="none" stroke="${gold}" stroke-width="2"/><rect x="82" y="82" width="916" height="1370" fill="none" stroke="${gold}" opacity=".45"/>`;
    const branch = (x, y, flip = false) => `<g transform="translate(${x} ${y}) scale(${flip ? -.65 : .65} .65)">
      <path d="M0 0Q48 -130 118 -260M25 -76Q-8 -140 -16 -180M60 -162Q110 -176 134 -215" fill="none" stroke="${gold}" stroke-width="3"/>
      ${leaf(4, -93, 82, -48, burgundy, .75)}${leaf(45, -140, 70, 38, '#88927c', .8)}
      ${leaf(75, -195, 72, -40, burgundy, .75)}${leaf(110, -231, 66, 35, '#a6ae9b', .85)}
      <circle cx="128" cy="-215" r="5" fill="${gold}"/><circle cx="-16" cy="-180" r="5" fill="${gold}"/>
    </g>`;
    const floral = (x, y, scale = 1) => `<g transform="translate(${x} ${y}) scale(${scale})">
      ${leaf(-60, 10, 110, -55, '#829078')}${leaf(58, 18, 110, 50, '#a6ae98')}
      ${rose(0, 0, 86, burgundy, P.mid)}${rose(-70, -35, 48, '#e8d9c9', '#fffaf1')}${rose(68, -38, 54, P.deep, P.mid)}
    </g>`;
    const rings = `<g transform="translate(540 590) rotate(-17) scale(.55)" fill="none" stroke="${gold}" stroke-width="5">
      <ellipse cx="-24" cy="0" rx="39" ry="25"/><ellipse cx="24" cy="0" rx="39" ry="25"/>
    </g>`;
    const ribbon = `<linearGradient id="engagementRibbon" x1="0" y1="0" x2="0.7" y2="1"><stop stop-color="${burgundy}"/><stop offset=".48" stop-color="${P.mid}"/><stop offset=".7" stop-color="${burgundy}"/><stop offset="1" stop-color="${P.deep}"/></linearGradient>
      <path d="M-25 90C110 -20 180 38 290 -20L370 -20C210 110 142 30 -25 210Z" fill="url(#engagementRibbon)"/>
      <path d="M-12 123C100 45 150 70 245 14" fill="none" stroke="#f4d6be" stroke-opacity=".5" stroke-width="3"/>
      <path d="M1080 970C1000 1080 1050 1220 1080 1280" fill="none" stroke="#e9ddc9" stroke-width="54" opacity=".8"/>`;
    const wallpaper = `<pattern id="engagementWallpaper" width="100" height="100" patternUnits="userSpaceOnUse">
      <path d="M50 4C8 28 8 70 50 96C92 70 92 28 50 4ZM50 22Q20 50 50 78Q80 50 50 22Z" fill="none" stroke="${gold}" stroke-opacity=".13" stroke-width="2"/>
      </pattern><rect width="1080" height="1500" fill="url(#engagementWallpaper)"/>`;
    const seal = `<g transform="translate(540 1470)"><circle r="23" fill="${burgundy}" stroke="${gold}" stroke-width="2"/><path d="M-10 0h20M0-10v20" stroke="${gold}" stroke-width="2"/></g>`;
    if (style === 'luxury' || style === 'satin' || style === 'burgundy') {
      const extra = style === 'satin'
        ? `<path d="M0 1260Q110 1350 250 1500" fill="none" stroke="#e9ddc9" stroke-width="65" opacity=".8"/>`
        : style === 'burgundy' ? frame : '';
      return `${arch}${ribbon}${branch(1000, 630, true)}${branch(70, 1040)}${seal}${extra}`;
    }
    if (style === 'traditional' || style === 'floral' || style === 'vintage') {
      const extra = style === 'floral' ? `${floral(80, 320, .65)}${floral(1000, 320, .65)}`
        : style === 'vintage' ? `<rect x="95" y="95" width="890" height="1310" fill="none" stroke="${gold}" stroke-dasharray="3 9"/>` : '';
      return `${wallpaper}${frame}${rings}${floral(70, 1120, .9)}${floral(1010, 1130, 1)}${branch(65, 900)}${branch(1015, 900, true)}${extra}`;
    }
    if (style === 'botanical' || style === 'emerald' || style === 'champagne') {
      const extra = style === 'emerald' ? `<path d="M0 0h32v1500H0zm1048 0h32v1500h-32z" fill="#284c3b"/>`
        : style === 'champagne' ? `<path d="M0 0h1080v42H0zm0 1410h1080v90H0z" fill="#e9ddc9" opacity=".65"/>`
          : branch(1005, 1040, true);
      return `${arch}${branch(1020, 480, true)}${branch(70, 1020)}${floral(65, 1080, .65)}${floral(1015, 1080, .65)}${extra}`;
    }
    if (style === 'rings' || style === 'classic' || style === 'blush') {
      const extra = style === 'blush' ? `<rect x="20" y="20" width="1040" height="1460" fill="none" stroke="#dfc0ba" stroke-width="24"/>`
        : style === 'classic' ? `${star4(540, 115, 15, gold)}${star4(540, 1400, 15, gold)}` : '';
      return `${frame}${rings}${floral(75, 1100, .65)}${floral(1005, 1100, .65)}<path d="M250 115h580M250 1400h580" stroke="${gold}" stroke-width="2"/>${extra}`;
    }
    if (style === 'islamic') {
      return `${arch}<path d="M170 340Q170 205 370 160L540 76 710 160Q910 205 910 340" fill="none" stroke="${gold}" stroke-width="3"/>
        ${branch(75, 1000)}${branch(1005, 1000, true)}${star4(540, 110, 16, gold)}`;
    }
    if (style === 'modern') {
      return `<path d="M0 0h230v1500H0z" fill="${P.soft}" opacity=".48"/><path d="M220 0v1500M870 80v1340" stroke="${gold}" stroke-width="3"/>
        ${branch(1030, 490, true)}${floral(80, 1100, .65)}`;
    }
    return `${frame}<path d="M345 112h390M345 1390h390" stroke="${gold}" stroke-width="3"/>${star4(540, 115, 13, gold)}`;
  },

  plane(P) {
    return `
      <path d="M70 250C250 60 520 300 800 180" stroke="${P.deep}" stroke-width="4" fill="none" stroke-dasharray="3 16" stroke-linecap="round"/>
      <g transform="translate(830 150) rotate(-14)">
        <path d="M0 0L170 -50L70 48Z" fill="${P.mid}"/>
        <path d="M0 0L70 48L58 12Z" fill="${P.deep}"/>
        <path d="M170 -50L58 12" stroke="${P.bg}" stroke-width="3" opacity="0.7"/>
      </g>
      ${cloud(60, 140, 0.8, P.soft)}${cloud(900, 280, 0.55, P.soft)}${cloud(-30, 1420, 1, P.soft)}${cloud(860, 1450, 0.9, P.soft)}`;
  },

  cross(P) {
    let rays = '';
    for (let a = 190; a <= 350; a += 16) {
      const rad = (a * Math.PI) / 180;
      rays += `<path d="M${f(540 + Math.cos(rad) * 104)} ${f(125 + Math.sin(rad) * 104)}L${f(540 + Math.cos(rad) * 150)} ${f(125 + Math.sin(rad) * 150)}" stroke="${P.soft}" stroke-width="5" stroke-linecap="round"/>`;
    }
    return `${rays}
      <rect x="520" y="48" width="40" height="160" rx="4" fill="${P.mid}"/><rect x="474" y="98" width="132" height="40" rx="4" fill="${P.mid}"/>
      ${star4(150, 150, 20, P.alt1)}${star4(930, 170, 24, P.mid)}${star4(990, 60, 12, P.alt1)}
      <circle cx="60" cy="1390" r="130" fill="${P.soft}" opacity="0.7"/><circle cx="1040" cy="1400" r="100" fill="${P.soft}" opacity="0.7"/>`;
  },

  weddingFloral(P) {
    const leafSpray = (x, y, scale, flip = false) => {
      const direction = flip ? -1 : 1;
      let leaves = `<path d="M${x} ${y + 230 * scale}Q${x + 55 * direction * scale} ${y + 110 * scale} ${x + 135 * direction * scale} ${y}" fill="none" stroke="#526348" stroke-width="${4 * scale}"/>`;
      for (let i = 0; i < 7; i += 1) {
        const yy = y + (26 + i * 27) * scale;
        const xx = x + direction * (18 + i * 15) * scale;
        leaves += `<ellipse cx="${xx}" cy="${yy}" rx="${24 * scale}" ry="${10 * scale}" transform="rotate(${direction * -36} ${xx} ${yy})" fill="${i % 2 ? '#829174' : '#a6a18a'}"/>
          <ellipse cx="${x + direction * (48 + i * 11) * scale}" cy="${yy + 13 * scale}" rx="${23 * scale}" ry="${9 * scale}" transform="rotate(${direction * 38} ${x + direction * (48 + i * 11) * scale} ${yy + 13 * scale})" fill="${i % 2 ? '#64765b' : '#9a9b82'}"/>`;
      }
      return leaves;
    };
    return `<rect x="34" y="34" width="1012" height="1432" rx="5" fill="none" stroke="url(#foilGold)" stroke-width="3"/>
      <rect x="49" y="49" width="982" height="1402" rx="4" fill="none" stroke="${P.mid}" stroke-width="1.5"/>
      <path d="M390 112h120m60 0h120" stroke="url(#foilGold)" stroke-width="2"/>
      <path d="M540 101l11 11-11 11-11-11z" fill="url(#foilGold)"/>
      ${leafSpray(25, 115, .95)}${leafSpray(1050, 60, .92, true)}
      ${rose(100, 145, 55, '#7b1835', '#d47b85')}
      ${rose(1000, 155, 62, '#a32e45', '#efc3ab')}
      ${rose(104, 1190, 69, '#78172f', '#d58a92')}
      ${rose(980, 1370, 56, '#a52e45', '#efc8b2')}
      ${rose(45, 1360, 39, '#c46b68', '#f0d9c0')}
      <path d="M58 260q25 100 8 190M1022 300q-24 110-4 180M68 1000q18 82 0 142M1000 1040q-18 80 0 130" fill="none" stroke="#a79572" stroke-opacity=".6" stroke-width="2"/>`;
  },

  weddingBurgundy(P) {
    const flower = (x, y, size, tint, light) => {
      let out = '';
      for (let layer = 0; layer < 3; layer += 1) {
        const count = 6 + layer * 2;
        for (let i = 0; i < count; i += 1) {
          const a = i * 360 / count + layer * 19;
          const r = size * (.55 - layer * .13);
          const px = x + Math.cos(a * Math.PI / 180) * r * .24;
          const py = y + Math.sin(a * Math.PI / 180) * r * .24;
          out += `<ellipse cx="${f(px)}" cy="${f(py)}" rx="${f(r * .43)}" ry="${f(r * .66)}" transform="rotate(${a} ${f(px)} ${f(py)})" fill="${layer % 2 ? light : tint}" stroke="#fff" stroke-opacity=".38" stroke-width="2"/>`;
        }
      }
      return `${out}<circle cx="${x}" cy="${y}" r="${size * .2}" fill="#d9b77d"/>`;
    };
    const leaf = (x, y, rx, rot, color) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${rx * .38}" transform="rotate(${rot} ${x} ${y})" fill="${color}"/>`;
    let foliage = `<path d="M25 210C145 320 12 490 170 640S28 950 178 1125s-34 235-72 305" fill="none" stroke="#60725d" stroke-width="8"/>`;
    for (let i = 0; i < 10; i += 1) {
      const y = 240 + i * 108;
      const x = 70 + Math.sin(i * 1.5) * 55;
      foliage += leaf(x - 24, y, 44, -42, i % 2 ? '#879783' : '#aeb8a4');
      foliage += leaf(x + 25, y + 34, 39, 43, i % 2 ? '#9dab9a' : '#6d806a');
    }
    foliage += flower(84, 450, 62, '#d98291', '#f4c9c5');
    foliage += flower(156, 610, 42, '#861f3c', '#d9818d');
    foliage += flower(70, 760, 58, '#b34a61', '#f2b6b7');
    foliage += flower(170, 930, 48, '#851e39', '#d6848d');
    foliage += flower(75, 1100, 52, '#d7848f', '#f3cec5');
    foliage += flower(158, 1240, 40, '#7d1b37', '#d08089');
    return `<rect x="0" y="0" width="${W}" height="${H}" fill="#fffefd"/>
      <rect x="52" y="0" width="112" height="${H}" fill="#74152f"/>
      <rect x="164" y="0" width="9" height="${H}" fill="url(#foilGold)" opacity=".85"/>
      <rect x="192" y="60" width="826" height="1380" fill="none" stroke="#e6ddd8" stroke-width="1.5"/>
      ${foliage}
      <path d="M220 1180v-885" stroke="#dfd5d0" stroke-width="1"/>`;
  },

  weddingSageMarble(P) {
    const leaf = (x, y, rx, ry, rot, color) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(${rot} ${x} ${y})" fill="${color}"/>`;
    const rose = (x, y, size) => {
      let out = '';
      for (let layer = 0; layer < 3; layer += 1) {
        const count = 7 + layer * 2;
        const radius = size * (.62 - layer * .15);
        for (let i = 0; i < count; i += 1) {
          const a = 360 / count * i + layer * 16;
          const px = x + Math.cos(a * Math.PI / 180) * radius * .2;
          const py = y + Math.sin(a * Math.PI / 180) * radius * .2;
          out += `<ellipse cx="${f(px)}" cy="${f(py)}" rx="${f(radius * .42)}" ry="${f(radius * .63)}" transform="rotate(${a} ${f(px)} ${f(py)})" fill="${layer % 2 ? '#fffdf8' : '#f1eee5'}" stroke="#d4cbb9" stroke-width="2"/>`;
        }
      }
      return `${out}<circle cx="${x}" cy="${y}" r="${size * .19}" fill="#dfd5bd"/>`;
    };
    let marble = '';
    const veins = [
      'M755 40C855 130 780 250 910 340S965 520 1080 580',
      'M765 270C860 350 815 480 930 565S990 750 1080 805',
      'M740 680C860 740 810 875 945 948S1000 1120 1080 1170',
      'M760 1110C855 1180 820 1320 940 1380S1010 1450 1070 1495',
      'M885 0C980 135 895 190 1040 275',
      'M920 850C1000 900 930 1030 1080 1085',
    ];
    veins.forEach((d, i) => {
      marble += `<path d="${d}" fill="none" stroke="${i % 2 ? '#e5ecdF' : '#8ca58e'}" stroke-width="${i % 2 ? 18 : 8}" opacity=".72"/>
        <path d="${d}" fill="none" stroke="url(#foilGold)" stroke-width="2.2" opacity=".92"/>`;
    });
    let eucalyptus = `<path d="M716 965C800 830 830 660 940 488M720 976C846 1000 932 918 1030 820" fill="none" stroke="#526f5c" stroke-width="5"/>`;
    for (let i = 0; i < 8; i += 1) {
      eucalyptus += leaf(750 + i * 27, 865 - i * 48, 34, 16, -35, i % 2 ? '#a8b8a5' : '#728c78');
      eucalyptus += leaf(796 + i * 22, 1000 - i * 27, 30, 13, 35, i % 2 ? '#dce3d6' : '#829885');
    }
    return `<rect width="${W}" height="${H}" fill="#fffefa"/>
      <path d="M746 0H1080V1500H746Z" fill="#c6d8ca"/>
      <path d="M746 0H1080V1500H746Z" fill="url(#sageStone)"/>
      ${marble}
      <rect x="724" y="0" width="18" height="${H}" fill="url(#foilGold)"/>
      <rect x="36" y="36" width="1008" height="1428" fill="none" stroke="url(#foilGold)" stroke-width="3"/>
      <rect x="51" y="51" width="978" height="1398" fill="none" stroke="#536f5d" stroke-width="1.5"/>
      ${eucalyptus}
      ${rose(756, 762, 45)}${rose(828, 730, 35)}${rose(795, 812, 27)}
      ${leaf(768, 684, 56, 20, -40, '#708775')}${leaf(820, 650, 54, 18, 38, '#9eaf9d')}
      <path d="M88 118h484m0 0h160" stroke="url(#foilGold)" stroke-width="1.5"/>`;
  },
};

/* --------------------------------- catalogue -------------------------------- */

const DESIGNS = [
  { key: 'birthday-05-burgundy-envelope', category: 'birthday', name: 'Burgundy Keepsake', birthdayLayout: 'envelope' },
  { key: 'birthday-06-sage-ribbon', category: 'birthday', name: 'Sage Ribbon', birthdayLayout: 'sage' },
  { key: 'birthday-07-velvet-bloom', category: 'birthday', name: 'Velvet Bloom', birthdayLayout: 'floral' },
  { key: 'wedding-01-floral-ivory', category: 'wedding', name: 'Rosewater Heirloom', motif: 'weddingFloral', weddingLayout: 'floral', noFlorals: true },
  { key: 'wedding-02-burgundy-editorial', category: 'wedding', name: 'Burgundy Editorial', motif: 'weddingBurgundy', weddingLayout: 'editorial', noFlorals: true },
  { key: 'wedding-03-sage-gold', category: 'wedding', name: 'Sage & Gilt', motif: 'weddingSageMarble', weddingLayout: 'sage', noFlorals: true },
  { key: 'anniversary-05-gilded-lilies', category: 'anniversary', name: 'Gilded Lilies', anniversaryLayout: 'lilies' },
  { key: 'anniversary-06-candlelit-garden', category: 'anniversary', name: 'Candlelit Garden', anniversaryLayout: 'garden' },
  { key: 'anniversary-07-forever-keepsake', category: 'anniversary', name: 'Forever Keepsake', anniversaryLayout: 'keepsake' },
  { key: 'anniversary-01-gilded-evening', category: 'anniversary', name: 'Gilded Evening', motif: 'deco', dark: true },
  { key: 'anniversary-02-keepsake-hearts', category: 'anniversary', name: 'Keepsake Hearts', motif: 'hearts' },
  { key: 'anniversary-03-evergreen-wreath', category: 'anniversary', name: 'Evergreen Wreath', motif: 'gardenWreath' },
  { key: 'anniversary-04-quiet-vows', category: 'anniversary', name: 'Quiet Vows', motif: 'quietVows' },
  { key: 'engagement-01-promise-rings', category: 'engagement', name: 'Luxury Engagement', motif: 'engagement', engagementLayout: 'luxury', opts: { style: 'luxury' }, noFlorals: true },
  { key: 'engagement-02-starlit-promise', category: 'engagement', name: 'Traditional Engagement', motif: 'engagement', engagementLayout: 'traditional', opts: { style: 'traditional' }, noFlorals: true },
  { key: 'engagement-03-rose-engraving', category: 'engagement', name: 'Floral Engagement', motif: 'engagement', engagementLayout: 'floral', opts: { style: 'floral' }, noFlorals: true },
  { key: 'engagement-04-modern-heritage', category: 'engagement', name: 'Minimalist Engagement', motif: 'engagement', engagementLayout: 'minimal', opts: { style: 'minimal' }, noFlorals: true },
  { key: 'engagement-05-modern', category: 'engagement', name: 'Modern Engagement', motif: 'engagement', engagementLayout: 'modern', opts: { style: 'modern' }, noFlorals: true },
  { key: 'engagement-06-burgundy-gold', category: 'engagement', name: 'Burgundy & Gold', motif: 'engagement', engagementLayout: 'burgundy', opts: { style: 'burgundy' }, noFlorals: true },
  { key: 'engagement-07-champagne-ivory', category: 'engagement', name: 'Champagne & Ivory', motif: 'engagement', engagementLayout: 'champagne', opts: { style: 'champagne' }, noFlorals: true },
  { key: 'engagement-08-emerald-gold', category: 'engagement', name: 'Emerald Green & Gold', motif: 'engagement', engagementLayout: 'emerald', opts: { style: 'emerald' }, noFlorals: true },
  { key: 'engagement-09-blush', category: 'engagement', name: 'Blush Pink Engagement', motif: 'engagement', engagementLayout: 'blush', opts: { style: 'blush' }, noFlorals: true },
  { key: 'engagement-10-islamic', category: 'engagement', name: 'Islamic Engagement', motif: 'engagement', engagementLayout: 'islamic', opts: { style: 'islamic' }, noFlorals: true },
  { key: 'engagement-11-classic', category: 'engagement', name: 'Classic Romantic', motif: 'engagement', engagementLayout: 'classic', opts: { style: 'classic' }, noFlorals: true },
  { key: 'engagement-12-rings', category: 'engagement', name: 'Elegant Rings', motif: 'engagement', engagementLayout: 'rings', opts: { style: 'rings' }, noFlorals: true },
  { key: 'engagement-13-botanical', category: 'engagement', name: 'Botanical Engagement', motif: 'engagement', engagementLayout: 'botanical', opts: { style: 'botanical' }, noFlorals: true },
  { key: 'engagement-14-vintage', category: 'engagement', name: 'Vintage Engagement', motif: 'engagement', engagementLayout: 'vintage', opts: { style: 'vintage' }, noFlorals: true },
  { key: 'engagement-15-satin', category: 'engagement', name: 'Satin Ribbon', motif: 'engagement', engagementLayout: 'satin', opts: { style: 'satin' }, noFlorals: true },
  { key: 'baby-shower-05-sage-nursery', category: 'baby-shower', name: 'Sage Nursery', babyShowerLayout: 'nursery' },
  { key: 'baby-shower-06-blush-blossom', category: 'baby-shower', name: 'Blush Blossom', babyShowerLayout: 'blossom' },
  { key: 'baby-shower-07-ivory-embrace', category: 'baby-shower', name: 'Ivory Embrace', babyShowerLayout: 'embrace' },
  { key: 'baby-shower-01-storybook-bunting', category: 'baby-shower', name: 'Storybook Bunting', motif: 'bunting' },
  { key: 'baby-shower-02-moonlit-lullaby', category: 'baby-shower', name: 'Moonlit Lullaby', motif: 'moonstars' },
  { key: 'baby-shower-03-little-garden', category: 'baby-shower', name: 'Little Garden', motif: 'florals' },
  { key: 'baby-shower-04-soft-arch', category: 'baby-shower', name: 'Soft Arch', motif: 'arch' },
  { key: 'bridal-shower-05-petal-watercolour', category: 'bridal-shower', name: 'Petal Watercolour', bridalShowerLayout: 'petal' },
  { key: 'bridal-shower-06-pearl-ribbon', category: 'bridal-shower', name: 'Pearl Ribbon', bridalShowerLayout: 'pearl' },
  { key: 'bridal-shower-07-blue-botanical', category: 'bridal-shower', name: 'Blue Botanical', bridalShowerLayout: 'blue' },
  { key: 'bridal-shower-01-scalloped-linen', category: 'bridal-shower', name: 'Scalloped Linen', motif: 'scallop' },
  { key: 'bridal-shower-02-blush-botanical', category: 'bridal-shower', name: 'Blush Botanical', motif: 'florals', opts: { flip: true } },
  { key: 'bridal-shower-03-garden-wreath', category: 'bridal-shower', name: 'Garden Wreath', motif: 'gardenWreath' },
  { key: 'bridal-shower-04-rosewater-frame', category: 'bridal-shower', name: 'Rosewater Frame', motif: 'roseGarden' },
  { key: 'retirement-farewell-05-editorial', category: 'retirement-farewell', name: 'Modern Editorial', retirementLayout: 'editorial' },
  { key: 'retirement-farewell-06-burgundy-floral', category: 'retirement-farewell', name: 'Burgundy Heirloom', retirementLayout: 'floral' },
  { key: 'retirement-farewell-07-sage-botanical', category: 'retirement-farewell', name: 'Sage Botanical', retirementLayout: 'botanical' },
  { key: 'graduation-01-ivory-and-olive', category: 'graduation', name: 'Ivory & Olive', motif: 'graduation', opts: { layout: 'minimal-luxury' }, graduationLayout: 'minimal-luxury', noFlorals: true },
  { key: 'graduation-02-the-tassel', category: 'graduation', name: 'The Tassel', motif: 'graduation', opts: { layout: 'modern-celebration' }, graduationLayout: 'modern-celebration', noFlorals: true },
  { key: 'graduation-03-navy-honours', category: 'graduation', name: 'Navy Honours', motif: 'graduation', opts: { layout: 'navy-party' }, graduationLayout: 'navy-party', noFlorals: true },
  { key: 'send-off-01-paper-journey', category: 'send-off', name: 'Paper Journey', motif: 'plane' },
  { key: 'send-off-02-open-horizon', category: 'send-off', name: 'Open Horizon', motif: 'waves', opts: { flip: true } },
  { key: 'send-off-03-blooming-beginnings', category: 'send-off', name: 'Blooming Beginnings', motif: 'florals' },
  { key: 'send-off-04-woven-paths', category: 'send-off', name: 'Woven Paths', motif: 'africanGeometry' },
  { key: 'confirmation-05-crimson-dove', category: 'confirmation', name: 'Crimson Dove', confirmationLayout: 'crimson' },
  { key: 'confirmation-06-gilded-lilies', category: 'confirmation', name: 'Gilded Lilies', confirmationLayout: 'gilded' },
  { key: 'confirmation-07-rosary-grace', category: 'confirmation', name: 'Rosary Grace', confirmationLayout: 'rosary' },
  { key: 'confirmation-01-morning-grace', category: 'confirmation', name: 'Morning Grace', motif: 'cross' },
  { key: 'confirmation-02-evening-grace', category: 'confirmation', name: 'Evening Grace', motif: 'cross', dark: true },
  { key: 'confirmation-03-lily-and-light', category: 'confirmation', name: 'Lily & Light', motif: 'florals' },
  { key: 'confirmation-04-sacred-ornament', category: 'confirmation', name: 'Sacred Ornament', motif: 'deco' },
  { key: 'movie-01-screening-night', category: 'movie', name: 'Screening Night', motif: 'deco', dark: true, noFlorals: true },
  { key: 'movie-02-cinema-classic', category: 'movie', name: 'Cinema Classic', motif: 'arch', noFlorals: true },
  { key: 'movie-03-premiere', category: 'movie', name: 'Premiere', motif: 'confetti', noFlorals: true },
  { key: 'sports-marathon-01-race-day', category: 'sports-marathon', name: 'Race Day', motif: 'waves', noFlorals: true },
  { key: 'sports-marathon-02-team-spirit', category: 'sports-marathon', name: 'Team Spirit', motif: 'africanGeometry', noFlorals: true },
  { key: 'sports-marathon-03-finish-line', category: 'sports-marathon', name: 'Finish Line', motif: 'confetti', noFlorals: true },
  { key: 'comedy-show-01-laugh-out-loud', category: 'comedy-show', name: 'Laugh Out Loud', motif: 'confetti', noFlorals: true },
  { key: 'comedy-show-02-night-out', category: 'comedy-show', name: 'Comedy Night', motif: 'deco', noFlorals: true },
  { key: 'comedy-show-03-good-times', category: 'comedy-show', name: 'Good Times', motif: 'balloons', noFlorals: true },
  { key: 'music-concert-01-live-session', category: 'music-concert', name: 'Live Session', motif: 'waves', dark: true, noFlorals: true },
  { key: 'music-concert-02-stage-lights', category: 'music-concert', name: 'Stage Lights', motif: 'confetti', noFlorals: true },
  { key: 'music-concert-03-golden-hour', category: 'music-concert', name: 'Golden Hour', motif: 'arch', noFlorals: true },
];

const BY_KEY = Object.fromEntries(DESIGNS.map((d) => [d.key, d]));

function occasionFlorals(category, P) {
  const densityByCategory = {
    wedding: 6,
    anniversary: 5,
    engagement: 5,
    'bridal-shower': 6,
    'baby-shower': 4,
    birthday: 4,
    'retirement-farewell': 4,
    graduation: 3,
    'send-off': 4,
    confirmation: 4,
  };
  const count = densityByCategory[category] || 4;
  const positions = [
    [78, 315, -1],
    [1002, 330, 1],
    [75, 710, -1],
    [1005, 720, 1],
    [80, 1115, -1],
    [1000, 1120, 1],
  ];
  let out = '';
  for (let i = 0; i < count; i += 1) {
    const [x, y, side] = positions[i];
    const size = i % 2 === 0 ? 24 : 18;
    const stemX = x + side * (i % 2 === 0 ? 34 : 24);
    out += `<path d="M${f(stemX)} ${f(y + 72)}Q${f(stemX - side * 12)} ${f(y + 30)} ${f(x)} ${f(y)}" fill="none" stroke="${P.deep}" stroke-width="3" stroke-linecap="round" opacity=".62"/>`;
    out += leaf(stemX - side * 8, y + 42, 34, side * 48, i % 2 ? P.alt1 : P.mid, 0.8);
    out += flower(x, y, size, i % 2 ? P.soft : P.alt1, P.mid);
  }
  return out;
}

/** Starting colour offered for each occasion (the organiser can change it). */
const CATEGORY_COLORS = {
  birthday: '#e4572e',
  wedding: '#7B273D',
  anniversary: '#7d1f3a',
  engagement: '#c46a3a',
  'baby-shower': '#4f9a89',
  'bridal-shower': '#d4688a',
  'retirement-farewell': '#d9801f',
  graduation: '#1f6f50',
  'send-off': '#178c8c',
  confirmation: '#a0782a',
  movie: '#375534',
  'sports-marathon': '#0F2A1D',
  'comedy-show': '#F4A261',
  'music-concert': '#0E4EB2',
  education: '#375534',
  business: '#0F2A1D',
};

const SWATCHES = ['#D95D39', '#E09F3E', '#B08936', '#7A8B45', '#52734D', '#245C45', '#3F7F78', '#A84A3F', '#B45B4B', '#7B3F3F', '#8A6240', '#343A32'];

const HEX_RE = /^#[0-9a-f]{6}$/i;

/** Faux text blocks and a QR box so the picker thumbnails show where things will land. */
function placeholders(P, design) {
  const isWedding = design.category === 'wedding';
  const isDark = P.dark;
  const intro = isWedding ? 'TOGETHER WITH THEIR FAMILIES' : 'WITH JOY IN OUR HEARTS';
  const occasion = {
    birthday: 'A BIRTHDAY CELEBRATION',
    wedding: 'REQUEST THE PLEASURE OF YOUR COMPANY',
    anniversary: 'CELEBRATING A BEAUTIFUL JOURNEY',
    engagement: 'CELEBRATING THEIR ENGAGEMENT',
    'baby-shower': 'A LITTLE ONE IS ON THE WAY',
    'bridal-shower': 'A GATHERING IN HER HONOUR',
    'retirement-farewell': 'HONOURING A REMARKABLE JOURNEY',
    graduation: 'CELEBRATING A NEW BEGINNING',
    'send-off': 'A NEW CHAPTER BEGINS',
    confirmation: 'CELEBRATING A SPECIAL DAY',
    movie: 'A NIGHT AT THE MOVIES',
    'sports-marathon': 'THE START OF SOMETHING GREAT',
    'comedy-show': 'A NIGHT FULL OF LAUGHTER',
    'music-concert': 'LIVE MUSIC. ONE NIGHT.',
  }[design.category] || 'A DAY TO REMEMBER';
  const venue = isWedding ? 'THE GARDEN AT KIVUKONI' : 'THE GARDEN · DAR ES SALAAM';
  const sub = isWedding ? 'DAR ES SALAAM · TANZANIA' : 'KINDLY JOIN US';
  return `<g text-anchor="middle" fill="${P.text}">
    <text x="540" y="300" font-family="Fraunces, Georgia, serif" font-size="21" font-weight="500" letter-spacing="5" opacity=".8">${intro}</text>
    <path d="M398 334h125m32 0h125" stroke="url(#foilGold)" stroke-width="2"/>
    <path d="M540 326l8 8-8 8-8-8z" fill="url(#foilGold)"/>
    <text x="540" y="415" font-family="Fraunces, Georgia, serif" font-size="25" letter-spacing="3.5">${occasion}</text>
    ${scriptTextPath('Amara', { x: 540, y: 548, size: isWedding ? 116 : 124, fill: P.text })}
    ${isWedding ? `<text x="540" y="605" font-family="Fraunces, Georgia, serif" font-size="25" font-style="italic" fill="url(#foilGold)">&amp;</text>
      ${scriptTextPath('Elias', { x: 540, y: 706, size: 116, fill: P.text })}` : ''}
    <path d="M365 840v150M715 840v150" stroke="${P.mid}" stroke-opacity=".3"/>
    <circle cx="190" cy="860" r="20" fill="${P.soft}"/><circle cx="540" cy="860" r="20" fill="${P.soft}"/><circle cx="890" cy="860" r="20" fill="${P.soft}"/>
    <path d="M182 853h16v15h-16zm4-4v7m8-7v7m-12 0h16M532 860a8 8 0 1 1 16 0 8 8 0 1 1-16 0m8-5v6l4 2M890 871s-8-8-8-14a8 8 0 1 1 16 0c0 6-8 14-8 14zm0-12a2 2 0 1 0 0-4 2 2 0 0 0 0 4" fill="none" stroke="${P.deep}" stroke-width="2"/>
    <text x="190" y="904" text-anchor="middle" fill="${P.mid}" font-family="Fraunces, Georgia, serif" font-size="20" font-style="italic">Date</text>
    <text x="190" y="931" text-anchor="middle" fill="${P.text}" font-family="Fraunces, Georgia, serif" font-size="15" letter-spacing="1">18TH JULY, 2027</text>
    <text x="190" y="954" text-anchor="middle" fill="${P.text}" font-family="Fraunces, Georgia, serif" font-size="13" letter-spacing="2">SUNDAY</text>
    <text x="540" y="904" text-anchor="middle" fill="${P.mid}" font-family="Fraunces, Georgia, serif" font-size="20" font-style="italic">Time</text>
    <text x="540" y="931" text-anchor="middle" fill="${P.text}" font-family="Fraunces, Georgia, serif" font-size="17" letter-spacing="1">4:00 PM</text>
    <text x="540" y="954" text-anchor="middle" fill="${P.text}" font-family="Fraunces, Georgia, serif" font-size="13" letter-spacing="2">ONWARDS</text>
    <text x="890" y="904" text-anchor="middle" fill="${P.mid}" font-family="Fraunces, Georgia, serif" font-size="20" font-style="italic">Venue</text>
    <text x="890" y="931" text-anchor="middle" fill="${P.text}" font-family="Fraunces, Georgia, serif" font-size="15" letter-spacing="1">${venue}</text>
    <text x="890" y="954" text-anchor="middle" fill="${P.text}" font-family="Fraunces, Georgia, serif" font-size="12" letter-spacing="1">${sub}</text>
    <rect x="473" y="1030" width="134" height="134" rx="4" fill="${isDark ? '#f5efe3' : '#fffdf8'}" opacity=".9"/>
    <path d="M491 1048h40v40h-40zm58 0h40v40h-40zm-58 58h40v40h-40z" fill="${P.text}" opacity=".72"/>
    <path d="M546 1106h8v8h-8zm18 0h9v9h-9zm-18 17h10v10h-10zm28-17h8v8h-8zm-20 27h8v8h-8z" fill="${P.text}" opacity=".72"/>
    <text x="540" y="1210" font-family="Fraunces, Georgia, serif" font-size="17" letter-spacing="4" opacity=".8">KINDLY REPLY BY 01 JULY</text>
    <text x="540" y="1275" font-family="Fraunces, Georgia, serif" font-size="15" letter-spacing="3" opacity=".65">AN INVITATION TO KEEP</text>
  </g>`;
}

function weddingPreview(P, design) {
  const layout = design.weddingLayout;
  const centerX = layout === 'editorial' ? 630 : layout === 'sage' ? 360 : 540;
  const ink = layout === 'sage' ? '#294838' : '#382b2d';
  const rose = layout === 'editorial' ? '#7b1938' : '#a66f47';
  const top = layout === 'editorial' ? 245 : 210;
  const label = (text, y, size = 20, spacing = 4) => {
    const safeText = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `<text x="${centerX}" y="${y}" text-anchor="middle" fill="${ink}" font-family="Fraunces, Georgia, serif" font-size="${size}" letter-spacing="${spacing}">${safeText}</text>`;
  };
  const textAt = (x, text, y, size, fill = ink, spacing = 0) => {
    const safeText = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `<text x="${x}" y="${y}" text-anchor="middle" fill="${fill}" font-family="Fraunces, Georgia, serif" font-size="${size}" letter-spacing="${spacing}">${safeText}</text>`;
  };
  const script = (text, y, size) => scriptTextPath(text, { x: centerX, y, size, fill: rose });
  const qrX = layout === 'editorial' ? 798 : layout === 'sage' ? 360 : 540;
  const infoCenters = layout === 'editorial' ? [315, 585, 855] : layout === 'sage' ? [150, 380, 610] : [190, 540, 890];
  const infoY = layout === 'editorial' ? top + 520 : top + 530;
  const details = `<path d="M${(infoCenters[0] + infoCenters[1]) / 2} ${infoY - 5}v150M${(infoCenters[1] + infoCenters[2]) / 2} ${infoY - 5}v150" stroke="${ink}" stroke-opacity=".25"/>
    ${infoCenters.map((x, index) => `<circle cx="${x}" cy="${infoY + 18}" r="19" fill="#f3e6e1"/>
      <g fill="none" stroke="${rose}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${index === 0
        ? `<rect x="${x - 8}" y="${infoY + 10}" width="16" height="16" rx="2"/><path d="M${x - 7} ${infoY + 15}h14m-10-9v7m6-7v7"/>`
        : index === 1
          ? `<circle cx="${x}" cy="${infoY + 18}" r="8"/><path d="M${x} ${infoY + 13}v6l4 2"/>`
          : `<path d="M${x} ${infoY + 29}s-8-8-8-14a8 8 0 1 1 16 0c0 6-8 14-8 14z"/><circle cx="${x}" cy="${infoY + 13}" r="2"/>`}</g>`).join('')}
    ${infoCenters.map((x, index) => textAt(x, ['Date', 'Time', 'Venue'][index], infoY + 62, 18, rose)).join('')}
    ${textAt(infoCenters[0], '18TH JULY, 2027', infoY + 89, 14, ink, 1)}
    ${textAt(infoCenters[0], 'SUNDAY', infoY + 110, 12, ink, 2)}
    ${textAt(infoCenters[1], '4:00 PM', infoY + 89, 16, ink, 1)}
    ${textAt(infoCenters[1], 'ONWARDS', infoY + 110, 12, ink, 2)}
    ${textAt(infoCenters[2], 'THE GARDEN', infoY + 88, 14, ink, 1)}
    ${textAt(infoCenters[2], 'DAR ES SALAAM', infoY + 109, 12, ink, 1)}`;
  return `<g>
    ${label('TOGETHER WITH THEIR FAMILIES', top, 18, 5)}
    ${label('INVITE YOU TO CELEBRATE', top + 64, 18, 3)}
    ${script('Amara', top + 205, layout === 'editorial' ? 112 : 116)}
    ${label('&', top + 252, 22, 0)}
    ${script('Elias', top + 342, layout === 'editorial' ? 110 : 116)}
    ${label('IN CELEBRATION OF THEIR WEDDING', top + 398, 17, 3)}
    ${details}
    ${textAt(centerX, 'RECEPTION FOLLOWS · 4 PM', infoY + 178, 15, ink, 2)}
    <rect x="${qrX - 39}" y="${top + 940}" width="78" height="78" fill="#fff" stroke="url(#foilGold)" stroke-width="2"/>
    <path d="M${qrX - 26} ${top + 953}h20v20h-20zm32 0h20v20h-20zm-32 32h20v20h-20z" fill="${ink}"/>
    ${label('KINDLY RSVP BY 01 JULY', top + 870, 14, 3)}
  </g>`;
}

function previewEventDetails(top, ink, accent) {
  const event = {
    category: 'engagement', eventName: 'Celebration', eventDate: new Date('2027-07-18T13:00:00Z'),
    venue: 'THE GRAND HALL', venueAddress: 'DAR ES SALAAM', cardLanguage: 'en',
  };
  const design = defaultDesign(event);
  return `<g transform="translate(0 ${top - 700})">${design.elements
    .filter((element) => element.id.startsWith('detail-') || ['eventDate', 'venue', 'venueAddress'].includes(element.binding))
    .map((element) => {
      const styled = { ...element, color: element.id.startsWith('detail-') && !element.datePart ? accent : ink };
      return CardDesign.element(styled, element.datePart ? CardDesign.formatDatePart(element.text, element.datePart, element.dateLocale) : undefined, scriptTextPath);
    }).join('')}</g>`;
}

function engagementPreview(P) {
  const ink = '#382b2d';
  const text = (value, y, size, spacing = 0) => `<text x="540" y="${y}" text-anchor="middle" fill="${ink}" font-family="Georgia,serif" font-size="${size}" letter-spacing="${spacing}">${value}</text>`;
  return `<g>
    ${text('TOGETHER WITH OUR FAMILIES', 230, 20, 2)}
    ${text('ENGAGEMENT', 330, 26, 4)}
    ${scriptTextPath('Amina', { x: 540, y: 420, size: 80, fill: P.deep })}
    ${text('&amp;', 470, 26)}
    ${scriptTextPath('Baraka', { x: 540, y: 545, size: 80, fill: P.deep })}
    ${text('WITH JOY, WE INVITE YOU', 650, 16, 2)}
    ${previewEventDetails(745, ink, P.deep)}
    ${text('RSVP BY 15 JUNE', 1020, 17, 2)}
    <rect x="375" y="1140" width="260" height="260" fill="#fff" stroke="#b7975a"/>
    <path d="M398 1163h68v68h-68zm148 0h68v68h-68zm-148 148h68v68h-68z" fill="${ink}"/>
    ${text('DIGIFY', 1285, 28, 1).replace('x="540"', 'x="735"')}
  </g>`;
}

function graduationPreview(P, design) {
  const layout = design.graduationLayout;
  const center = 540;
  const ink = layout === 'navy-party' ? '#18243a' : '#25231f';
  const gold = '#a27a39';
  const dateY = layout === 'minimal-luxury' ? 1000 : layout === 'modern-celebration' ? 960 : 1035;
  const info = `${previewEventDetails(dateY - 55, ink, gold)}
    <text x="${center}" y="${dateY + 180}" text-anchor="middle" fill="${ink}" font-family="Georgia,serif" font-size="15" letter-spacing="3">RSVP BY 15 JUNE · +255 712 345 678</text>`;
  const script = (text, y, size, fill = ink) => scriptTextPath(text, { x: center, y, size, fill });
  let artwork;

  if (layout === 'minimal-luxury') {
    artwork = `<text x="${center}" y="396" text-anchor="middle" fill="${gold}" opacity=".13" font-family="Georgia,serif" font-size="254" font-weight="700">2026</text>
      ${script('Graduate', 430, 92, '#68743f')}
      <text x="${center}" y="560" text-anchor="middle" fill="${ink}" font-family="Georgia,serif" font-size="22" letter-spacing="4">CLASS OF 2026</text>
      ${script('Amara Mushi', 704, 66, ink)}
      <text x="${center}" y="790" text-anchor="middle" fill="${ink}" font-family="Georgia,serif" font-size="19">Please join us to celebrate</text>${info}`;
  } else if (layout === 'modern-celebration') {
    artwork = `<text x="${center}" y="220" text-anchor="middle" fill="${ink}" font-family="Arial,sans-serif" font-size="20" letter-spacing="8">CELEBRATING</text>
      ${script('Graduation', 385, 120)}
      <text x="${center}" y="510" text-anchor="middle" fill="${gold}" font-family="Georgia,serif" font-size="166">2026</text>
      <text x="${center}" y="585" text-anchor="middle" fill="${ink}" font-family="Arial,sans-serif" font-size="17" letter-spacing="3">THE TASSEL WAS WORTH THE HASSLE</text>
      ${script('Amara Mushi', 735, 66, ink)}
      <text x="${center}" y="795" text-anchor="middle" fill="${ink}" font-family="Arial,sans-serif" font-size="17" letter-spacing="4">NEW CHAPTER. NEW DREAMS.</text>
      ${script('Bright future.', 885, 48, gold)}${info}`;
  } else {
    artwork = `<text x="${center}" y="222" text-anchor="middle" fill="${ink}" font-family="Georgia,serif" font-size="19" letter-spacing="5">PLEASE JOIN US TO CELEBRATE</text>
      ${script('Graduation', 380, 110, '#18243a')}
      ${script('Party', 500, 80, gold)}
      <text x="${center}" y="640" text-anchor="middle" fill="${gold}" font-family="Georgia,serif" font-size="18" letter-spacing="5">HONOURING</text>
      ${script('Amara Mushi', 750, 78, '#18243a')}${info}`;
  }

  return `<g>${artwork}
    <rect x="440" y="1265" width="200" height="200" rx="8" fill="#fffdf8" stroke="${gold}" stroke-width="2"/>
    <path d="M470 1295h55v55h-55zm80 0h55v55h-55zm-80 80h55v55h-55z" fill="${ink}"/>
    <text x="540" y="1490" text-anchor="middle" fill="${ink}" font-family="Georgia,serif" font-size="12" letter-spacing="2">QR CHECK-IN</text>
  </g>`;
}

/**
 * @returns {{ svg: string, textColor: string, dark: boolean }}
 */
function renderDesign(key, accent, { preview = false } = {}) {
  const design = BY_KEY[key] || DESIGNS[0];
  const color = HEX_RE.test(accent || '') ? accent : CATEGORY_COLORS[design.category];
  if (design.anniversaryLayout || design.babyShowerLayout || design.birthdayLayout || design.bridalShowerLayout || design.confirmationLayout || design.retirementLayout) {
    const example = {
      eventName: design.retirementLayout || design.confirmationLayout || design.bridalShowerLayout ? 'Amara Mushi' : design.birthdayLayout ? "Amara's Birthday" : design.babyShowerLayout ? 'A Celebration for Amara' : 'Amara & Elias',
      eventDate: new Date('2027-07-18T13:00:00Z'),
      venue: 'The Garden', venueAddress: 'Dar es Salaam', cardLanguage: 'en', accentColor: color,
      ...(design.retirementLayout ? { rsvpDetails: 'RSVP by 1 July' } : {}),
    };
    const canvas = design.retirementLayout ? retirementDesign(example, design.key) : design.confirmationLayout ? confirmationDesign(example, design.key) : design.bridalShowerLayout ? bridalShowerDesign(example, design.key) : design.birthdayLayout ? birthdayDesign(example, design.key) :
      design.babyShowerLayout ? babyShowerDesign(example, design.key) : anniversaryDesign(example, design.key);
    return {
      svg: preview
        ? CardDesign.svg(canvas, valuesForEvent(example, true), true, scriptTextPath)
        : CardDesign.svg({ ...canvas, elements: canvas.elements.filter((element) => element.type === 'asset') }, {}, false, scriptTextPath, { showGuest: false }),
      textColor: '#514136',
      dark: false,
    };
  }
  const engagementColors = {
    luxury: '#78253b', traditional: '#78253b', floral: '#963c51', burgundy: '#78253b',
    champagne: '#a1845f', emerald: '#315b46', blush: '#b66d80', botanical: '#66816a', satin: '#78253b',
  };
  const designColor = design.graduationLayout
    ? '#9a763c'
    : design.engagementLayout && color === CATEGORY_COLORS.engagement
      ? engagementColors[design.engagementLayout] || color
    : design.weddingLayout === 'sage'
    ? '#536f5d'
    : design.weddingLayout === 'editorial'
      ? '#74152f'
      : design.weddingLayout === 'floral'
        ? '#7b273d'
        : color;
  const P = palette(designColor, Boolean(design.dark));
  if (design.weddingLayout === 'sage') P.text = '#294838';
  if (design.weddingLayout) {
    P.bg = design.weddingLayout === 'floral' ? '#fbf5ec' : '#fffefd';
  }
  if (design.graduationLayout) {
    P.bg = '#faf7ef';
    P.text = design.graduationLayout === 'navy-party' ? '#18243a' : '#28251f';
  }
  const art = motifs[design.motif](P, design.opts || {});
  const flowers = design.noFlorals || design.graduationLayout ? '' : occasionFlorals(design.category, P);
  const paperTexture = `<pattern id="paperGrain" width="28" height="28" patternUnits="userSpaceOnUse">
      <circle cx="4" cy="8" r="1" fill="${P.text}" opacity=".055"/>
      <circle cx="19" cy="21" r=".8" fill="${P.mid}" opacity=".07"/>
      <path d="M1 25l5-1m14-18 4-1" stroke="${P.text}" stroke-width=".6" opacity=".04"/>
    </pattern>
    <linearGradient id="foilGold" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#8f682e"/><stop offset=".22" stop-color="#e7d19a"/>
      <stop offset=".45" stop-color="#b68b47"/><stop offset=".62" stop-color="#f2dfa9"/>
      <stop offset=".82" stop-color="#a97a35"/><stop offset="1" stop-color="#d9bd7a"/>
    </linearGradient>
    <linearGradient id="sageStone" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#dfe9df"/><stop offset=".28" stop-color="#95b29c"/>
      <stop offset=".52" stop-color="#d8e5d7"/><stop offset=".76" stop-color="#78957f"/>
      <stop offset="1" stop-color="#dce8dd"/>
    </linearGradient>`;
  const paperFill = design.graduationLayout ? '#faf7ef' : design.engagementLayout ? '#faf6ee' : design.weddingLayout === 'editorial' ? '#fffefd' : design.weddingLayout === 'sage' ? '#fffefa' : P.bg;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <defs>${paperTexture}</defs>
    <rect width="${W}" height="${H}" fill="${paperFill}"/>
    ${art}
    ${flowers}
    <rect width="${W}" height="${H}" fill="url(#paperGrain)" opacity=".7"/>
    ${preview ? design.engagementLayout ? engagementPreview(P) : design.graduationLayout ? graduationPreview(P, design) : design.weddingLayout ? weddingPreview(P, design) : placeholders(P, design) : ''}
  </svg>`;
  return { svg, textColor: P.text, dark: P.dark };
}

module.exports = { DESIGNS, BY_KEY, CATEGORY_COLORS, SWATCHES, HEX_RE, renderDesign, hexToHsl, hslToHex };
