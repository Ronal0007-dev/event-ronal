'use strict';
const CardDesign = require('../public/js/card-design');
const {
  formatDateTime,
  formatLocalEatInput,
  parseLocalEat
} = require('../utils/format');
const {
  sanitizeText
} = require('../utils/sanitizeInput');

function valuesForEvent(event, display = false) {
  return {
    eventName: event.eventName || '',
    brideName: event.brideName || '',
    groomName: event.groomName || '',
    graduateName: event.graduateName || '',
    eventDate: display ? formatDateTime(event.eventDate) : formatLocalEatInput(event.eventDate),
    eventDateRaw: formatLocalEatInput(event.eventDate),
    venue: event.venue || '',
    venueAddress: event.venueAddress || '',
  };
}

const textElement = (defaultColor) => (id, value, x, y, width, height, size, font, color = defaultColor, binding) => ({
  id,
  type: 'text',
  text: value,
  x,
  y,
  width,
  height,
  rotation: 0,
  opacity: 1,
  color,
  font,
  size,
  align: 'center',
  weight: 'normal',
  italic: false,
  ...(binding ? {
    binding
  } : {}),
});
const assetElement = (id, name, x, y, width, height, color, rotation = 0) => ({
  id,
  type: 'asset',
  asset: name,
  x,
  y,
  width,
  height,
  rotation,
  opacity: 1,
  color,
});

function withEventDetails(design, event) {
  const date = design.elements.find((element) => element.binding === 'eventDate');
  const venue = design.elements.find((element) => element.binding === 'venue');
  const address = design.elements.find((element) => element.binding === 'venueAddress');
  const x = date.x;
  const top = date.y;
  const column = date.width / 3;
  const width = column - 12;
  const locale = event.cardLanguage === 'sw' ? 'sw' : 'en';
  const ink = date.color;
  const label = textElement(ink);
  Object.assign(date, {
    x,
    y: top + 91,
    width,
    height: 58,
    size: 23,
    minFontSize: 8,
    datePart: 'date',
    dateLocale: locale,
    weight: 'bold'
  });
  Object.assign(venue, {
    x: x + column * 2,
    y: top + 91,
    width,
    height: 48,
    size: 23,
    minFontSize: 6,
    weight: 'bold'
  });
  Object.assign(address, {
    x: x + column * 2,
    y: top + 143,
    width,
    height: 60,
    size: 19,
    minFontSize: 6
  });
  const time = {
    ...date,
    id: 'detail-time-value',
    x: x + column,
    height: 45,
    datePart: 'time'
  };
  const labels = locale === 'sw' ? ['Tarehe', 'Muda', 'Mahali'] : ['Date', 'Time', 'Venue'];
  const icons = ['detailCalendar', 'detailClock', 'detailVenue'];
  for (let i = 0; i < 3; i += 1) {
    const center = x + column * i + width / 2;
    design.elements.push(
      assetElement(`detail-icon-${i}`, icons[i], center - 26, top, 52, 52, ink),
      label(`detail-label-${i}`, labels[i], x + column * i, top + 55, width, 34, 28, 'script', ink)
    );
    if (i < 2) design.elements.push(assetElement(`detail-rule-${i}`, 'detailRule', x + column * (i + 1) - 12, top, 20, 200, ink));
  }
  design.elements.push(time);
  return design;
}

