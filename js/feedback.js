// Level feedback: every try that ends in a win or a loss sends one row to
// Benton's Google Sheet (see tools/feedback-sheet.gs and README), with the
// thumb left blank. After a win the kid can tap thumbs up or down; after a loss
// Again or thumbs down. A thumb tap sends the same row again with the thumb
// filled in, and the Sheet puts the thumb on that try's row (it matches the
// try by date, level and player tag), so each try is one row.
// Online only: if there is no internet or the send fails, the row is dropped
// and the game carries on. Nothing personal is sent, only the numbers below
// and the random player tag from player.js.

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

// Longest time a row can carry (one day), so a game left open stays sane.
export const MAX_SECONDS = 86400;

// Seconds of play in this try: from the level starting (opened, restarted or
// Again) to the win or loss, counted in game steps (60 a second), so time
// with the app in the background or paused by the phone isn't counted.
export function playSeconds(steps, stepMs = 1000 / 60) {
  const s = Math.round(((Number.isFinite(steps) ? steps : 0) * stepMs) / 1000);
  return Math.max(0, Math.min(MAX_SECONDS, s));
}

// The one row sent per tap. Field names match tools/feedback-sheet.gs.
// thumb: 'up', 'down', or '' (none yet: the row for a try that just ended).
export function buildFeedbackRow({ version, levelId, thumb, attempts, pups, stars, seconds = 0, player, now = new Date() }) {
  const row = {
    date: now.toISOString(),
    version: String(version ?? ''),
    level: levelId, // the level's code from levels.json ("1a"), not its place in the list
    thumb: thumb === 'up' ? 'up' : (thumb === '' || thumb == null ? '' : 'down'),
    attempts,
    pups,
    stars,
    seconds: Math.max(0, Math.min(MAX_SECONDS, Math.round(Number(seconds) || 0))),
  };
  if (typeof player === 'string' && /^[a-z0-9]{6}$/.test(player)) row.player = player;
  return row;
}

// What the result screen shows. A win offers Again, 👍 and 👎 (plus the small
// Levels button). A loss offers only two big buttons: Again and 👎, and after
// the third loss in a row on that level, Skip too (Benton, Dec 22).
export const SKIP_AFTER_LOSSES = 3;
export function resultButtons(won, losses = 0) {
  return won
    ? { again: true, up: true, down: true, levels: true, skip: false }
    : { again: true, up: false, down: true, levels: false, skip: losses >= SKIP_AFTER_LOSSES };
}

// The row for a try that ended (thumb '') or a thumb tap on the result screen.
// A lost level has 0 stars, and its only thumb is down; attempts and pups are
// counted the same as a win.
export function resultFeedbackRow({ won, version, levelId, thumb, attempts, pups, stars, seconds, player, now }) {
  const none = thumb === '' || thumb == null;
  return buildFeedbackRow({
    version, levelId, attempts, pups, seconds, player, now,
    thumb: none ? '' : (won ? thumb : 'down'),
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
