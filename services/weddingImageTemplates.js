'use strict';

const WEDDING_IMAGE_TEMPLATES = [
  {
    key: 'wedding-04-rustic-rings',
    category: 'wedding',
    name: 'Rustic Ring Keepsake',
    imageFile: 'wedding-04-rustic-rings.jpg',
    weddingImageLayout: 'rustic',
  },
  {
    key: 'wedding-05-white-floral-column',
    category: 'wedding',
    name: 'White Floral Column',
    imageFile: 'wedding-05-white-floral-column.jpg',
    weddingImageLayout: 'column',
  },
  {
    key: 'wedding-06-blush-arch',
    category: 'wedding',
    name: 'Blush Floral Arch',
    imageFile: 'wedding-06-blush-arch.jpg',
    weddingImageLayout: 'arch',
  },
];

const WEDDING_IMAGE_BY_KEY = Object.fromEntries(WEDDING_IMAGE_TEMPLATES.map((template) => [template.key, template]));

module.exports = { WEDDING_IMAGE_TEMPLATES, WEDDING_IMAGE_BY_KEY };
