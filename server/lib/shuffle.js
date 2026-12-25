'use strict';

/** Fisher-Yates shuffle (returns a new array). */
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Shuffle multiple-choice options and relabel them A, B, C...
 * Each option keeps its own `correct` flag and `feedback`, so nothing else needs updating.
 */
function shuffleAndRelabel(options) {
  return shuffle(options).map((o, i) => ({ ...o, id: String.fromCharCode(65 + i) }));
}

module.exports = { shuffle, shuffleAndRelabel };
