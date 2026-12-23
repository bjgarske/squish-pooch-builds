// Saved stars and which levels are open to play.
//
// Stars are kept by each level's code ("1a", "2c": its set and a letter, from
// levels.json), so they stay with the right level when levels are moved or
// renamed.
//
// Older saves are moved over: saves from Dec 20-21 2026 were kept by a whole
// number id (OLD_IDS below says which code each became), and saves before
// that by place in the list (0 for the first level), when a level's id was its
// place + 1.

// Frozen: the same list is in tests/level-ids.json ("oldIds") and
// tools/feedback-sheet.gs. Never change it.
export const OLD_IDS = Object.freeze({
  1: '1a', 2: '1b', 3: '1c', 4: '1d', 5: '1e', 6: '1f', 7: '1g', 8: '1m', 9: '1n', 10: '1o',
  11: '1p', 12: '1q', 13: '1s', 14: '1h', 15: '1t', 16: '1u', 17: '1v', 18: '2b', 21: '1r', 22: '1w',
  23: '1x', 24: '1y', 25: '1z', 26: '2a', 27: '1i', 28: '1l', 29: '1k', 30: '1j', 31: '2c',
});

// A level code: set number (1-999) and one letter a-z.
export const CODE_RE = /^[1-9]\d{0,2}[a-z]$/;
export const codeSet = (code) => parseInt(code, 10);

const okStars = (n) => Number.isInteger(n) && n >= 1 && n <= 3;

function keep(stars, code, n) {
  if (code && okStars(n) && (stars[code] ?? 0) < n) stars[code] = n;
}

// A level skipped after three losses (Benton, Dec 22) is saved with 0 stars:
// it counts as passed, so the next level opens, but it shows no stars.
export const SKIPPED = 0;
export const passed = (stars, code) => Number.isInteger(stars?.[code]) && stars[code] >= 0;

// saved: what was in storage (already parsed). Returns { stars, moved }, where
// stars maps level code -> 1..3 and moved says an older save was converted.
export function readStars(saved) {
  const stars = {};
  if (!saved || typeof saved !== 'object') return { stars, moved: false };
  if (saved.byCode && typeof saved.byCode === 'object') {
    for (const [code, n] of Object.entries(saved.byCode)) {
      if (!CODE_RE.test(code)) continue;
      if (n === SKIPPED && !(code in stars)) stars[code] = SKIPPED;
      else keep(stars, code, n);
    }
    return { stars, moved: false };
  }
  if (saved.byId && typeof saved.byId === 'object') {
    for (const [id, n] of Object.entries(saved.byId)) if (/^\d+$/.test(id)) keep(stars, OLD_IDS[id], n);
    return { stars, moved: true };
  }
  let moved = false;
  for (const [key, n] of Object.entries(saved)) {
    if (/^\d+$/.test(key) && Number(key) < 30 && okStars(n)) {
      keep(stars, OLD_IDS[Number(key) + 1], n);
      moved = true;
    }
  }
  return { stars, moved };
}

// What to put in storage.
export function starsToSave(stars) {
  return { byCode: { ...stars } };
}

// Which levels can be played, one true/false per level in list order. With
// locking on, a level opens once the level before it is beaten. A level that
// already has stars stays open even if a new level lands before it.
export function openLevels(levels, stars, lock = true) {
  return levels.map((lv, i) => !lock || i === 0 || (stars[lv.id] ?? 0) > 0 || (stars[levels[i - 1].id] ?? 0) > 0);
}
