// The anonymous player tag sent with each feedback row, so the Sheet can tell
// one player's tries from another's. It is six random letters and digits made
// by the game on first play and kept on this device only. It is not a device
// id and says nothing about who is playing. Clearing the app's data (or a
// browser's site data) makes a new one.

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'; // no look-alikes (i, l, o, 0, 1)
export const TAG_RE = /^[a-z0-9]{6}$/;
const KEY = 'squish-pooch-player';

export function makeTag(randomInt = defaultRandom) {
  let tag = '';
  for (let i = 0; i < 6; i++) tag += LETTERS[randomInt(LETTERS.length)];
  return tag;
}

function defaultRandom(n) {
  const c = globalThis.crypto;
  if (c?.getRandomValues) return c.getRandomValues(new Uint32Array(1))[0] % n;
  return Math.floor(Math.random() * n);
}

// The saved tag, or a new one (saved if storage allows; some sandboxed pages
// block storage, and then the tag lasts only until the page is closed).
export function playerTag(storage = globalThis.localStorage, randomInt) {
  try {
    const saved = storage?.getItem(KEY);
    if (typeof saved === 'string' && TAG_RE.test(saved)) return saved;
  } catch { /* storage blocked */ }
  const tag = makeTag(randomInt);
  try { storage?.setItem(KEY, tag); } catch { /* not saved here */ }
  return tag;
}