function retirementDesign(event, key) {
  const styles = {
    'retirement-farewell-05-editorial': 'editorial',
    'retirement-farewell-06-burgundy-floral': 'floral',
    'retirement-farewell-07-sage-botanical': 'botanical',
  };
  const style = styles[key];
  if (!style) return null;
  const values = valuesForEvent(event);
  const sw = event.cardLanguage === 'sw';
  const ink = '#333333';
  const defaultAccent = style === 'floral' ? '#842837' : style === 'botanical' ? '#315e4b' : '#343434';
  const accent = /^#[0-9a-f]{6}$/i.test(event.accentColor || '') && event.accentColor.toLowerCase() !== '#d9801f' ?
    event.accentColor : defaultAccent;
  const wording = String((sw ? event.familyDescriptionSw : event.familyDescriptionEn) || event.familyDescription ||
      (sw ? 'Karibu tusherehekee hatua hii ya kipekee.' : 'Join us as we celebrate a remarkable journey.'))
    .replace(/\{\{\s*eventName\s*\}\}/gi, values.eventName);
  const contact = event.invitationContactName && event.invitationContactPhone ?
    `${event.invitationContactName} ${event.invitationContactPhone}` : '';
  const text = textElement(ink);
  const asset = assetElement;
  let elements;
  if (style === 'floral') {
    elements = [
      asset('frame', 'lineFrame', 55, 25, 970, 1080, '#d7cabb'),
      asset('flower-top', 'velvetBlossom', 820, 5, 245, 240, accent, 10),
      asset('lily-top', 'lily', 0, 5, 200, 190, '#f3eee6', -10),
      asset('flower-bottom', 'velvetBlossom', 5, 820, 220, 230, accent, -12),
      asset('lily-bottom', 'lily', 850, 880, 205, 200, '#f3eee6', 15),
    ];
  } else if (style === 'botanical') {
    elements = [
      asset('frame', 'lineFrame', 65, 30, 950, 1070, '#788679'),
      asset('foliage-top', 'retirementFoliage', 765, 5, 300, 290, '#90b4a1', 18),
      asset('foliage-bottom', 'retirementFoliage', 20, 800, 200, 250, '#9bb7a5', -20),
      asset('ribbon', 'ribbonTail', 0, 710, 130, 350, '#e5d6c3', 10),
    ];
  } else {
    elements = [
      asset('divider', 'divider', 300, 605, 480, 35, '#a29d97'),
    ];
  }
  elements.push(
    text('opening', sw ? 'JIUNGE NASI KUSHEREHEKEA' : 'PLEASE JOIN US TO CELEBRATE', 200, 120, 680, 42, 23, 'serif'),
    text('heading', sw ? 'Kustaafu' : style === 'floral' ? 'RETIREMENT' : 'Retirement', 115, 175, 850, 150, style === 'floral' ? 85 : 125, style === 'floral' ? 'serif' : 'script', accent),
    text('subheading', sw ? 'Sherehe' : 'Party', 200, 315, 680, 110, 88, 'script', accent),
    text('honouring', sw ? 'KWA HESHIMA YA' : 'IN HONOUR OF', 200, 425, 680, 42, 22, 'serif'),
    text('eventName', values.eventName, 190, 475, 700, 85, 55, style === 'floral' ? 'script' : 'serif', style === 'floral' ? accent : ink, 'eventName'),
    text('invitation', wording, 200, 565, 680, 65, 24, 'serif'),
    text('eventDate', values.eventDate, 200, 650, 680, 65, 30, 'serif', ink, 'eventDate'),
    text('venue', values.venue, 200, 730, 680, 65, 29, 'serif', ink, 'venue'),
    text('venueAddress', values.venueAddress, 200, 800, 680, 60, 24, 'serif', ink, 'venueAddress')
  );
  if (event.hostFamily) elements.push(text('host', event.hostFamily, 200, 870, 680, 45, 20, 'serif'));
  if (event.receptionDetails) elements.push(text('reception', event.receptionDetails, 200, 915, 680, 45, 20, 'serif'));
  if (event.rsvpDetails || contact) elements.push(text('rsvp', [event.rsvpDetails, contact].filter(Boolean).join('\n'), 200, 965, 680, 95, 20, 'serif'));
  return withEventDetails({
    orientation: 'portrait',
    background: style === 'floral' ? 'floral' : style === 'botanical' ? 'retirementLinen' : 'white',
    elements
  }, event);
}

