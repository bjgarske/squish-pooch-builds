// Level feedback: after a win the kid taps thumbs up or thumbs down; after a
// loss the kid can tap Again or thumbs down. Each thumb tap sends one
// row to Benton's Google Sheet (see tools/feedback-sheet.gs and README).
// Online only: if there is no internet or the send fails, the row is dropped
// and the game carries on. Nothing personal is sent, only the numbers below.

// Counts tries on a level: opening it is try 1, every restart or "Again" adds
// one, and moving to a different level starts over at 1.
export function createAttemptCounter() {
  let level = null;
  let attempts = 0;
  return {
    start(levelIndex) {
      if (levelIndex === level) attempts += 1;
      else { level = levelIndex; attempts = 1; }
      return attempts;
    },
    reset() { level = null; attempts = 0; },
    get attempts() { return attempts; },
    get level() { return level; },
  };
}

// The one row sent per tap. Field names match tools/feedback-sheet.gs.
export function buildFeedbackRow({ version, levelIndex, thumb, attempts, pups, stars, now = new Date() }) {
  return {
    date: now.toISOString(),
    version: String(version ?? ''),
    level: levelIndex + 1,
    thumb: thumb === 'up' ? 'up' : 'down',
    attempts,
    pups,
    stars,
  };
}

// What the result screen shows. A win offers Again, 👍 and 👎 (plus the small
// Levels button). A loss offers only two big buttons: Again and 👎.
export function resultButtons(won) {
  return won
    ? { again: true, up: true, down: true, levels: true }
    : { again: true, up: false, down: true, levels: false };
}

// The row for a thumb tap on the result screen. A lost level is always a
// thumbs down with 0 stars; attempts and pups are counted the same as a win.
export function resultFeedbackRow({ won, version, levelIndex, thumb, attempts, pups, stars, now }) {
  return buildFeedbackRow({
    version, levelIndex, attempts, pups, now,
    thumb: won ? thumb : 'down',
    stars: won ? stars : 0,
  });
}

// Where a thumb tap goes: after a win, the next level (or the level list after
// the last one); after a loss, back to the level list.
export function afterThumb({ won, levelIndex, levelCount }) {
  if (won && levelIndex + 1 < levelCount) return { go: 'level', levelIndex: levelIndex + 1 };
  return { go: 'levels' };
}

// Fire and forget. Returns true if a send was started, false if skipped.
// Plain-text body so the browser sends it straight to Apps Script without a
// CORS check first; "no-cors" means we never read the answer, which is fine.
export function sendFeedback(url, row, { fetchImpl = globalThis.fetch, online = globalThis.navigator?.onLine } = {}) {
  if (typeof url !== 'string' || !/^https:\/\//.test(url)) return false;
  if (online === false || typeof fetchImpl !== 'function') return false;
  try {
    const p = fetchImpl(url, {
      method: 'POST',
      mode: 'no-cors',
      keepalive: true,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(row),
    });
    if (p && typeof p.catch === 'function') p.catch(() => {});
    return true;
  } catch {
    return false;
  }
}
