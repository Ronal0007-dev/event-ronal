'use strict';
/**
 * Registers every recolourable design from services/templateDesigns.js in the card_templates table.
 * Safe to re-run: current designs are refreshed and legacy event references are remapped before retirement.
 * Legacy image-only templates from the first release are retired.
 *
 *   npm run seed
 */
require('dotenv').config();
const { DESIGNS } = require('../services/templateDesigns');
const { WEDDING_IMAGE_TEMPLATES } = require('../services/weddingImageTemplates');
const { sequelize, CardTemplate, Event } = require('../models');
const ALL_DESIGNS = [...DESIGNS, ...WEDDING_IMAGE_TEMPLATES];

const BIRTHDAY_REPLACEMENTS = {
  'birthday-01-confetti-social': 'birthday-05-burgundy-envelope',
  'birthday-02-balloon-bouquet': 'birthday-06-sage-ribbon',
  'birthday-03-garden-soiree': 'birthday-07-velvet-bloom',
  'birthday-04-gilded-arch': 'birthday-05-burgundy-envelope',
};
const RETIREMENT_REPLACEMENTS = {
  'retirement-farewell-01-new-chapter': 'retirement-farewell-05-editorial',
  'retirement-farewell-02-calm-horizon': 'retirement-farewell-07-sage-botanical',
  'retirement-farewell-03-garden-gathering': 'retirement-farewell-07-sage-botanical',
  'retirement-farewell-04-timeless-tribute': 'retirement-farewell-06-burgundy-floral',
};

async function seedTemplates({ silent = false } = {}) {
  let created = 0;
  let updated = 0;

  await sequelize.transaction(async (transaction) => {
    for (const d of ALL_DESIGNS) {
      const weddingLayout = d.weddingLayout;
      const qrPositionX = weddingLayout === 'editorial' ? 740 : weddingLayout === 'sage' ? 390 : 410;
      const qrPositionY = weddingLayout ? 1140 : 1040;
      const exists = await CardTemplate.findOne({ where: { designKey: d.key }, transaction });
      if (exists) {
        const values = {
          name: d.name,
          category: d.category,
          backgroundImageUrl: d.imageFile ? `/templates/${d.imageFile}` : `/template-preview/${d.key}`,
          qrPositionX,
          qrPositionY,
        };
        if (Object.entries(values).some(([key, value]) => exists[key] !== value)) {
          await exists.update(values, { transaction });
          updated += 1;
        }
      } else {
        await CardTemplate.create({
          name: d.name,
          category: d.category,
          designKey: d.key,
          backgroundImageUrl: d.imageFile ? `/templates/${d.imageFile}` : `/template-preview/${d.key}`,
          textColor: '#2b2b2b',
          qrPositionX,
          qrPositionY,
          namePositionX: 540,
          namePositionY: 700,
        }, { transaction });
        created += 1;
      }
    }

    const canonicalTemplates = await Promise.all(ALL_DESIGNS.map((design) =>
      CardTemplate.findOne({ where: { category: design.category, designKey: design.key }, transaction })
    ));
    const canonicalByKey = new Map(canonicalTemplates.filter(Boolean).map((template) => [template.designKey, template]));
    const fallbackByCategory = new Map();
    for (const design of ALL_DESIGNS) {
      if (!fallbackByCategory.has(design.category)) {
        const fallback = canonicalByKey.get(design.key);
        if (fallback) fallbackByCategory.set(design.category, fallback);
      }
    }

    const oldTemplates = await CardTemplate.findAll({ transaction });
    for (const template of oldTemplates) {
      const canonicalTemplate = canonicalByKey.get(template.designKey);
      if (canonicalTemplate?.id === template.id && template.category === canonicalTemplate.category) continue;
      const replacementKey = template.category === 'birthday' ? BIRTHDAY_REPLACEMENTS[template.designKey] :
        template.category === 'retirement-farewell' ? RETIREMENT_REPLACEMENTS[template.designKey] : null;
      const fallback = replacementKey ? canonicalByKey.get(replacementKey) : fallbackByCategory.get(template.category);
      if (!fallback) throw new Error(`No replacement design is available for ${template.category}.`);
      await Event.update({ templateId: fallback.id }, { where: { templateId: template.id }, transaction });
      await template.destroy({ transaction });
      updated += 1;
    }
  });

  if (!silent) console.log(`Seeded ${created} and refreshed ${updated} card design(s).`);
  return { created, updated };
}

module.exports = { seedTemplates };

if (require.main === module) {
  (async () => {
    const { sequelize } = require('../models');
    await sequelize.sync();
    await seedTemplates();
    await sequelize.close();
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