function confirmationDesign(event, key) {
  const styles = {
    'confirmation-05-crimson-dove': 'crimson',
    'confirmation-06-gilded-lilies': 'gilded',
    'confirmation-07-rosary-grace': 'rosary',
  };
  const style = styles[key];
  if (!style) return null;
  const values = valuesForEvent(event);
  const sw = event.cardLanguage === 'sw';
  const ink = '#37332f';
  const defaultAccent = style === 'crimson' ? '#9a2535' : style === 'gilded' ? '#9b6c24' : '#596d80';
  const accent = /^#[0-9a-f]{6}$/i.test(event.accentColor || '') && event.accentColor.toLowerCase() !== '#a0782a' ?
    event.accentColor : defaultAccent;
  const wording = String((sw ? event.familyDescriptionSw : event.familyDescriptionEn) || event.familyDescription ||
      (sw ? 'Karibu tusherehekee sakramenti hii pamoja.' : 'Please join us as we celebrate this special sacrament.'))
    .replace(/\{\{\s*eventName\s*\}\}/gi, values.eventName);
  const contact = event.invitationContactName && event.invitationContactPhone ?
    `${event.invitationContactName} ${event.invitationContactPhone}` : '';
  const text = textElement(ink);
  const asset = assetElement;
  let elements;
  if (style === 'crimson') {
    elements = [
      asset('corner-top', 'cornerSash', 0, 0, 250, 350, accent),
      asset('corner-bottom', 'cornerSash', 830, 765, 250, 350, accent, 180),
      asset('cross', 'confirmationCross', 425, 55, 190, 220, accent),
      asset('dove', 'confirmationDove', 555, 105, 175, 175, '#fffefa'),
    ];
  } else if (style === 'gilded') {
    elements = [
      asset('wash-top', 'watercolorCorner', 0, 0, 300, 340, '#f2d6d3'),
      asset('wash-bottom', 'watercolorCorner', 780, 760, 300, 340, '#f2d6d3', 180),
      asset('frame', 'frame', 70, 30, 940, 1070, '#bb9149'),
      asset('rays', 'confirmationRays', 390, 15, 300, 300, '#bf9550'),
      asset('cross', 'confirmationCross', 455, 45, 170, 210, accent),
      asset('dove', 'confirmationDove', 550, 120, 160, 155, '#fffdf8'),
      asset('lily-top', 'lily', 850, 5, 210, 220, '#f6f1e7', 10),
      asset('lily-bottom', 'lily', 20, 850, 210, 220, '#f6f1e7', -10),
      asset('leaves', 'garland', 815, 170, 200, 300, '#8a9678', 15),
    ];
  } else {
    elements = [
      asset('frame', 'frame', 70, 30, 940, 1070, '#a3b6c2'),
      asset('rosary', 'rosary', 25, 10, 250, 510, '#8194a1', -8),
      asset('cross', 'confirmationCross', 475, 65, 130, 180, '#b38b50'),
      asset('sprig', 'bridalSprig', 820, 740, 235, 320, '#a5b7bf', 10),
      asset('flowers', 'ivoryBouquet', 810, 895, 220, 200, '#f1f3f1', -10),
    ];
  }
  elements.push(
    text('opening', sw ? 'JIUNGE NASI KUSHEREHEKEA' : 'PLEASE JOIN US TO CELEBRATE', 200, 275, 680, 42, 20, 'serif'),
    text('heading', sw ? 'Kipaimara' : 'Confirmation', 155, 330, 770, 100, 72, 'script', accent),
    text('invitation', wording, 200, 445, 680, 70, 20, 'serif'),
    text('eventName', values.eventName, 200, 525, 680, 78, 40, 'serif', ink, 'eventName'),
    text('eventDate', values.eventDate, 200, 615, 680, 60, 25, 'serif', ink, 'eventDate'),
    text('venue', values.venue, 200, 685, 680, 58, 25, 'serif', ink, 'venue'),
    text('venueAddress', values.venueAddress, 200, 755, 680, 58, 20, 'serif', ink, 'venueAddress')
  );
  if (event.receptionDetails) elements.push(text('reception', event.receptionDetails, 200, 830, 680, 80, 19, 'serif'));
  if (event.rsvpDetails || contact) elements.push(text('rsvp', [event.rsvpDetails, contact].filter(Boolean).join('\n'), 200, 930, 680, 100, 19, 'serif'));
  return withEventDetails({
    orientation: 'portrait',
    background: style === 'gilded' ? 'ivory' : style === 'rosary' ? 'silk' : 'white',
    elements
  }, event);
}

