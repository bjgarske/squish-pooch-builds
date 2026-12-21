// Saved stars, kept by each level's "id" (a whole number from levels.json)
// so they stay with the right level when levels are moved or renamed.
//
// Saves made before levels had ids were kept by place in the list (0 for the
// first level). Back then every level's id was its place + 1, so those saves
// move over by adding 1.

const okStars = (n) => Number.isInteger(n) && n >= 1 && n <= 3;

// saved: what was in storage (already parsed). Returns { stars, moved }, where
// stars maps level id -> 1..3 and moved says an old save was converted.
export function readStars(saved) {
  const stars = {};
  if (!saved || typeof saved !== 'object') return { stars, moved: false };
  if (saved.byId && typeof saved.byId === 'object') {
    for (const [id, n] of Object.entries(saved.byId)) {
      if (/^\d+$/.test(id) && okStars(n)) stars[Number(id)] = n;
    }
    return { stars, moved: false };
  }
  let moved = false;
  for (const [key, n] of Object.entries(saved)) {
    if (/^\d+$/.test(key) && Number(key) < 30 && okStars(n)) {
      stars[Number(key) + 1] = n;
      moved = true;
    }
  }
  return { stars, moved };
}

// What to put in storage.
export function starsToSave(stars) {
  return { byId: { ...stars } };
}
