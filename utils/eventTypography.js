'use strict';

const FONT_OPTIONS = ['editorial', 'modern', 'classic', 'script'];
const FORMAT_OPTIONS = ['as-entered', 'title-case', 'uppercase'];
const WEIGHT_OPTIONS = ['regular', 'bold', 'italic', 'bold-italic'];

const DEFAULT_TYPOGRAPHY_SETTINGS = {
  title: { font: 'editorial', size: 24, format: 'uppercase', weight: 'bold' },
  eventName: { font: 'editorial', size: 56, format: 'title-case', weight: 'bold' },
  details: { font: 'editorial', size: 20, format: 'as-entered', weight: 'regular' },
};

function defaultTypographySettings(category) {
  const settings = structuredClone(DEFAULT_TYPOGRAPHY_SETTINGS);
  if (category === 'graduation') {
    settings.title = { font: 'script', size: 30, format: 'title-case', weight: 'regular' };
  }
  if (['wedding', 'engagement', 'graduation'].includes(category)) {
    settings.eventName.font = 'script';
    settings.eventName.weight = 'regular';
  }
  return settings;
}

function getTypographySettings(event) {
  const legacyFont = ['editorial', 'modern', 'classic'].includes(event?.typeface) ? event.typeface : 'editorial';
  const legacyScale = Number.isInteger(Number(event?.textScale))
    ? Math.min(115, Math.max(85, Number(event.textScale))) / 100
    : 1;
  const defaults = defaultTypographySettings(event?.category);
  const fallback = {
    title: { ...defaults.title, font: event?.category === 'graduation' ? 'script' : legacyFont, size: Math.round(defaults.title.size * legacyScale) },
    eventName: {
      ...defaults.eventName,
      font: ['wedding', 'engagement', 'graduation'].includes(event?.category) ? 'script' : legacyFont,
      size: Math.round(defaults.eventName.size * legacyScale),
    },
    details: { ...defaults.details, font: legacyFont, size: Math.round(defaults.details.size * legacyScale) },
  };
  if (!event?.typographySettings || typeof event.typographySettings !== 'object') return fallback;
  return Object.fromEntries(
    Object.entries(DEFAULT_TYPOGRAPHY_SETTINGS).map(([key, defaults]) => [
      key,
      { ...fallback[key], ...(event.typographySettings[key] || {}) },
    ])
  );
}

function parseTypographySettings(body, fallback = DEFAULT_TYPOGRAPHY_SETTINGS) {
  const settings = {};
  const bounds = { title: [12, 36], eventName: [20, 72], details: [12, 24] };

  for (const key of Object.keys(DEFAULT_TYPOGRAPHY_SETTINGS)) {
    const defaults = fallback[key] || DEFAULT_TYPOGRAPHY_SETTINGS[key];
    const font = body[`${key}Font`] === undefined ? defaults.font : String(body[`${key}Font`]);
    const sizeValue = body[`${key}Size`] === undefined ? defaults.size : Number(body[`${key}Size`]);
    const format = body[`${key}Format`] === undefined ? defaults.format : String(body[`${key}Format`]);
    const weight = body[`${key}Weight`] === undefined ? defaults.weight : String(body[`${key}Weight`]);
    const [minSize, maxSize] = bounds[key];
    const size = Number(sizeValue);
    if (!FONT_OPTIONS.includes(font) || !FORMAT_OPTIONS.includes(format) ||
        !WEIGHT_OPTIONS.includes(weight) || !Number.isInteger(size) ||
        size < minSize || size > maxSize) {
      return { settings: null, error: 'Choose valid font, size, and text-format settings.' };
    }
    settings[key] = { font, size, format, weight };
  }

  return { settings, error: null };
}

module.exports = {
  DEFAULT_TYPOGRAPHY_SETTINGS,
  defaultTypographySettings,
  getTypographySettings,
  parseTypographySettings,
};
