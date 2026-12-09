(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CardDesign = factory();
}(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const backgrounds = {
    ivory: ['Warm ivory paper', '#faf6ed'],
    champagne: ['Champagne paper', '#f4e8d4'],
    embossed: ['Cream embossed wallpaper', '#f4efe4'],
    floral: ['Floral embossed', '#f8f2e9'],
    beige: ['Beige luxury', '#e9d8c4'],
    marble: ['Marble', '#f3f1ec'],
    blush: ['Blush pink', '#f6e1df'],
    burgundy: ['Burgundy', '#6d263b'],
    silk: ['White silk', '#fffdf8'],
    satin: ['Champagne satin', '#ead8bd'],
    gold: ['Gold abstract', '#e7d0a4'],
    white: ['Minimal white', '#ffffff'],
    vintage: ['Vintage paper', '#eee2cc'],
    sagePaper: ['Sage stationery', '#596651'],
    mistBlue: ['Powder blue paper', '#eaf0f3'],
    retirementLinen: ['Natural linen paper', '#eee9db'],
  };
  const assets = {
    roses: ['Burgundy roses', 'Floral'],
    whiteRoses: ['Ivory roses', 'Floral'],
    leaves: ['Botanical branch', 'Floral'],
    floralCorner: ['Floral corner', 'Floral'],
    ribbon: ['Satin ribbon', 'Ribbons'],
    bow: ['Ribbon bow', 'Ribbons'],
    rings: ['Engagement rings', 'Graphics'],
    seal: ['Wax seal', 'Graphics'],
    heart: ['Decorative heart', 'Graphics'],
    frame: ['Gold arch', 'Graphics'],
    divider: ['Gold divider', 'Graphics'],
    lily: ['Ivory lily', 'Floral'],
    ivoryBouquet: ['Ivory rose bouquet', 'Floral'],
    garland: ['Botanical garland', 'Floral'],
    candle: ['Candlelight', 'Graphics'],
    nurseryLine: ['Nursery clothesline', 'Baby shower'],
    onesie: ['Baby onesie', 'Baby shower'],
    babyBib: ['Baby bib', 'Baby shower'],
    rainbow: ['Nursery rainbow', 'Baby shower'],
    teddy: ['Teddy bear', 'Baby shower'],
    babyFeet: ['Baby footprints', 'Baby shower'],
    maternalProfile: ['Mother-to-be illustration', 'Baby shower'],
    paperPanel: ['Layered stationery panel', 'Birthday'],
    lineFrame: ['Fine rectangular frame', 'Birthday'],
    ivoryArch: ['Arched stationery panel', 'Birthday'],
    satinBow: ['Satin statement bow', 'Birthday'],
    ribbonTail: ['Flowing ribbon', 'Birthday'],
    envelopeSide: ['Envelope fold', 'Birthday'],
    velvetBlossom: ['Velvet blossom', 'Birthday'],
    watercolorCorner: ['Watercolour wash', 'Bridal shower'],
    bridalSprig: ["Baby's breath sprig", 'Bridal shower'],
    bridalPearl: ['Pearl', 'Bridal shower'],
    bridalFigure: ['Bride illustration', 'Bridal shower'],
    confirmationCross: ['Confirmation cross', 'Confirmation'],
    confirmationDove: ['Dove of peace', 'Confirmation'],
    confirmationRays: ['Golden rays', 'Confirmation'],
    rosary: ['Rosary beads', 'Confirmation'],
    cornerSash: ['Folded corner accent', 'Confirmation'],
    retirementFoliage: ['Eucalyptus spray', 'Retirement'],
    detailCalendar: ['Calendar icon', 'Event details'],
    detailClock: ['Clock icon', 'Event details'],
    detailVenue: ['Venue icon', 'Event details'],
    detailRule: ['Detail separator', 'Event details'],
  };
  const fonts = { serif: 'Georgia, serif', sans: 'Arial, sans-serif', script: 'Allura, cursive' };
  const escape = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const hex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const number = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
  const id = (v) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,60}$/.test(v);
  const bindings = ['eventName', 'brideName', 'groomName', 'graduateName', 'eventDate', 'venue', 'venueAddress'];

  function validate(d) {
    if (!d || typeof d !== 'object' || !['portrait', 'landscape'].includes(d.orientation) ||
        !Object.hasOwn(backgrounds, d.background) || !Array.isArray(d.elements) || d.elements.length > 100) return false;
    const ids = new Set();
    const usedBindings = new Map();
    for (const e of d.elements) {
      if (!e || !id(e.id) || ids.has(e.id) || !['text', 'asset'].includes(e.type) ||
          !number(e.x, -1500, 3000) || !number(e.y, -1500, 3000) ||
          !number(e.width, 20, 2000) || !number(e.height, 20, 2000) ||
          !number(e.rotation, -360, 360) || !number(e.opacity, 0, 1) || !hex(e.color)) return false;
      ids.add(e.id);
      if (e.type === 'asset') {
        if (!Object.hasOwn(assets, e.asset)) return false;
      } else {
        if (typeof e.text !== 'string' || e.text.length > 500 || !Object.hasOwn(fonts, e.font) ||
            !number(e.size, 12, 180) || !['left', 'center', 'right'].includes(e.align) ||
            !['normal', 'bold'].includes(e.weight) || typeof e.italic !== 'boolean' ||
            (e.letterSpacing !== undefined && !number(e.letterSpacing, 0, 12)) ||
            (e.lineHeight !== undefined && !number(e.lineHeight, 1, 2))) return false;
        if (e.datePart !== undefined && (e.binding !== 'eventDate' || !['date', 'time'].includes(e.datePart) || !['en', 'sw'].includes(e.dateLocale))) return false;
        if (e.minFontSize !== undefined && !number(e.minFontSize, 6, 12)) return false;
        if (e.binding) {
          if (!bindings.includes(e.binding)) return false;
          const previous = usedBindings.get(e.binding);
          if (previous && !(e.binding === 'eventDate' && e.datePart && previous.datePart && previous.datePart !== e.datePart)) return false;
          if (previous && previous.paired) return false;
          usedBindings.set(e.binding, { datePart: e.datePart, paired: Boolean(previous) });
        }
      }
    }
    return true;
  }
  function size(d) {
    return d.orientation === 'landscape' ? { width: 1500, height: 1080 } : { width: 1080, height: 1500 };
  }
  function bg(d, w, h) {
    const color = backgrounds[d.background][1];
    let texture = '';
    if (['embossed', 'floral', 'vintage'].includes(d.background)) {
      texture = '<pattern id="texture" width="100" height="100" patternUnits="userSpaceOnUse"><path d="M50 5 Q5 50 50 95 Q95 50 50 5 M50 20 Q20 50 50 80 Q80 50 50 20" fill="none" stroke="#b49d7d" stroke-opacity=".16" stroke-width="2"/></pattern><rect width="100%" height="100%" fill="url(#texture)"/>';
    } else if (d.background === 'retirementLinen') {
      texture = '<path d="M0 180Q210 155 440 185T1080 170M0 520Q260 500 520 530T1080 510M0 900Q230 875 480 905T1080 890M0 1270Q250 1240 550 1270T1080 1250" fill="none" stroke="#ad9f89" stroke-opacity=".08" stroke-width="3"/>';
    } else if (['marble', 'silk', 'satin', 'gold'].includes(d.background)) {
      texture = '<path d="M-50 150 Q300 40 520 260 T1200 200 M-50 650 Q300 500 650 750 T1600 650 M-50 1100 Q350 950 700 1200 T1600 1000" fill="none" stroke="#bca784" stroke-opacity=".18" stroke-width="12"/>';
    }
    return `<rect width="${w}" height="${h}" fill="${color}"/>${texture}`;
  }
  function art(name, color) {
    const rose = '<circle r="35" fill="currentColor"/><path d="M-26 0C-18-32 19-30 27-4C34 22 3 33-16 20C-35 8-20-17 1-15C20-13 18 12 0 12C-11 12-10-2 0-4" fill="none" stroke="#fff9ee" stroke-opacity=".65" stroke-width="4"/>';
    const roseColor = color;
    if (name === 'detailRule') return `<path d="M80 5v150" fill="none" stroke="${color}" stroke-width="2" opacity=".35"/>`;
    if (['detailCalendar', 'detailClock', 'detailVenue'].includes(name)) {
      const icon = name === 'detailCalendar'
        ? '<rect x="48" y="52" width="64" height="56" rx="5"/><path d="M48 69h64M64 42v19m32-19v19M61 79h9m11 0h9m-29 12h9m11 0h9"/>'
        : name === 'detailClock'
          ? '<circle cx="80" cy="80" r="32"/><path d="M80 59v22l16 10"/>'
          : '<path d="M80 118s-27-27-27-48a27 27 0 0 1 54 0c0 21-27 48-27 48z"/><circle cx="80" cy="70" r="9"/>';
      return `<circle cx="80" cy="80" r="73" fill="${color}" fill-opacity=".12"/><g fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">${icon}</g>`;
    }
    if (name === 'retirementFoliage') return `<g fill="none" stroke="#718a73" stroke-width="2.5" stroke-linecap="round">
      <path d="M12 150Q50 104 147 16M50 110Q38 77 17 61M80 82Q108 78 143 83M107 53Q94 29 89 9"/>
      <path d="M37 121Q11 124 8 103Q28 98 37 121M54 103Q75 79 90 91Q78 111 54 103M70 89Q43 89 40 66Q61 66 70 89M95 67Q115 46 132 55Q122 77 95 67M110 52Q92 37 98 18Q118 23 110 52M125 37Q125 17 145 8Q151 27 125 37" fill="${color}" stroke="#6b886f" stroke-width="1"/>
      <path d="M17 61Q7 46 4 35M142 83l13-8" stroke="#a88651" stroke-width="1.5"/>
      <g fill="#c6a466" stroke="none"><circle cx="4" cy="35" r="3"/><circle cx="10" cy="43" r="2"/><circle cx="155" cy="75" r="3"/><circle cx="149" cy="87" r="2"/></g>
    </g>`;
    if (name === 'confirmationCross') return `<path d="M68 8h24v43h38v22H92v79H68V73H30V51h38Z" fill="${color}"/><path d="M73 13h14v43h38v12H87v79H73V68H35V56h38Z" fill="none" stroke="#fff9ee" stroke-opacity=".5" stroke-width="1.5"/>`;
    if (name === 'confirmationRays') return `<g stroke="${color}" stroke-width="1.5" opacity=".8">${Array.from({ length: 28 }, (_, i) => `<path d="M80 7v${i % 2 ? 17 : 10}" transform="rotate(${i * 360 / 28} 80 80)"/>`).join('')}</g>`;
    if (name === 'confirmationDove') return `<g transform="translate(0 3)">
      <path d="M31 86C46 75 54 62 57 43 59 28 67 18 76 9c-1 25 4 41 16 53 11-2 23-5 34 2l13 8-14 3c-1 13-14 22-27 21l-10 5 18 24-19-7 5 20-17-16-3 20-11-23-8 12 1-24c-7-7-15-13-23-21Z" fill="${color}" stroke="#c7c9c4" stroke-width="2"/>
      <path d="M61 46q7 25 26 39M59 61q8 17 22 25M54 76q8 9 18 12M78 104l10 14m-17-12 5 20" fill="none" stroke="#c7c9c4" stroke-width="1.5"/>
      <circle cx="117" cy="69" r="2" fill="#534c45"/>
    </g>`;
    if (name === 'rosary') return `<g fill="none" stroke="${color}" stroke-width="2">
      <path d="M130 4C125 38 114 48 90 43S50 25 39 48 51 84 78 87 108 105 85 115 38 101 32 119q-4 13 14 17v15"/>
      ${[[129,9],[123,24],[111,38],[96,43],[80,41],[65,35],[49,36],[40,48],[40,63],[49,75],[64,83],[80,87],[94,93],[99,104],[88,113],[73,115],[58,110],[43,110],[32,119],[35,132],[46,139]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="4.3" fill="#e7edf1"/>`).join('')}
      <path d="M46 147v12m-5-8h10" stroke-width="3"/>
    </g>`;
    if (name === 'cornerSash') return `<path d="M0 0h160Q65 40 0 160Z" fill="${color}"/><path d="M0 0h90Q37 60 0 130Z" fill="#fffdf8" opacity=".12"/>`;
    if (name === 'watercolorCorner') return `<path d="M0 0h160c-4 30-22 30-31 50-8 17-2 39-24 47-22 8-32-3-50 13C33 131 29 153 0 160Z" fill="${color}" opacity=".72"/>`;
    if (name === 'bridalSprig') return `<g fill="none" stroke="#859a92" stroke-linecap="round">
      <path d="M8 152Q66 104 144 7M39 122Q30 92 19 67M65 98Q95 91 119 74M94 61Q75 43 70 21M115 39Q135 40 151 25" stroke-width="2.5"/>
      <path d="M32 130Q5 121 8 103Q25 103 32 130M72 91Q90 73 103 80Q94 98 72 91M110 46Q113 23 128 21Q129 38 110 46" fill="${color}" stroke-width="1"/>
      <g fill="#fffdf8" stroke="#c7d0c9" stroke-width=".8"><circle cx="19" cy="67" r="5"/><circle cx="13" cy="59" r="4"/><circle cx="26" cy="55" r="5"/><circle cx="70" cy="21" r="5"/><circle cx="62" cy="14" r="4"/><circle cx="79" cy="10" r="4"/><circle cx="119" cy="74" r="5"/><circle cx="128" cy="66" r="4"/><circle cx="151" cy="25" r="5"/><circle cx="144" cy="7" r="5"/></g>
      </g>`;
    if (name === 'bridalPearl') return `<circle cx="80" cy="80" r="56" fill="${color}" stroke="#cdbba6" stroke-width="4"/><ellipse cx="62" cy="57" rx="19" ry="15" fill="#ffffff" opacity=".8"/><path d="M38 99Q65 139 112 106" fill="none" stroke="#bba28c" stroke-opacity=".5" stroke-width="5"/>`;
    if (name === 'bridalFigure') return `<g stroke="#72899a" stroke-linejoin="round">
      <path d="M58 25Q59 7 80 7q22 0 22 22l-5 25 14 17 10 18-13 9q20 16 32 53-58 17-120 0 12-36 32-53l-13-9 10-18 14-17Z" fill="${color}" stroke-width="2"/>
      <path d="M58 28Q73 18 98 28M62 39q18 17 35 0M59 57Q80 72 100 57M53 98q27 12 55 0M31 143q45 14 98 0M54 102l-14 40m27-38-5 44m19-43v45m13-46 6 44m4-46 15 39" fill="none" stroke="#fffdf8" stroke-opacity=".7" stroke-width="2"/>
      <path d="M49 70q-14 10-20 27l9 5q9-14 19-17m54-15q14 10 20 27l-9 5q-9-14-19-17" fill="${color}" stroke-width="2"/>
      <path d="M79 55q7 8 17 8l12 25-11 5q-10-19-18-38Z" fill="#dbe5ed" stroke-width="1"/>
      </g>`;
    if (name === 'roses' || name === 'whiteRoses') return `<g color="${roseColor}"><g transform="translate(48 60)">${rose}</g><g transform="translate(115 47) scale(.8)">${rose}</g><g transform="translate(86 100) scale(.75)">${rose}</g></g>`;
    if (name === 'floralCorner') return `<g color="${color}"><path d="M10 150Q50 40 150 10" fill="none" stroke="#72836b" stroke-width="5"/><g transform="translate(50 100) scale(.75)">${rose}</g><g transform="translate(100 50) scale(.65)">${rose}</g></g>`;
    if (name === 'leaves') return `<path d="M15 145Q70 110 130 10 M40 130Q5 110 20 85Q50 85 48 118 M68 94Q35 70 50 49Q80 52 75 84 M92 60Q65 38 80 20Q110 23 99 53" fill="${color}" stroke="#72836b" stroke-width="3"/>`;
    if (name === 'ribbon') return `<path d="M-10 42C42-10 98 18 170-5L170 45C110 75 55 38-10 105Z" fill="${color}"/><path d="M0 55C52 8 103 40 160 12" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="3"/>`;
    if (name === 'bow') return `<path d="M80 70C10-10 0 55 62 80C-4 110 15 155 80 90C145 155 164 110 98 80C160 55 150-10 80 70Z" fill="${color}"/><circle cx="80" cy="80" r="13" fill="#d2b279"/>`;
    if (name === 'rings') return `<g fill="none" stroke="${color}" stroke-width="8"><ellipse cx="57" cy="80" rx="45" ry="31" transform="rotate(-25 57 80)"/><ellipse cx="105" cy="80" rx="45" ry="31" transform="rotate(25 105 80)"/></g>`;
    if (name === 'seal') return `<circle cx="80" cy="80" r="64" fill="${color}" stroke="#c6a567" stroke-width="4"/><path d="M55 80h50M80 55v50" stroke="#d4b77a" stroke-width="4"/>`;
    if (name === 'heart') return `<path d="M80 140C-45 60 15-10 80 42C145-10 205 60 80 140Z" fill="${color}"/>`;
    if (name === 'frame') return `<path d="M15 155V75A65 65 0 0 1 145 75V155Z" fill="none" stroke="${color}" stroke-width="3"/>`;
    if (name === 'lily') return `<g transform="translate(80 77)">
      <path d="M-5 18Q-28 85-65 90M4 20Q25 88 60 94" fill="none" stroke="#718064" stroke-width="4"/>
      <path d="M-25 64Q-62 45-70 66Q-49 88-25 64M27 67Q57 44 72 62Q55 88 27 67" fill="#758568"/>
      ${[0, 60, 120, 180, 240, 300].map((angle) => `<path d="M0 5C-21-19-20-62 0-73C20-62 21-19 0 5Z" transform="rotate(${angle})" fill="${color}" stroke="#cdbda1" stroke-width="1.5"/>`).join('')}
      <circle r="9" fill="#dfc98d"/><path d="M0 1l-14-20m14 20 17-22M0 1l4-26" stroke="#9e7a43" stroke-width="2"/>
      <circle cx="-14" cy="-19" r="3" fill="#70532c"/><circle cx="17" cy="-21" r="3" fill="#70532c"/>
    </g>`;
    if (name === 'ivoryBouquet') {
      const bloom = (x, y, scale) => `<g transform="translate(${x} ${y}) scale(${scale})">
        <circle r="33" fill="${color}" stroke="#c7b59d" stroke-width="1.5"/>
        <path d="M-30-10Q-34 17-11 30Q-15 9-30-10M30-10Q35 16 11 30Q15 9 30-10M-27-19Q-8-34 3-23Q-12-13-14 3Q-24-2-27-19M27-19Q8-34-3-23Q12-13 14 3Q24-2 27-19" fill="#f8f2e7" stroke="#d3c4b1" stroke-width="1"/>
        <path d="M-17 4Q-22-17-2-21Q15-23 20-7Q25 12 7 20Q-11 25-17 4Z" fill="${color}" stroke="#cdbca7" stroke-width="1.4"/>
        <path d="M-11 2Q-8-13 4-13Q16-13 15-2Q14 9 4 11Q-8 12-9 4Q-9-5 1-6Q8-6 8 1Q7 6 2 6" fill="none" stroke="#c0ac91" stroke-width="1.5"/>
      </g>`;
      return `<g><path d="M12 145Q64 100 143 28M30 127Q20 96 4 90M75 91Q106 95 129 116" fill="none" stroke="#879078" stroke-width="4"/>
        <path d="M33 126Q4 129 3 102Q24 103 33 126M72 92Q92 105 109 88Q91 74 72 92M107 67Q127 71 142 52Q123 44 107 67" fill="#9ca58c"/>
        ${bloom(43, 82, 1)}${bloom(104, 51, .85)}${bloom(98, 112, .73)}</g>`;
    }
    if (name === 'garland') return `<g fill="none" stroke-linecap="round">
      <path d="M16 154Q80 108 145 8M18 146Q19 91 5 62M66 110Q48 73 45 45M106 65Q129 50 151 52" stroke="#8a8064" stroke-width="3"/>
      <path d="M38 131Q13 118 18 98Q42 102 38 131M60 115Q82 91 93 98Q88 117 60 115M82 89Q55 75 58 57Q81 65 82 89M105 64Q98 35 112 26Q124 44 105 64M124 38Q145 21 154 27Q148 44 124 38" fill="${color}" stroke="#829076" stroke-width="1"/>
      <g fill="#f7edda" stroke="#cdbda6" stroke-width="1"><circle cx="7" cy="61" r="5"/><circle cx="45" cy="44" r="5"/><circle cx="151" cy="52" r="5"/><circle cx="143" cy="12" r="5"/></g>
      <g fill="#e1c181" stroke="none"><circle cx="15" cy="85" r="3"/><circle cx="71" cy="69" r="3"/><circle cx="130" cy="53" r="3"/></g>
    </g>`;
    if (name === 'candle') return `<g><ellipse cx="80" cy="142" rx="39" ry="9" fill="#c6a987" opacity=".3"/>
      <rect x="49" y="55" width="62" height="84" rx="9" fill="${color}" stroke="#bfa984" stroke-width="2"/>
      <ellipse cx="80" cy="55" rx="31" ry="8" fill="#fff9e8" stroke="#cdbb9e" stroke-width="2"/>
      <path d="M80 53v-13" stroke="#6b5540" stroke-width="3"/><path d="M80 40C64 26 78 13 80 5C82 15 96 26 80 40Z" fill="#e6b968"/>
      <path d="M80 37C74 29 79 25 80 21C82 25 86 31 80 37Z" fill="#fff5ce"/></g>`;
    if (name === 'nurseryLine') return `<g fill="none" stroke-linecap="round">
      <path d="M-5 35Q80 80 165 35" stroke="${color}" stroke-width="4"/>
      <path d="M25 45l-1 15m30-5-1 15m27-11v15m27-19 1 15m28-25 1 15" stroke="#ae8c67" stroke-width="2"/>
      <g fill="#cfad80" stroke="#a27e55" stroke-width="1"><rect x="21" y="46" width="6" height="14" rx="1"/><rect x="50" y="56" width="6" height="14" rx="1"/>
      <rect x="77" y="60" width="6" height="14" rx="1"/><rect x="104" y="56" width="6" height="14" rx="1"/><rect x="133" y="46" width="6" height="14" rx="1"/></g>
    </g>`;
    if (name === 'onesie') return `<g><path d="M48 33l20-10q12 18 24 0l20 10 20 24-19 15-10-10v59q-23 19-46 0V62L47 72 28 57Z" fill="${color}" stroke="#a9b5ae" stroke-width="2"/>
      <path d="M67 24q13 24 26 0M59 82h42M59 93h42M59 104h42" fill="none" stroke="#fffaf0" stroke-width="3" opacity=".85"/><circle cx="71" cy="121" r="2" fill="#a99b84"/><circle cx="89" cy="121" r="2" fill="#a99b84"/></g>`;
    if (name === 'babyBib') return `<g><path d="M60 26q0 26 20 26t20-26q28 10 27 52-1 47-47 50-46-3-47-50Q32 36 60 26Z" fill="${color}" stroke="#a9b6b2" stroke-width="3"/>
      <path d="M62 30q2 28 18 28t18-28M43 75q0 39 37 42 37-3 37-42" fill="none" stroke="#faf7ed" stroke-width="3"/>
      <path d="M80 70l4 9 10 1-7 7 2 10-9-5-9 5 2-10-7-7 10-1Z" fill="#f4e9d8"/></g>`;
    if (name === 'rainbow') return `<g fill="none" stroke-linecap="round"><path d="M20 124V80a60 60 0 0 1 120 0v44" stroke="${color}" stroke-width="15"/>
      <path d="M40 124V80a40 40 0 0 1 80 0v44" stroke="#d7c3a7" stroke-width="13"/><path d="M59 124V80a21 21 0 0 1 42 0v44" stroke="#b7c2b5" stroke-width="11"/>
      <path d="M11 132h22m95 0h22" stroke="#eadfd0" stroke-width="6"/></g>`;
    if (name === 'teddy') return `<g stroke="#ad8e75" stroke-width="2">
      <ellipse cx="80" cy="111" rx="42" ry="38" fill="${color}"/><circle cx="48" cy="39" r="17" fill="${color}"/><circle cx="112" cy="39" r="17" fill="${color}"/>
      <circle cx="48" cy="39" r="8" fill="#e8cabe" stroke="none"/><circle cx="112" cy="39" r="8" fill="#e8cabe" stroke="none"/>
      <circle cx="80" cy="58" r="36" fill="${color}"/><ellipse cx="80" cy="72" rx="17" ry="12" fill="#f4e5d4" stroke="none"/>
      <circle cx="68" cy="55" r="2.5" fill="#57483e" stroke="none"/><circle cx="92" cy="55" r="2.5" fill="#57483e" stroke="none"/>
      <path d="M77 68q3-4 6 0l-3 4ZM80 72q-1 7-7 6m7-6q1 7 7 6" fill="#745e50"/>
      <ellipse cx="45" cy="128" rx="18" ry="15" fill="${color}"/><ellipse cx="115" cy="128" rx="18" ry="15" fill="${color}"/>
      <path d="M80 93q-15-17-20-6t15 11q-15 9-6 14l11-12 11 12q9-5-6-14 20 0 15-11T80 93Z" fill="#dbaeb1" stroke="#ba8c8f"/></g>`;
    if (name === 'babyFeet') return `<g fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round">
      <path d="M67 110C39 100 37 74 48 59c10-15 30-10 34 8 3 14-4 29-15 43ZM93 110c28-10 30-36 19-51-10-15-30-10-34 8"/>
      <ellipse cx="47" cy="49" rx="5" ry="7"/><ellipse cx="57" cy="43" rx="5" ry="7"/><ellipse cx="68" cy="41" rx="5" ry="7"/><ellipse cx="79" cy="44" rx="4" ry="6"/>
      <ellipse cx="113" cy="49" rx="5" ry="7"/><ellipse cx="103" cy="43" rx="5" ry="7"/><ellipse cx="92" cy="41" rx="5" ry="7"/></g>`;
    if (name === 'maternalProfile') return `<g>
      <path d="M26 160C25 137 29 107 41 88l10-17c-8-5-10-12-10-20-14-6-17-23-8-34C42 5 65 5 74 17c5 7 5 13 10 17l8 6-9 4c-1 9-5 15-15 18l-3 5c7 7 14 10 23 14 19 8 33 16 35 31 2 9-2 18-8 24l-3 24Z" fill="${color}" stroke="#bda88d" stroke-width="1.4"/>
      <path d="M35 21c-4 18 6 28 20 30M41 12c-13 13-12 30-3 39M57 69c-12 12-13 27-4 39 10 13 28 17 45 21 7 2 13 1 18-3M52 74c-9 17-11 39-5 53M45 129q15 15 39 20" fill="none" stroke="#bda88d" stroke-width="1.5" stroke-linecap="round"/>
      <path d="M69 27q7-2 10 3M74 44q4 3 8 0M100 128l9-4m-7 7 10-3m-7 7 8-3" fill="none" stroke="#bda88d" stroke-width="1.2" stroke-linecap="round"/>
    </g>`;
    if (name === 'paperPanel') return `<g>
      <rect x="4" y="4" width="152" height="152" rx="5" fill="${color}" stroke="#c7ab82" stroke-width="1.2"/>
      <rect x="8" y="8" width="144" height="144" rx="4" fill="none" stroke="#b99b71" stroke-width=".6"/>
      <path d="M12 24V12h12m112 0h12v12M12 136v12h12m112 0h12v-12" fill="none" stroke="#a9885d" stroke-width="1"/>
      <path d="M20 20q4-6 8 0m104 0q4-6 8 0M20 140q4 6 8 0m104 0q4 6 8 0" fill="none" stroke="#c9ae85" stroke-width=".8"/>
    </g>`;
    if (name === 'lineFrame') return `<g fill="none" stroke="${color}"><rect x="4" y="4" width="152" height="152" stroke-width="2.5"/><rect x="7" y="7" width="146" height="146" stroke-width=".6" opacity=".8"/></g>`;
    if (name === 'ivoryArch') return `<g>
      <path d="M5 156V77A75 75 0 0 1 155 77v79Z" fill="${color}" stroke="#ba9876" stroke-width="1.5"/>
      <path d="M9 152V77a71 71 0 0 1 142 0v75" fill="none" stroke="#a77f64" stroke-width=".65"/>
    </g>`;
    if (name === 'satinBow') return `<g stroke-linejoin="round">
      <path d="M75 72C54 44 14 29 9 55C5 73 36 83 66 81C38 91 15 109 26 120C39 129 65 108 80 91C95 108 121 129 134 120C145 109 122 91 94 81C124 83 155 73 151 55C146 29 106 44 85 72Z" fill="${color}" stroke="#382521" stroke-opacity=".5" stroke-width="2"/>
      <path d="M17 56C19 42 46 48 68 70C45 60 29 58 17 61ZM143 56C141 42 114 48 92 70C115 60 131 58 143 61ZM33 116q16-17 37-25-19 18-34 28ZM127 116q-16-17-37-25 19 18 34 28Z" fill="#fff5e8" fill-opacity=".18"/>
      <path d="M17 57q28-10 57 20M143 57q-28-10-57 20M29 115q22-20 45-28M131 115q-22-20-45-28" fill="none" stroke="#fff4e8" stroke-opacity=".35" stroke-width="2"/>
      <rect x="72" y="69" width="16" height="21" rx="5" fill="${color}" stroke="#382521" stroke-opacity=".55" stroke-width="2"/>
    </g>`;
    if (name === 'ribbonTail') return `<g><path d="M20-5C140 8 17 38 95 63C168 87 30 112 90 165H130C66 115 189 90 120 58C49 27 162 9 58-5Z" fill="${color}"/>
      <path d="M43 0C135 13 29 38 108 62C176 85 43 112 108 160" fill="none" stroke="#fffaf0" stroke-opacity=".3" stroke-width="2"/></g>`;
    if (name === 'envelopeSide') return `<g><path d="M0 0L150 80 0 160Z" fill="${color}" stroke="#4c3030" stroke-opacity=".5" stroke-width="2"/>
      <path d="M0 0L150 80 0 65Z" fill="#fff0df" fill-opacity=".09"/>
      <path d="M5 13L132 80 5 147" fill="none" stroke="#f3d9bb" stroke-opacity=".28" stroke-width="1"/></g>`;
    if (name === 'velvetBlossom') return `<g transform="translate(80 80)">
      ${[0, 60, 120, 180, 240, 300].map((angle) => `<path d="M0 7C-22-6-38-37-23-61C-13-77 8-69 18-56C31-39 22-13 0 7Z" transform="rotate(${angle})" fill="${color}" stroke="#f0cabb" stroke-opacity=".65" stroke-width="1.4"/>`).join('')}
      ${[0, 60, 120, 180, 240, 300].map((angle) => `<path d="M0-5C-11-18-22-43-13-55C-5-64 6-58 10-48C15-35 7-16 0-5Z" transform="rotate(${angle})" fill="#ffd7c7" fill-opacity=".17"/>`).join('')}
      ${[0, 60, 120, 180, 240, 300].map((angle) => `<path d="M0 2Q-8-20-7-43" transform="rotate(${angle})" fill="none" stroke="#f9d8c9" stroke-opacity=".5" stroke-width="1.4"/>`).join('')}
      <circle r="13" fill="#e1bb86"/><circle r="7" fill="#6a3b37"/><g fill="#f3dcac"><circle cx="-4" cy="-3" r="1.6"/><circle cx="4" cy="-4" r="1.6"/><circle cx="3" cy="4" r="1.6"/><circle cx="-4" cy="4" r="1.6"/></g>
    </g>`;
    return `<path d="M5 80h65m20 0h65M80 70l10 10-10 10-10-10z" fill="${color}" stroke="${color}" stroke-width="2"/>`;
  }
  function textLayout(e, value) {
    const textValue = String(value == null ? e.text : value);
    const spacing = e.letterSpacing || 0;
    const lineHeight = e.lineHeight || 1.2;
    const wrap = (size) => {
      const max = Math.max(1, Math.floor(e.width / (size * .62 + spacing)));
      return textValue.split('\n').flatMap((paragraph) => {
        const words = paragraph.split(/\s+/);
        const lines = [];
        let line = '';
        for (const word of words) {
          if (line && `${line} ${word}`.length > max) { lines.push(line); line = ''; }
          let rest = word;
          while (rest.length > max) { lines.push(rest.slice(0, max)); rest = rest.slice(max); }
          line = line ? `${line} ${rest}` : rest;
        }
        lines.push(line);
        return lines;
      });
    };
    let size = e.size;
    let lines = wrap(size);
    while (size > (e.minFontSize || 12) && lines.length * size * lineHeight > e.height) {
      size -= 1;
      lines = wrap(size);
    }
    return { lines, size, lineHeight, spacing, fits: lines.length * size * lineHeight <= e.height };
  }
  function formatDatePart(value, part, language = 'en') {
    if (!value) return '';
    const date = new Date(`${value}:00+03:00`);
    if (Number.isNaN(date.getTime())) return String(value);
    if (part === 'time') return new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Dar_es_Salaam', hour: 'numeric', minute: '2-digit', hour12: true,
    }).format(date).toUpperCase();
    const parts = new Intl.DateTimeFormat(language === 'sw' ? 'sw-TZ' : 'en-GB', {
      timeZone: 'Africa/Dar_es_Salaam', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value: item }) => [type, item]));
    return `${values.day} ${values.month} ${values.year}\n${values.weekday}`.toUpperCase();
  }
  function element(e, value, scriptRenderer) {
    const transform = `translate(${e.x} ${e.y}) rotate(${e.rotation} ${e.width / 2} ${e.height / 2})`;
    if (e.type === 'asset') return `<g transform="${transform}" opacity="${e.opacity}"><svg width="${e.width}" height="${e.height}" viewBox="0 0 160 160" preserveAspectRatio="none">${art(e.asset, e.color)}</svg></g>`;
    const { lines, size, lineHeight, spacing } = textLayout(e, value);
    const x = e.align === 'left' ? 0 : e.align === 'right' ? e.width : e.width / 2;
    const anchor = e.align === 'left' ? 'start' : e.align === 'right' ? 'end' : 'middle';
    const text = lines.map((line, i) => scriptRenderer && e.font === 'script'
      ? scriptRenderer(line, { x, y: size + i * size * lineHeight, size, anchor, fill: e.color, letterSpacing: spacing })
      : `<text x="${x}" y="${size + i * size * lineHeight}" text-anchor="${anchor}">${escape(line)}</text>`).join('');
    return `<g transform="${transform}" opacity="${e.opacity}"><svg width="${e.width}" height="${e.height}" overflow="hidden"><g fill="${e.color}" font-family="${fonts[e.font]}" font-size="${size}" font-weight="${e.weight}" font-style="${e.italic ? 'italic' : 'normal'}" letter-spacing="${spacing}">${text}</g></svg></g>`;
  }
  function guestNameLayout(name, width, height, preferredSize = 30) {
    const measure = (value, size) => Array.from(value).reduce((total, char) => {
      if (/\s/.test(char)) return total + .35 * size;
      if (/[ilI.,'`:;!|]/.test(char)) return total + .4 * size;
      if (/[MW@%&]/.test(char)) return total + 1.15 * size;
      if (/[A-Z0-9]/.test(char)) return total + .85 * size;
      if (/[a-z]/.test(char)) return total + .75 * size;
      return total + 1.15 * size;
    }, 0);
    const wrap = (size) => {
      const lines = [];
      let line = '';
      for (const word of String(name || '').trim().split(/\s+/).filter(Boolean)) {
        const candidate = line ? `${line} ${word}` : word;
        if (measure(candidate, size) <= width) { line = candidate; continue; }
        if (measure(word, size) <= width) {
          if (line) lines.push(line);
          line = word;
          continue;
        }
        if (line && measure(`${line} ${Array.from(word)[0]}`, size) <= width) line += ' ';
        else if (line) { lines.push(line); line = ''; }
        for (const char of Array.from(word)) {
          if (line && measure(line + char, size) > width) { lines.push(line); line = ''; }
          line += char;
        }
      }
      if (line) lines.push(line);
      return lines;
    };
    for (let size = preferredSize; size >= 8; size -= 1) {
      const lines = wrap(size);
      if (lines.length <= 3 && lines.length * size * 1.15 <= height) return { lines, size };
    }
    throw new Error('Guest name does not fit in the card name area.');
  }
  function guestNameplate(name, { x, y, width, height, color = '#382b2d', accent = '#b39360' }) {
    const layout = guestNameLayout(name, width - 96, height - 8);
    const top = y + (height - layout.lines.length * layout.size * 1.15) / 2;
    const lines = layout.lines.map((line, index) =>
      `<text x="${x + width / 2}" y="${top + layout.size * .9 + index * layout.size * 1.15}" text-anchor="middle" font-family="Georgia, 'DejaVu Serif', serif" font-size="${layout.size}" font-weight="700" fill="${color}">${escape(line)}</text>`).join('');
    return `<g><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="7" fill="#fffdf8" fill-opacity=".96" stroke="${accent}" stroke-width="1.5"/>
      <path d="M${x + 16} ${y + height / 2}h14m-7-7 7 7-7 7M${x + width - 16} ${y + height / 2}h-14m7-7-7 7 7 7" fill="none" stroke="${accent}" stroke-width="1.5"/>${lines}</g>`;
  }
  function guestQrLayout(width, height) {
    const qrSize = 168;
    return {
      x: width / 2 - 180, y: height - 258, size: qrSize,
      logoX: width / 2 + 20, logoY: height - 258 + (qrSize - 60) / 2,
      panelY: height - 268, panelHeight: 248,
    };
  }
  function svg(d, values = {}, includeQrGuide = false, scriptRenderer, { showGuest = true } = {}) {
    const { width, height } = size(d);
    const qr = guestQrLayout(width, height);
    const elements = d.elements.map((e) => element(e, e.datePart
      ? formatDatePart(values.eventDateRaw || e.text, e.datePart, e.dateLocale)
      : e.binding && Object.hasOwn(values, e.binding) ? values[e.binding] : undefined, scriptRenderer)).join('');
    const guest = values.guestName || (includeQrGuide ? 'Guest name' : '');
    const admission = values.sw
      ? values.cardType === 'Double' ? 'KADI YA WATU 2' : 'KADI YA MTU 1'
      : values.cardType === 'Double' ? 'ADMITS 2 GUESTS' : 'ADMITS 1 GUEST';
    const guide = !showGuest ? '' : `${guestNameplate(guest, { x: width / 2 - 390, y: height - 360, width: 780, height: 58 })}
      <rect x="${width / 2 - 390}" y="${qr.panelY}" width="780" height="${qr.panelHeight}" rx="8" fill="#fffdf8" fill-opacity=".92" stroke="#d7c6ab" stroke-width="1"/>
      <rect x="${qr.x}" y="${qr.y}" width="${qr.size}" height="${qr.size}" fill="#fff"/>
      ${includeQrGuide ? `<rect x="${qr.x}" y="${qr.y}" width="${qr.size}" height="${qr.size}" fill="none" stroke="#333"/><text x="${qr.x + qr.size / 2}" y="${qr.y + qr.size / 2 + 10}" text-anchor="middle" font-family="Arial" font-size="24">QR</text><text x="${qr.logoX + 80}" y="${qr.y + qr.size / 2 + 10}" text-anchor="middle" font-family="Arial" font-size="24">digify</text>` : ''}
      <text x="${width / 2}" y="${height - 65}" text-anchor="middle" font-family="Arial, sans-serif" font-size="12" font-weight="700" fill="#382b2d">${admission}</text>
      <text x="${width / 2}" y="${height - 40}" text-anchor="middle" font-family="Arial" font-size="14" fill="#382b2d">${values.sw ? 'WASILISHA KADI HII MLANGONI' : 'KINDLY PRESENT THIS CARD AT ENTRY'}</text>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${bg(d, width, height)}${elements}${guide}</svg>`;
  }
  return { backgrounds, assets, fonts, bindings, validate, size, element, svg, textLayout, formatDatePart, guestNameLayout, guestNameplate, guestQrLayout };
}));
