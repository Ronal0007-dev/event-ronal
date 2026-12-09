'use strict';
const fs = require('fs');
const path = require('path');
const opentype = require('opentype.js');

const fontPath = path.join(__dirname, '..', 'public', 'fonts', 'allura-regular.ttf');
const fontBytes = fs.readFileSync(fontPath);
const scriptFont = opentype.parse(fontBytes.buffer.slice(fontBytes.byteOffset, fontBytes.byteOffset + fontBytes.byteLength));

function measureScriptText(text, size) {
  return Array.from(String(text)).reduce(
    (width, character) => width + scriptFont.getAdvanceWidth(character, size),
    0
  );
}

function scriptTextPath(text, { x, y, size, anchor = 'middle', fill, letterSpacing = 0 }) {
  const characters = Array.from(String(text));
  const advances = characters.map((character) => scriptFont.getAdvanceWidth(character, size));
  const width = advances.reduce((total, advance) => total + advance, 0) + Math.max(0, characters.length - 1) * letterSpacing;
  const left = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
  let cursor = left;
  return characters.map((character, index) => {
    const pathData = scriptFont.getPath(character, Math.round(cursor), Math.round(y), size).toPathData(2);
    cursor += advances[index] + letterSpacing;
    return pathData ? `<path d="${pathData}" fill="${fill}"/>` : '';
  }).join('');
}

module.exports = { measureScriptText, scriptTextPath };