function bridalShowerDesign(event, key) {
  const styles = {
    'bridal-shower-05-petal-watercolour': 'petal',
    'bridal-shower-06-pearl-ribbon': 'pearl',
    'bridal-shower-07-blue-botanical': 'blue',
  };
  const style = styles[key];
  if (!style) return null;
  const values = valuesForEvent(event);
  const sw = event.cardLanguage === 'sw';
  const ink = style === 'blue' ? '#293f53' : '#443339';
  const defaultAccent = style === 'blue' ? '#385b77' : style === 'pearl' ? '#886f55' : '#963c56';
  const accent = /^#[0-9a-f]{6}$/i.test(event.accentColor || '') && event.accentColor.toLowerCase() !== '#d4688a' ?
    event.accentColor : defaultAccent;
  const wording = String((sw ? event.familyDescriptionSw : event.familyDescriptionEn) || event.familyDescription ||
      (sw ? 'Karibu tusherehekee pamoja nasi.' : 'Join us for a special celebration.'))
    .replace(/\{\{\s*eventName\s*\}\}/gi, values.eventName);
  const contact = event.invitationContactName && event.invitationContactPhone ?
    `${event.invitationContactName} ${event.invitationContactPhone}` : '';
  const text = textElement(ink);
  const asset = assetElement;
  let elements;
  if (style === 'petal') {
    elements = [
      asset('wash-top', 'watercolorCorner', 0, 0, 320, 400, '#f2d5e0'),
      asset('wash-bottom', 'watercolorCorner', 760, 700, 320, 400, '#f2d5e0', 180),
      asset('flower-top', 'velvetBlossom', 0, 0, 250, 240, '#ac5e75', -15),
      asset('flower-right', 'velvetBlossom', 875, 110, 195, 190, '#9e526d', 12),
      asset('flower-bottom', 'velvetBlossom', 820, 850, 240, 240, '#b46b80', 20),
      text('opening', sw ? 'JIUNGE NASI' : 'PLEASE JOIN US FOR A', 180, 155, 720, 45, 22, 'serif'),
      text('heading', sw ? 'Sherehe ya' : 'Bridal', 170, 230, 740, 125, 92, 'script', accent),
      text('subheading', sw ? 'BI HARUSI' : 'SHOWER', 200, 360, 680, 70, 43, 'serif', accent),
    ];
  } else if (style === 'pearl') {
    elements = [
      asset('ribbon-left', 'ribbonTail', 0, 80, 175, 950, '#e2d4c2'),
      asset('ribbon-right', 'ribbonTail', 905, 80, 175, 950, '#e2d4c2', 180),
      asset('bow', 'satinBow', 250, -35, 580, 280, '#e5d7c6'),
      asset('pearl-left', 'bridalPearl', 95, 475, 55, 55, '#f4e9dc'),
      asset('pearl-right', 'bridalPearl', 930, 730, 55, 55, '#f4e9dc'),
      asset('divider', 'divider', 350, 405, 380, 40, '#b69b7a'),
      text('opening', sw ? 'JIUNGE NASI' : 'PLEASE JOIN US FOR A', 190, 185, 700, 45, 21, 'serif'),
      text('heading', sw ? 'BI HARUSI' : 'BRIDAL', 190, 250, 700, 80, 58, 'serif', accent),
      text('subheading', sw ? 'Sherehe' : 'shower', 190, 325, 700, 90, 67, 'script', accent),
    ];
  } else {
    elements = [
      asset('arch', 'frame', 70, 35, 940, 1060, '#9bb1c4'),
      asset('sprig-top', 'bridalSprig', 10, 0, 240, 330, '#9eafad', -8),
      asset('sprig-bottom', 'bridalSprig', 10, 725, 235, 330, '#9eafad', 5),
      asset('bride', 'bridalFigure', 785, 690, 250, 385, '#b6cadd'),
      asset('divider', 'divider', 350, 390, 380, 40, '#9bb1c4'),
      text('opening', sw ? 'JAMBO ZURI LINAANZA' : 'SOMETHING BEAUTIFUL IS BEGINNING', 185, 165, 710, 55, 21, 'serif', ink),
      text('heading', sw ? 'Bi Harusi' : 'Bride to Be', 165, 245, 750, 125, 86, 'script', accent),
    ];
  }
  const detailsWidth = style === 'blue' ? 560 : 680;
  elements.push(
    text('honouring', sw ? 'KWA HESHIMA YA' : 'HONOURING', 200, 445, detailsWidth, 40, 19, 'serif'),
    text('eventName', values.eventName, 200, 500, detailsWidth, 90, 43, 'serif', ink, 'eventName'),
    text('invitation', wording, 200, 605, detailsWidth, 85, 22, 'serif'),
    text('eventDate', values.eventDate, 200, 710, detailsWidth, 65, 26, 'serif', ink, 'eventDate'),
    text('venue', values.venue, 200, 785, detailsWidth, 65, 26, 'serif', ink, 'venue'),
    text('venueAddress', values.venueAddress, 200, 860, detailsWidth, 65, 20, 'serif', ink, 'venueAddress')
  );
  if (event.rsvpDetails || contact) {
    elements.push(text('rsvp', [event.rsvpDetails, contact].filter(Boolean).join('\n'), 200, 945, detailsWidth, 105, 19, 'serif'));
  }
  return withEventDetails({
    orientation: 'portrait',
    background: style === 'blue' ? 'mistBlue' : style === 'pearl' ? 'silk' : 'white',
    elements
  }, event);
}

