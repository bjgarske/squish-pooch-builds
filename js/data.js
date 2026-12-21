// Loads the JSON files in web/data and checks them for mistakes, so a typo in
// a level shows a friendly message instead of a blank screen.

export const DATA_FILES = ['game', 'materials', 'shibas', 'targets', 'sounds', 'levels'];

export async function loadData(readJson) {
  const data = {};
  for (const name of DATA_FILES) {
    try {
      data[name] = await readJson(name);
    } catch (err) {
      throw new Error(`Could not read data/${name}.json: ${err.message}`);
    }
  }
  return data;
}

const num = (v) => typeof v === 'number' && Number.isFinite(v);

// Returns a list of problems in plain words. Empty list means all good.
export function checkData(data) {
  const problems = [];
  const say = (where, msg) => problems.push(`${where}: ${msg}`);

  const fb = data.game?.feedbackUrl;
  if (fb !== undefined && (typeof fb !== 'string' || (fb !== '' && !/^https:\/\/\S+$/.test(fb)))) {
    say('game.json', 'feedbackUrl should be "" (off) or the https:// web app link from Google Apps Script');
  }

  for (const [id, m] of Object.entries(data.materials ?? {})) {
    for (const k of ['density', 'friction', 'restitution', 'strength']) {
      if (!num(m[k])) say(`materials.json "${id}"`, `${k} should be a number`);
    }
    if (typeof m.color !== 'string') say(`materials.json "${id}"`, 'color is missing');
  }
  for (const [id, s] of Object.entries(data.shibas ?? {})) {
    if (!num(s.radius) || s.radius < 10 || s.radius > 80) say(`shibas.json "${id}"`, 'radius should be between 10 and 80');
    if (!num(s.density)) say(`shibas.json "${id}"`, 'density should be a number');
    if (typeof s.fur !== 'string') say(`shibas.json "${id}"`, 'fur color is missing');
    if (!['none', 'split', 'grow', undefined].includes(s.ability)) say(`shibas.json "${id}"`, 'ability should be none, split or grow');
  }
  for (const [id, t] of Object.entries(data.targets ?? {})) {
    if (!num(t.radius) || t.radius < 10 || t.radius > 80) say(`targets.json "${id}"`, 'radius should be between 10 and 80');
    if (!num(t.toughness)) say(`targets.json "${id}"`, 'toughness should be a number');
    if (!num(t.points)) say(`targets.json "${id}"`, 'points should be a number');
  }

  if (!Array.isArray(data.levels) || data.levels.length === 0) {
    say('levels.json', 'needs at least one level');
    return problems;
  }
  const seenIds = new Set();
  data.levels.forEach((lv, i) => {
    const where = `levels.json level ${i + 1}${lv.name ? ` "${lv.name}"` : ''}`;
    // The id is the level's number for good: saved stars and the feedback
    // sheet use it, so the level can be moved or renamed and stay itself.
    if (!Number.isInteger(lv.id) || lv.id < 1 || lv.id > 9999) {
      say(where, 'needs an "id": a whole number from 1 to 9999 that no other level has ever used');
    } else if (seenIds.has(lv.id)) {
      say(where, `has the same id ${lv.id} as another level (each level needs its own)`);
    } else seenIds.add(lv.id);
    if (!Array.isArray(lv.shibas) || lv.shibas.length === 0) say(where, 'needs at least one shiba');
    for (const s of lv.shibas ?? []) if (!data.shibas[s]) say(where, `unknown shiba "${s}" (add it to shibas.json)`);
    if (!Array.isArray(lv.targets) || lv.targets.length === 0) say(where, 'needs at least one target');
    (lv.targets ?? []).forEach((t, j) => {
      if (!data.targets[t.type]) say(where, `target ${j + 1} has unknown type "${t.type}"`);
      if (!num(t.x) || t.x < 500 || t.x > 1580) say(where, `target ${j + 1} x should be between 500 and 1580`);
      if (t.up !== undefined && (!num(t.up) || t.up < 0)) say(where, `target ${j + 1} up should be 0 or more`);
    });
    (lv.blocks ?? []).forEach((b, j) => {
      if (!data.materials[b.material]) say(where, `block ${j + 1} has unknown material "${b.material}"`);
      if (!num(b.x) || b.x < 450 || b.x > 1600) say(where, `block ${j + 1} x should be between 450 and 1600`);
      if (b.up !== undefined && (!num(b.up) || b.up < 0)) say(where, `block ${j + 1} up should be 0 or more`);
      if (b.shape === 'round') {
        if (!num(b.r) || b.r < 5) say(where, `block ${j + 1} is round and needs r (its radius)`);
      } else if (!num(b.w) || !num(b.h) || b.w < 5 || b.h < 5) {
        say(where, `block ${j + 1} needs w and h (width and height)`);
      }
    });
  });
  return problems;
}
