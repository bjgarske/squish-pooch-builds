// Level feedback: after a win the kid taps thumbs up or thumbs down, and one
// row goes to Benton's Google Sheet (see tools/feedback-sheet.gs and README).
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