function birthdayDesign(event, key) {
  const styles = {
    'birthday-05-burgundy-envelope': 'envelope',
    'birthday-06-sage-ribbon': 'sage',
    'birthday-07-velvet-bloom': 'floral',
  };
  const style = styles[key];
  if (!style) return null;
  const values = valuesForEvent(event);
  const sw = event.cardLanguage === 'sw';
  const sage = style === 'sage';
  const ink = sage ? '#fff9ed' : '#522c31';
  const defaultAccent = sage ? '#354b3c' : '#6e1d30';
  const accent = /^#[0-9a-f]{6}$/i.test(event.accentColor || '') && event.accentColor.toLowerCase() !== '#e4572e' ?
    event.accentColor : defaultAccent;
  const headingColor = sage ? '#e5cfa5' : accent;
  const wording = String((sw ? event.familyDescriptionSw : event.familyDescriptionEn) || event.familyDescription ||
      (sw ? 'Karibu tusherehekee siku hii ya kipekee pamoja.' : 'Join us for a day of joy and beautiful memories.'))
    .replace(/\{\{\s*eventName\s*\}\}/gi, values.eventName);
  const contact = event.invitationContactName && event.invitationContactPhone ?
    `${event.invitationContactName} ${event.invitationContactPhone}` : '';
  const text = textElement(ink);
  const asset = assetElement;
  let elements;
  if (style === 'envelope') {
    elements = [
      asset('paper', 'paperPanel', 110, 30, 860, 1070, '#f5eadc'),
      asset('left-fold', 'envelopeSide', 0, 565, 165, 515, accent),
      asset('right-fold', 'envelopeSide', 915, 565, 165, 515, accent, 180),
      asset('left-ribbon', 'ribbonTail', 20, 85, 140, 915, accent),
      asset('right-ribbon', 'ribbonTail', 920, 85, 140, 915, accent, 180),
      asset('bow', 'satinBow', 320, -35, 440, 220, accent),
      asset('seal', 'seal', 790, 985, 96, 96, accent),
      text('opening', sw ? 'Unakaribishwa' : "You're invited", 200, 150, 680, 80, 57, 'script', ink),
      text('heading', sw ? 'SIKU YA KUZALIWA' : 'BIRTHDAY', 190, 245, 700, 90, 63, 'serif', headingColor),
      text('occasion', sw ? 'TUNASHEREHEKEA' : 'A CELEBRATION FOR', 200, 340, 680, 42, 19, 'serif', ink),
    ];
  } else if (sage) {
    elements = [
      asset('frame', 'lineFrame', 55, 30, 970, 1080, '#f5eee3'),
      asset('left-ribbon', 'ribbonTail', 0, 100, 160, 950, accent),
      asset('right-ribbon', 'ribbonTail', 920, 100, 160, 950, accent, 180),
      asset('bow', 'satinBow', 20, -40, 390, 240, accent),
      asset('divider', 'divider', 350, 365, 380, 40, '#e1c89d'),
      text('opening', sw ? 'JIUNGE NASI' : 'PLEASE JOIN US', 200, 165, 680, 45, 22, 'serif', ink),
      text('heading', sw ? 'Kuzaliwa' : 'Birthday', 180, 225, 720, 120, 87, 'script', headingColor),
      text('occasion', sw ? 'KUSHEREHEKEA' : 'A CELEBRATION FOR', 200, 365, 680, 45, 19, 'serif', ink),
    ];
  } else {
    elements = [
      asset('arch', 'ivoryArch', 65, 20, 950, 1085, '#f7eee3'),
      asset('upper-flower', 'velvetBlossom', 35, 25, 235, 230, accent, -12),
      asset('upper-flower-small', 'velvetBlossom', 180, 0, 145, 145, '#9d4b52', 20),
      asset('lower-flower', 'velvetBlossom', 810, 830, 260, 260, accent, 12),
      asset('lower-flower-small', 'velvetBlossom', 30, 920, 155, 155, '#9d4b52', -18),
      asset('divider', 'divider', 350, 365, 380, 40, '#b48f71'),
      text('opening', sw ? 'UNAKARIBISHWA' : "YOU'RE INVITED TO", 200, 155, 680, 45, 22, 'serif', ink),
      text('heading', sw ? 'Kuzaliwa' : 'Birthday', 180, 225, 720, 120, 87, 'script', headingColor),
      text('occasion', sw ? 'SHEREHE YA' : 'CELEBRATION FOR', 200, 365, 680, 45, 19, 'serif', ink),
    ];
  }
  elements.push(
    text('eventName', values.eventName, 200, 425, 680, 92, 48, 'serif', ink, 'eventName'),
    text('invitation', wording, 200, 530, 680, 90, 22, 'serif', ink),
    text('eventDate', values.eventDate, 200, 635, 680, 65, 27, 'serif', ink, 'eventDate'),
    text('venue', values.venue, 200, 710, 680, 65, 27, 'serif', ink, 'venue'),
    text('venueAddress', values.venueAddress, 200, 785, 680, 65, 21, 'serif', ink, 'venueAddress')
  );
  if (event.rsvpDetails || contact) {
    elements.push(text('rsvp', [event.rsvpDetails, contact].filter(Boolean).join('\n'), 220, 865, 640, 90, 20, 'serif', ink));
  }
  elements.push(text('closing', sw ? 'Tutaonana!' : 'See you there!', 230, 975, 620, 75, 43, 'script', headingColor));
  return withEventDetails({
    orientation: 'portrait',
    background: sage ? 'sagePaper' : 'burgundy',
    elements
  }, event);
}

