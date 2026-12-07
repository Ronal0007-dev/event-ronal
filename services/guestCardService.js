'use strict';
const { User } = require('../models');
const { generateCard, deleteCardFile } = require('./cardGeneratorService');
const objectStorage = require('./objectStorageService');

function isCurrentCard(cardUrl) {
  const isStoredInObjectStorage = Boolean(objectStorage.parseReference(cardUrl));
  return Boolean(cardUrl && /-v22-[0-9a-f-]{36}\.jpg$/i.test(cardUrl)) &&
    isStoredInObjectStorage === objectStorage.isEnabled();
}

async function ensureGuestCard(guest, event) {
  if (isCurrentCard(guest.generatedCardUrl)) return guest.generatedCardUrl;
  const owner = await User.findByPk(event.userId, { attributes: ['invitationContactName', 'invitationContactPhone'] });
  if (!owner) throw new Error(`Account ${event.userId} was not found while generating an invitation card.`);
  const oldCardUrl = guest.generatedCardUrl;
  const url = await generateCard({
    guest,
    event,
    template: event.template,
    contact: {
      invitationContactName: owner.invitationContactName,
      invitationContactPhone: owner.invitationContactPhone,
    },
  });
  await guest.update({ generatedCardUrl: url });
  if (oldCardUrl && oldCardUrl !== url) await deleteCardFile(oldCardUrl);
  return url;
}

module.exports = { ensureGuestCard, isCurrentCard };
