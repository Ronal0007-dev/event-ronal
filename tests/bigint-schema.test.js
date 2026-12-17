'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const models = require('../models');

test('all modeled integer columns use BIGINT', () => {
  for (const [modelName, model] of Object.entries(models)) {
    if (!model.rawAttributes) continue;
    for (const [attributeName, attribute] of Object.entries(model.rawAttributes)) {
      if (['INTEGER', 'BIGINT'].includes(attribute.type.key)) {
        assert.equal(attribute.type.key, 'BIGINT', `${modelName}.${attributeName} must use BIGINT`);
      }
    }
  }
});

test('primary keys and foreign-key attributes use unsigned BIGINT', () => {
  for (const [modelName, model] of Object.entries(models)) {
    if (!model.rawAttributes) continue;
    for (const [attributeName, attribute] of Object.entries(model.rawAttributes)) {
      if (attribute.primaryKey || attribute.references) {
        assert.equal(attribute.type.key, 'BIGINT', `${modelName}.${attributeName} must use BIGINT`);
        assert.equal(attribute.type.options.unsigned, true, `${modelName}.${attributeName} must be unsigned`);
      }
    }
  }
});