function babyShowerDesign(event, key) {
  const styles = {
    'baby-shower-05-sage-nursery': 'nursery',
    'baby-shower-06-blush-blossom': 'blossom',
    'baby-shower-07-ivory-embrace': 'embrace',
  };
  const style = styles[key];
  if (!style) return null;
  const values = valuesForEvent(event);
  const sw = event.cardLanguage === 'sw';
  const ink = '#51473f';
  const defaultAccent = style === 'nursery' ? '#788879' : style === 'blossom' ? '#aa6873' : '#a98965';
  const accent = /^#[0-9a-f]{6}$/i.test(event.accentColor || '') && event.accentColor.toLowerCase() !== '#4f9a89' ?
    event.accentColor : defaultAccent;
  const wording = String((sw ? event.familyDescriptionSw : event.familyDescriptionEn) || event.familyDescription ||
      (sw ? 'Karibu tusherehekee ujio wa mtoto pamoja.' : 'Join us as we celebrate a little one on the way.'))
    .replace(/\{\{\s*eventName\s*\}\}/gi, values.eventName);
  const contact = event.invitationContactName && event.invitationContactPhone ?
    `${event.invitationContactName} ${event.invitationContactPhone}` : '';
  const text = textElement(ink);
  const asset = assetElement;
  let elements;
  let x = 200;
  let width = 680;
  let top;
  if (style === 'nursery') {
    elements = [
      asset('onesie', 'onesie', 20, 85, 165, 190, '#d7e1df', -7),
      asset('bib', 'babyBib', 900, 95, 155, 175, '#d5e0df', 8),
      asset('clothesline', 'nurseryLine', 80, 405, 920, 120, '#b49770'),
      asset('hanging-bib', 'babyBib', 185, 460, 92, 95, '#d5e0df'),
      asset('hanging-onesie', 'onesie', 310, 465, 92, 95, '#d7e1df'),
      asset('hanging-feet', 'babyFeet', 445, 470, 95, 85, '#b69b79'),
      asset('hanging-teddy', 'teddy', 575, 465, 95, 95, '#dfc5ae'),
      asset('hanging-rainbow', 'rainbow', 700, 460, 95, 95, '#c6d0c3'),
      asset('rainbow', 'rainbow', 30, 855, 170, 170, '#c6d0c3'),
      text('opening', sw ? 'JIUNGE NASI' : 'PLEASE JOIN US FOR A', 200, 125, 680, 48, 23, 'sans', ink),
      text('heading', 'BABY', 200, 185, 680, 115, 92, 'serif', accent),
      text('subheading', 'Shower', 175, 300, 730, 105, 78, 'script', '#ae8d68'),
    ];
    top = 565;
  } else if (style === 'blossom') {
    elements = [
      asset('arch', 'frame', 70, 30, 940, 1065, '#b9955d'),
      asset('blossoms-left', 'ivoryBouquet', 5, 135, 205, 250, '#f2d5d4', -12),
      asset('blossoms-right', 'ivoryBouquet', 875, 750, 195, 220, '#f0d2cf', 12),
      asset('teddy', 'teddy', 0, 815, 200, 240, '#dfc5ae'),
      asset('footprints', 'babyFeet', 455, 85, 170, 140, '#ac805e'),
      text('heading', 'Baby Shower', 185, 230, 710, 115, 86, 'script', accent),
      text('opening', sw ? 'MWALIKO' : 'INVITATION', 200, 345, 680, 48, 24, 'serif', ink),
      asset('bow', 'bow', 495, 400, 90, 60, '#d39ca3'),
    ];
    top = 475;
  } else {
    x = 345;
    width = 650;
    elements = [
      asset('mother', 'maternalProfile', 10, 70, 340, 1000, '#e8dfd3'),
      asset('botanical', 'garland', 885, 70, 160, 240, '#a7af9a', 14),
      text('opening', sw ? 'JIUNGE NASI' : 'JOIN US FOR A', x, 135, width, 45, 21, 'serif', ink),
      text('heading', 'BABY', x, 205, width, 90, 72, 'serif', ink),
      text('subheading', 'shower', x, 290, width, 110, 75, 'script', accent),
      text('honouring', sw ? 'KWA HESHIMA YA' : 'HONOURING', x, 405, width, 45, 20, 'serif', ink),
      asset('divider', 'divider', 470, 560, 400, 35, accent),
    ];
    top = 465;
  }
  const detailsTop = style === 'embrace' ? 720 : top + 200;
  elements.push(
    text('eventName', values.eventName, x, top, width, 92, 42, 'serif', ink, 'eventName'),
    text('invitation', wording, x, detailsTop - 105, width, 95, 22, 'serif'),
    text('eventDate', values.eventDate, x, detailsTop, width, 65, 26, 'serif', ink, 'eventDate'),
    text('venue', values.venue, x, detailsTop + 72, width, 60, 26, 'serif', ink, 'venue'),
    text('venueAddress', values.venueAddress, x, detailsTop + 140, width, 65, 20, 'serif', ink, 'venueAddress')
  );
  if (event.rsvpDetails || contact) {
    elements.push(text('rsvp', [event.rsvpDetails, contact].filter(Boolean).join('\n'), x, detailsTop + 212, width, 105, 19, 'serif'));
  }
  return withEventDetails({
    orientation: 'portrait',
    background: style === 'nursery' ? 'white' : style === 'blossom' ? 'blush' : 'ivory',
    elements
  }, event);
}

