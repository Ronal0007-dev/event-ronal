'use strict';

function estimateTextWidth(text, fontSize) {
  const widthUnits = Array.from(text).reduce((total, character) => {
    if (/\s/.test(character)) return total + 0.3;
    if (/[ilI.,'`:;!|]/.test(character)) return total + 0.3;
    if (/[mwMW@%&]/.test(character)) return total + 0.85;
    if (/[A-Z0-9]/.test(character)) return total + 0.64;
    return total + 0.55;
  }, 0);
  return widthUnits * fontSize * 1.08;
}

function wrapTextToWidth(text, fontSize, maxWidth, measure = estimateTextWidth) {
  const lines = [];
  let current = '';
  for (const word of String(text || '').trim().split(/\s+/).filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = '';
    let segment = '';
    for (const character of Array.from(word)) {
      if (segment && measure(segment + character, fontSize) > maxWidth) {
        lines.push(segment);
        segment = '';
      }
      segment += character;
    }
    current = segment;
  }
  if (current) lines.push(current);
  return lines;
}

module.exports = { estimateTextWidth, wrapTextToWidth };
