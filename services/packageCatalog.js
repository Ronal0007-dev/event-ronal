'use strict';

const packages = [
  { code: 'standard', name: 'Standard', amount: 50000, credits: 50, features: ['50 SMS credits', '50 WhatsApp credits'] },
  { code: 'tier-1', name: 'Tier 1', amount: 120000, credits: 100, features: ['100 SMS credits', '100 WhatsApp credits', 'QR scan gateway', 'Thank-you SMS'] },
  { code: 'tier-2', name: 'Tier 2', amount: 300000, credits: 200, popular: true, features: ['200 SMS credits', '200 WhatsApp credits', 'QR scan gateway', 'Thank-you SMS', '24/7 support'] },
  { code: 'tier-3', name: 'Tier 3', amount: 400000, credits: 300, features: ['300 SMS credits', '300 WhatsApp credits', 'QR scan gateway', 'Thank-you SMS', '24/7 support'] },
];

const packageByCode = new Map(packages.map((item) => [item.code, item]));

module.exports = { packages, packageByCode };