function anniversaryDesign(event, key) {
  const styles = {
    'anniversary-05-gilded-lilies': 'lilies',
    'anniversary-06-candlelit-garden': 'garden',
    'anniversary-07-forever-keepsake': 'keepsake',
  };
  const style = styles[key];
  if (!style) return null;
  const values = valuesForEvent(event);
  const sw = event.cardLanguage === 'sw';
  const gold = /^#[0-9a-f]{6}$/i.test(event.accentColor || '') && event.accentColor.toLowerCase() !== '#7d1f3a' ?
    event.accentColor : '#987342';
  const ink = '#514136';
  const floral = '#eee5d6';
  const wording = String((sw ? event.familyDescriptionSw : event.familyDescriptionEn) || event.familyDescription ||
      (sw ? 'Tafadhali jiunge nasi kusherehekea' : 'Together with our loved ones, we invite you to celebrate'))
    .replace(/\{\{\s*eventName\s*\}\}/gi, values.eventName);
  const contact = event.invitationContactName && event.invitationContactPhone ?
    `${event.invitationContactName} ${event.invitationContactPhone}` : '';
  const text = textElement(ink);
  const asset = assetElement;
  const elements = [];
  if (style === 'lilies') {
    elements.push(
      asset('lily-upper', 'lily', 785, 125, 265, 300, floral, -12),
      asset('lily-lower', 'lily', 790, 560, 260, 290, floral, 18),
      asset('gold-rings', 'rings', 730, 925, 160, 115, gold),
      text('opening', sw ? 'SHEREHE YA' : 'CELEBRATING', 200, 125, 575, 42, 24, 'serif', gold),
      text('milestone', sw ? 'Pamoja' : 'Our', 190, 185, 595, 165, 135, 'serif', gold),
      text('heading', sw ? 'Kumbukizi' : 'Anniversary', 160, 350, 650, 105, 78, 'script', gold),
      asset('divider', 'divider', 350, 438, 280, 35, gold)
    );
  } else if (style === 'garden') {
    elements.push(
      asset('garland-left', 'garland', 10, 70, 170, 680, '#80866d', -4),
      asset('garland-right', 'garland', 870, 340, 170, 400, '#899078', 15),
      asset('candle', 'candle', 50, 860, 170, 200, '#ead7b4'),
      asset('flowers', 'ivoryBouquet', 825, 805, 220, 205, floral),
      text('opening', sw ? 'TUNAKUALIKA' : 'PLEASE JOIN US', 190, 140, 700, 42, 24, 'serif', ink),
      text('heading', sw ? 'Kumbukizi' : 'Anniversary', 160, 215, 760, 150, 105, 'script', '#9d7358'),
      asset('divider', 'divider', 350, 365, 380, 40, '#ac8a68'),
      text('sentiment', sw ? 'Kusherehekea safari yetu pamoja' : 'A celebration of love and memories', 200, 420, 680, 66, 26, 'serif', ink)
    );
  } else {
    elements.push(
      asset('botanical-left', 'garland', 25, 490, 180, 400, '#9a9a7f', -18),
      asset('flowers-left', 'ivoryBouquet', 10, 730, 245, 240, floral, -8),
      asset('flowers-right', 'ivoryBouquet', 850, 790, 200, 190, '#e8dccc', 18),
      asset('keepsake-rings', 'rings', 800, 990, 150, 100, gold),
      text('opening', sw ? 'SHEREHE YA' : 'A CELEBRATION OF', 180, 120, 720, 45, 24, 'serif', ink),
      text('heading', sw ? 'KUMBUKIZI' : 'ANNIVERSARY', 100, 190, 880, 105, 68, 'serif', gold),
      asset('divider', 'divider', 340, 300, 400, 40, gold),
      text('sentiment', sw ? 'Milele pamoja' : 'Forever & always', 190, 350, 700, 100, 72, 'script', ink)
    );
  }
  const top = style === 'garden' ? 510 : style === 'keepsake' ? 465 : 485;
  elements.push(
    text('eventName', values.eventName, 205, top, 670, 100, 47, 'serif', ink, 'eventName'),
    text('invitation', wording, 205, top + 105, 670, 90, 22, 'serif'),
    text('eventDate', values.eventDate, 205, top + 200, 670, 70, 27, 'serif', ink, 'eventDate'),
    text('venue', values.venue, 205, top + 280, 670, 65, 27, 'serif', ink, 'venue'),
    text('venueAddress', values.venueAddress, 205, top + 350, 670, 60, 21, 'serif', ink, 'venueAddress')
  );
  if (event.rsvpDetails || contact) elements.push(text('rsvp', [event.rsvpDetails, contact].filter(Boolean).join('\n'), 205, top + 415, 670, 95, 20, 'serif'));
  return withEventDetails({
    orientation: 'portrait',
    background: style === 'lilies' ? 'silk' : style === 'garden' ? 'champagne' : 'satin',
    elements
  }, event);
}

