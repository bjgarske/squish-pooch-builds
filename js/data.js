// Loads the JSON files in web/data and checks them for mistakes, so a typo in
// a level shows a friendly message instead of a blank screen.

export const DATA_FILES = ['game', 'materials', 'shibas', 'targets', 'sounds', 'sets', 'worlds', 'levels'];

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

  if (data.game?.lockLevels !== undefined && typeof data.game.lockLevels !== 'boolean') {
    say('game.json', 'lockLevels should be true (beat a level to open the next) or false (all levels open)');
  }

  const setNums = new Set();
  if (!Array.isArray(data.sets?.sets)) say('sets.json', 'needs a "sets" list');
  for (const [i, st] of (data.sets?.sets ?? []).entries()) {
    if (!Number.isInteger(st.set) || st.set < 1) say(`sets.json set ${i + 1}`, '"set" should be its number: 1, 2, 3 ...');
    else if (setNums.has(st.set)) say(`sets.json set ${i + 1}`, `set ${st.set} is listed twice`);
    else setNums.add(st.set);
    if (st.name !== undefined && typeof st.name !== 'string') say(`sets.json set ${i + 1}`, 'name should be text in quotes ("" for none)');
  }

  // The world map (worlds.json): one world per set.
  const color = (v) => typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v);
  if (data.worlds !== undefined) {
    if (!Array.isArray(data.worlds?.worlds)) say('worlds.json', 'needs a "worlds" list');
    for (const k of ['sea', 'seaLight']) {
      if (data.worlds?.[k] !== undefined && !color(data.worlds[k])) say('worlds.json', `${k} should be a color like "#4fc3f7"`);
    }
    if (data.worlds?.cartSpeed !== undefined && (!num(data.worlds.cartSpeed) || data.worlds.cartSpeed <= 0 || data.worlds.cartSpeed > 50)) {
      say('worlds.json', 'cartSpeed should be a number from 1 (slow) to 20 (zoom)');
    }
    const seenWorlds = new Set();
    for (const [i, w] of (data.worlds?.worlds ?? []).entries()) {
      const where = `worlds.json world ${i + 1}${w.name ? ` "${w.name}"` : ''}`;
      if (!Number.isInteger(w.set) || w.set < 1) say(where, '"set" should be the number of its set of levels: 1, 2, 3 ...');
      else if (seenWorlds.has(w.set)) say(where, `set ${w.set} has two worlds (one world per set)`);
      else seenWorlds.add(w.set);
      if (typeof w.name !== 'string' || !w.name) say(where, 'needs a name in quotes, like "Grasslands"');
      for (const k of ['land', 'edge', 'road']) if (w[k] !== undefined && !color(w[k])) say(where, `${k} should be a color like "#8ee07a"`);
      if (w.deco !== undefined && !['trees', 'hills', 'ice', 'none'].includes(w.deco)) say(where, 'deco should be trees, hills, ice or none');
      if (w.starsToOpen !== undefined && (!Number.isInteger(w.starsToOpen) || w.starsToOpen < 0)) {
        say(where, 'starsToOpen should be a whole number of stars, like 50 (leave it out to open the world when the world before it is beaten)');
      }
      if (w.groundBounce !== undefined && (!num(w.groundBounce) || w.groundBounce < 0 || w.groundBounce > 0.95)) {
        say(where, 'groundBounce should be a number from 0 (no bounce) to 0.9 (very bouncy)');
      }
      if (w.pupBounce !== undefined && (!num(w.pupBounce) || w.pupBounce < 0 || w.pupBounce > 3)) {
        say(where, 'pupBounce should be a number from 0 (off) to 3: how many times its landing speed a pup bounces back with (1.2 = a bit faster than it came in)');
      }
      if (w.pupForward !== undefined && (!num(w.pupForward) || w.pupForward < 0 || w.pupForward > 20)) {
        say(where, 'pupForward should be a number from 0 to 20: how fast a bouncing pup keeps heading toward the Squeakies (4 is a gentle push)');
      }
      if (w.pupPopHeight !== undefined && (!num(w.pupPopHeight) || w.pupPopHeight < 0 || w.pupPopHeight > 800)) {
        say(where, 'pupPopHeight should be a number of pixels from 0 to 800 (the screen is 900 tall, so 225 is a quarter)');
      }
      if (w.groundFriction !== undefined && (!num(w.groundFriction) || w.groundFriction < 0 || w.groundFriction > 1)) {
        say(where, 'groundFriction should be a number from 0 (slippery as ice, 0.01) to 1 (grippy grass is 0.9)');
      }
      if (w.snow !== undefined && typeof w.snow !== 'boolean') say(where, 'snow should be true (snowflakes fall in its levels) or false');
      if (w.jello !== undefined) {
        const j = w.jello;
        if (typeof j !== 'object' || j === null) say(where, 'jello should be like { "width": 240, "height": 70, "gap": 20 }');
        else {
          if (j.width !== undefined && (!num(j.width) || j.width < 110 || j.width > 600)) say(where, 'jello width should be a number of pixels from 110 to 600');
          if (j.height !== undefined && (!num(j.height) || j.height < 10 || j.height > 200)) say(where, 'jello height should be a number of pixels from 10 to 200');
          if (j.gap !== undefined && (!num(j.gap) || j.gap < 0 || j.gap > 200)) say(where, 'jello gap should be a number of pixels from 0 to 200');
          for (const k of ['color', 'edge']) if (j[k] !== undefined && !color(j[k])) say(where, `jello ${k} should be a color like "#a6e22e"`);
        }
      }
      for (const [k, v] of Object.entries(w.ground ?? {})) {
        if (k === 'hillScale') { if (!num(v) || v <= 0 || v > 4) say(where, 'ground hillScale should be a number from 0.2 to 4'); }
        else if (['skyTop', 'skyBottom', 'hills', 'ground', 'dirt', 'snowCap'].includes(k)) { if (!color(v)) say(where, `ground ${k} should be a color like "#7cc95a"`); }
        else say(where, `ground has "${k}", which the game doesn't use (it knows skyTop, skyBottom, hills, ground, dirt, snowCap, hillScale)`);
      }
    }
  }

  for (const [id, m] of Object.entries(data.materials ?? {})) {
    for (const k of ['density', 'friction', 'restitution', 'strength']) {
      if (!num(m[k])) say(`materials.json "${id}"`, `${k} should be a number`);
    }
    if (typeof m.color !== 'string') say(`materials.json "${id}"`, 'color is missing');
    for (const k of ['burst', 'burstPower', 'bounce', 'lift']) {
      if (m[k] !== undefined && (!num(m[k]) || m[k] < 0)) say(`materials.json "${id}"`, `${k} should be a number, 0 or more`);
    }
    if (m.frictionAir !== undefined && (!num(m.frictionAir) || m.frictionAir < 0 || m.frictionAir > 0.1)) say(`materials.json "${id}"`, 'frictionAir should be a number from 0 (keeps sliding) to 0.1 (stops quickly); most blocks leave it out');
    if (m.burst > 0 && !(m.strength > 0)) say(`materials.json "${id}"`, 'bursts (burst) but never breaks: give it a strength above 0');
  }
  for (const [id, s] of Object.entries(data.shibas ?? {})) {
    if (!num(s.radius) || s.radius < 10 || s.radius > 80) say(`shibas.json "${id}"`, 'radius should be between 10 and 80');
    if (!num(s.density)) say(`shibas.json "${id}"`, 'density should be a number');
    if (typeof s.fur !== 'string') say(`shibas.json "${id}"`, 'fur color is missing');
    if (!['none', 'split', 'grow', 'dash', undefined].includes(s.ability)) say(`shibas.json "${id}"`, 'ability should be none, split, grow or dash');
    for (const [mat, k] of Object.entries(s.hits ?? {})) {
      if (!(data.materials ?? {})[mat]) say(`shibas.json "${id}"`, `hits names "${mat}", which isn't in materials.json`);
      else if (!num(k) || k < 0 || k > 5) say(`shibas.json "${id}"`, `hits "${mat}" should be a number from 0 to 5 (2 = twice as hard, 0.5 = half)`);
    }
    if (s.dashBoost !== undefined && (!num(s.dashBoost) || s.dashBoost < 1 || s.dashBoost > 4)) say(`shibas.json "${id}"`, 'dashBoost should be a number from 1 to 4: how many times faster the dash makes it');
    if (s.dashSpeed !== undefined && (!num(s.dashSpeed) || s.dashSpeed < 0 || s.dashSpeed > 40)) say(`shibas.json "${id}"`, 'dashSpeed should be a number from 0 to 40: the slowest a dash goes (a full pull launches at 21)');
    if (s.opensWith !== undefined && (!Number.isInteger(s.opensWith) || s.opensWith < 2)) say(`shibas.json "${id}"`, 'opensWith should be the number of the world the pup joins in, like 2');
    if (s.opensWith !== undefined && !(data.shibas ?? {})[s.standIn]) say(`shibas.json "${id}"`, 'opensWith needs a standIn: the pup that plays in its place until then, like "kuro"');
    if (s.standIn !== undefined && (s.standIn === id || !(data.shibas ?? {})[s.standIn])) say(`shibas.json "${id}"`, `standIn "${s.standIn}" should be another pup in shibas.json`);
    if (s.grownLike !== undefined && !(data.shibas ?? {})[s.grownLike]) say(`shibas.json "${id}"`, `grownLike "${s.grownLike}" should be a pup in shibas.json`);
    if (s.grownBounce !== undefined && (!num(s.grownBounce) || s.grownBounce < 0 || s.grownBounce > 3)) say(`shibas.json "${id}"`, 'grownBounce should be a number from 0 (no bounce) to 3: how many times its landing speed it bounces back with (1.2 = faster than it came in)');
    if (s.grownPopHeight !== undefined && (!num(s.grownPopHeight) || s.grownPopHeight < 0 || s.grownPopHeight > 800)) say(`shibas.json "${id}"`, 'grownPopHeight should be a number of pixels from 0 to 800 (225 is a quarter of the screen)');
    if (s.growSize !== undefined && (!num(s.growSize) || s.growSize < 1 || s.growSize > 3)) say(`shibas.json "${id}"`, 'growSize should be a number from 1 to 3');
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
  let lastSet = 0;
  data.levels.forEach((lv, i) => {
    const where = `levels.json level ${i + 1}${lv.name ? ` "${lv.name}"` : ''}`;
    // The id is the level's code for good ("1a": set 1, letter a): saved stars
    // and the feedback sheet use it, so the level can be moved or renamed and
    // stay itself.
    if (typeof lv.id !== 'string' || !/^[1-9]\d{0,2}[a-z]$/.test(lv.id)) {
      say(where, 'needs an "id": its code in quotes, the set number and a letter like "2d", that no other level has ever used');
    } else {
      if (seenIds.has(lv.id)) say(where, `has the same id "${lv.id}" as another level (each level needs its own)`);
      seenIds.add(lv.id);
      const set = parseInt(lv.id, 10);
      if (!setNums.has(set)) say(where, `is in set ${set} (its id "${lv.id}"), which is not in sets.json`);
      if (set < lastSet) say(where, `is in set ${set} but comes after a set ${lastSet} level: keep each set's levels together, sets in order`);
      lastSet = Math.max(lastSet, set);
    }
    if (!Array.isArray(lv.shibas) || lv.shibas.length === 0) say(where, 'needs at least one shiba');
    for (const s of lv.shibas ?? []) if (!data.shibas[s]) say(where, `unknown shiba "${s}" (add it to shibas.json)`);
    if (!Array.isArray(lv.targets) || lv.targets.length === 0) say(where, 'needs at least one target');
    (lv.targets ?? []).forEach((t, j) => {
      if (!data.targets[t.type]) say(where, `target ${j + 1} has unknown type "${t.type}"`);
      if (!num(t.x) || t.x < 500 || t.x > 1580) say(where, `target ${j + 1} x should be between 500 and 1580`);
      if (t.up !== undefined && (!num(t.up) || t.up < 0)) say(where, `target ${j + 1} up should be 0 or more`);
      if (t.onJello !== undefined && typeof t.onJello !== 'boolean') say(where, `target ${j + 1} onJello should be true (sit on top of the nearest jello mound) or left out`);
    });
    if (lv.walls !== undefined && !Array.isArray(lv.walls)) say(where, 'walls should be a list like [{ "x": 470, "w": 24, "up": 230, "h": 260 }]');
    (Array.isArray(lv.walls) ? lv.walls : []).forEach((wl, j) => {
      if (!num(wl.x) || wl.x < 300 || wl.x > 1700) say(where, `wall ${j + 1} x should be between 300 and 1700`);
      if (!num(wl.w) || !num(wl.h) || wl.w < 5 || wl.h < 5) say(where, `wall ${j + 1} needs w and h (width and height)`);
      if (wl.up !== undefined && (!num(wl.up) || wl.up < -200)) say(where, `wall ${j + 1} up should be a number (how high its bottom is above the grass; below 0 goes into the ground)`);
    });
    (lv.blocks ?? []).forEach((b, j) => {
      if (!data.materials[b.material]) say(where, `block ${j + 1} has unknown material "${b.material}"`);
      if (!num(b.x) || b.x < 450 || b.x > 1600) say(where, `block ${j + 1} x should be between 450 and 1600`);
      if (b.up !== undefined && (!num(b.up) || b.up < 0)) say(where, `block ${j + 1} up should be 0 or more`);
      if (b.holds !== undefined) {
        const m = /^(target|block) (\d+)$/.exec(typeof b.holds === 'string' ? b.holds : '');
        const list = m && (m[1] === 'target' ? lv.targets : lv.blocks);
        if (!(data.materials[b.material]?.lift > 0)) say(where, `block ${j + 1} has "holds" but only balloons (a material with lift) can hold things`);
        else if (!m) say(where, `block ${j + 1} "holds" should be like "target 1" or "block 3"`);
        else if (!list?.[Number(m[2]) - 1] || (m[1] === 'block' && Number(m[2]) === j + 1)) say(where, `block ${j + 1} holds ${b.holds}, which isn't in this level`);
      }
      if (b.shape === 'round') {
        if (!num(b.r) || b.r < 5) say(where, `block ${j + 1} is round and needs r (its radius)`);
      } else if (!num(b.w) || !num(b.h) || b.w < 5 || b.h < 5) {
        say(where, `block ${j + 1} needs w and h (width and height)`);
      }
    });
  });
  return problems;
}