function defaultDesign(event) {
  if (event.category === 'retirement-farewell' && !event.customBackgroundUrl) {
    const design = retirementDesign(event, event.template?.designKey || 'retirement-farewell-05-editorial');
    if (design) return design;
  }
  if (event.category === 'confirmation' && !event.customBackgroundUrl) {
    const design = confirmationDesign(event, event.template?.designKey || 'confirmation-05-crimson-dove');
    if (design) return design;
  }
  if (event.category === 'bridal-shower' && !event.customBackgroundUrl) {
    const design = bridalShowerDesign(event, event.template?.designKey || 'bridal-shower-05-petal-watercolour');
    if (design) return design;
  }
  if (event.category === 'birthday' && !event.customBackgroundUrl) {
    const design = birthdayDesign(event, event.template?.designKey || 'birthday-05-burgundy-envelope');
    if (design) return design;
  }
  if (event.category === 'baby-shower' && !event.customBackgroundUrl) {
    const design = babyShowerDesign(event, event.template?.designKey || 'baby-shower-05-sage-nursery');
    if (design) return design;
  }
  if (event.category === 'anniversary' && !event.customBackgroundUrl) {
    const design = anniversaryDesign(event, event.template?.designKey || 'anniversary-05-gilded-lilies');
    if (design) return design;
  }
  const values = valuesForEvent(event);
  const item = (binding, y, size, font, height = 100) => ({
    id: binding,
    type: 'text',
    binding,
    text: values[binding],
    x: 150,
    y,
    width: 780,
    height,
    rotation: 0,
    opacity: 1,
    color: '#382b2d',
    font,
    size,
    align: 'center',
    weight: 'normal',
    italic: false,
  });
  const message = (id, text, y) => ({
    id,
    type: 'text',
    text,
    x: 150,
    y,
    width: 780,
    height: 75,
    rotation: 0,
    opacity: 1,
    color: '#382b2d',
    font: 'serif',
    size: 22,
    align: 'center',
    weight: 'normal',
    italic: false,
  });
  const elements = [item('eventName', 190, 48, 'serif')];
  if (event.brideName || event.groomName) {
    elements.push(item('brideName', 360, 82, 'script'), item('groomName', 500, 82, 'script'));
  } else if (event.graduateName) {
    elements.push(item('graduateName', 420, 82, 'script'));
  }
  const wording = event.category === 'graduation' ? event.graduationMessage :
    (event.cardLanguage === 'sw' ? event.familyDescriptionSw : event.familyDescriptionEn);
  if (event.category === 'graduation' && event.graduationYear) elements.push(message('year', String(event.graduationYear), 530));
  if (wording) elements.push(message('message', wording, 590));
  elements.push(item('eventDate', 700, 28, 'serif'), item('venue', 780, 30, 'serif'), item('venueAddress', 835, 22, 'serif'));
  const closing = event.category === 'graduation' ? event.graduationClosing : event.receptionDetails;
  if (closing) elements.push(message('closing', closing, 890));
  if (event.rsvpDetails) elements.push(message('rsvp', event.rsvpDetails, 945));
  return withEventDetails({
    orientation: 'portrait',
    background: 'ivory',
    elements
  }, event);
}

function validateAndUpdates(design) {
  if (!CardDesign.validate(design)) return {
    error: 'The card design contains invalid elements.'
  };
  const updates = {};
  for (const element of design.elements) {
    if (element.type !== 'text') continue;
    const text = sanitizeText(element.text);
    if (!element.binding) {
      if (!CardDesign.textLayout(element, element.text).fits) return {
        error: 'A text box is too small. Enlarge it to fit its message.'
      };
      continue;
    }
    if (element.binding === 'eventDate') {
      const date = parseLocalEat(text);
      if (!date || formatLocalEatInput(date) !== text) return {
        error: 'Enter a valid event date and time.'
      };
      if (updates.eventDate && updates.eventDate.getTime() !== date.getTime()) return {
        error: 'Date and time details must use the same event date and time.'
      };
      updates.eventDate = date;
      const displayed = element.datePart ? CardDesign.formatDatePart(text, element.datePart, element.dateLocale) : formatDateTime(date);
      if (!CardDesign.textLayout(element, displayed).fits) return {
        error: 'The date text box is too small. Enlarge it to fit the date.'
      };
    } else {
      const limits = {
        eventName: [3, 160],
        brideName: [0, 120],
        groomName: [0, 120],
        graduateName: [0, 120],
        venue: [2, 255],
        venueAddress: [0, 255]
      };
      const [min, max] = limits[element.binding];
      if (text.length < min || text.length > max) return {
        error: `Invalid ${element.binding} length.`
      };
      if (!CardDesign.textLayout(element, text).fits) return {
        error: 'A text box is too small. Enlarge it to fit its message.'
      };
      updates[element.binding] = text || null;
    }
  }
  return {
    updates
  };
}

module.exports = {
  defaultDesign,
  retirementDesign,
  confirmationDesign,
  bridalShowerDesign,
  birthdayDesign,
  anniversaryDesign,
  babyShowerDesign,
  valuesForEvent,
  validateAndUpdates
};
