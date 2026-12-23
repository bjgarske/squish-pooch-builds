// Squish Pooch game core: physics, rules and scoring. No DOM in here, so the
// same code runs in the browser and in the Node tests.
//
// createGame(Matter, data, levelIndex) -> game object. Call game.step() 60
// times a second. Drawing and sound live in render.js / sound.js and read
// game.bodies, game.effects, game.tieLines() and game.drainEvents().
//
// Set 2 brings three special blocks, each switched on by a number in its
// material (materials.json):
//   burst  (popper crates)  when the crate breaks it bursts, pushing and
//                           bumping everything within that many pixels
//   bounce (bounce pads)    anything that lands on it hard is sent back off
//                           at this speed
//   lift   (balloons)       the balloon floats where it was placed, holding up
//                           whatever its "holds" string is tied to; pop it and
//                           that falls
//
// A world can also have a bouncy ground (worlds.json "groundBounce", 0 to 1):
// anything that lands on the grass hard hops back up, keeping that share of
// its landing speed. Bouncy Hills has it; Grasslands doesn't. Pups get a
// wackier bounce there (Benton, Dec 22): "pupBounce" times their landing speed
// (more than they came in with), and at least "pupPopHeight" px high, so they
// bounce about until their time runs out. A pup can
// have its own wacky ground bounce once puffed up (shibas.json "grownBounce"
// times its landing speed, at least "grownPopHeight" px high): puffed-up
// Daifuku bounces off any grass, and higher still on Bouncy Hills.
//
// opts.lockedPups: pups the player hasn't found yet (shibas.json "opensWith").
// Each one in the level's line-up is swapped for its "standIn" pup.

export const WORLD_W = 1600;
export const WORLD_H = 900;
export const GROUND_Y = 840; // top of the grass
export const LAUNCHER = { x: 240, y: 640 }; // where the pup sits before launch
export const STEP_MS = 1000 / 60;
const GRAVITY = 1;
const GRAVITY_SCALE = 0.001;
const SHIBA_AIR = 0.0005;
const GRACE_STEPS = 60; // no damage while a new level settles
const SHIBA_MAX_STEPS = 9 * 60;
const SHIBA_REST_STEPS = 50;
const QUIET_MAX_STEPS = 4 * 60;
const KILL_Y = WORLD_H + 300;
const GROUND_HOP_MIN = 2.5; // landings slower than this don't hop on a bouncy ground
const PUP_GONE_Y = -1500; // a pup bounced this far above the top of the screen is gone

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Per-step gravity increment, matching Matter's integrator at a fixed step.
export const GRAVITY_PER_STEP = GRAVITY * GRAVITY_SCALE * STEP_MS * STEP_MS;

// Where the jello mounds go: humps `width` wide and `height` tall, side by
// side along the grass from x 380 (past the launcher) to the right edge,
// leaving `gap` px clear around anything that stands on the grass. A squeaky
// marked "onJello" gets a mound of its own right under it first (narrower if
// things stand close by); the mound says which squeaky it holds (`holds`,
// the squeaky's place in the level's list, from 0).
export function jelloMounds(level, jello, { anchoredOnly = false } = {}) {
  if (!jello) return [];
  const w = jello.width ?? 240;
  const h = jello.height ?? 70;
  const gap = jello.gap ?? 20;
  const busy = [];
  for (const b of level.blocks ?? []) {
    if ((b.up ?? 0) > h) continue;
    const half = b.shape === 'round' ? b.r : b.w / 2;
    busy.push([b.x - half - gap, b.x + half + gap]);
  }
  for (const t of level.targets ?? []) if (!t.onJello && (t.up ?? 0) <= h) busy.push([t.x - 40 - gap, t.x + 40 + gap]);
  const anchored = [];
  (level.targets ?? []).forEach((t, i) => {
    if (!t.onJello) return;
    let half = w / 2;
    for (const [l, r] of [...busy, ...anchored.map((m) => [m.x - m.w / 2, m.x + m.w / 2])]) {
      if (r <= t.x) half = Math.min(half, t.x - r);
      else if (l >= t.x) half = Math.min(half, l - t.x);
      else half = 0;
    }
    half = Math.min(half, WORLD_W - t.x);
    if (half * 2 >= 110) anchored.push({ x: t.x, w: half * 2, h: Math.min(h, half * 0.8), holds: i });
    else busy.push([t.x - 40 - gap, t.x + 40 + gap]); // no room: it sits on the grass
  });
  for (const m of anchored) busy.push([m.x - m.w / 2, m.x + m.w / 2]);
  busy.sort((p, q) => p[0] - q[0]);
  const out = [...anchored];
  if (anchoredOnly) return out; // rolling hills: the hills themselves are the jello
  let x = jello.from ?? 380;
  const end = WORLD_W;
  while (x < end - 100) {
    const clash = busy.find(([l, r]) => l <= x && r > x);
    if (clash) { x = clash[1]; continue; }
    const next = Math.min(end, ...busy.filter(([l]) => l > x).map(([l]) => l));
    const width = Math.min(w, next - x);
    if (width >= 110) out.push({ x: x + width / 2, w: width, h: Math.min(h, width * 0.4) });
    x += Math.max(width, 1);
  }
  // (spots narrower than 110 px stay flat grass)
  return out.sort((p, q) => p.x - q.x);
}

// Rolling hills (worlds.json "hills", Bouncy Hills; Benton, Dec 22: "the flat
// line that everything is sitting on should have hills, just like the
// background"). The ground's top rolls in smooth hills up to `height` px above
// GROUND_Y, about `length` px from one hilltop to the next, starting past the
// launcher at x `from`. Each level gets its own hills (from its code). Under
// every block, squeaky and jello mound the ground is flat (a little plateau,
// `pad` px wider on each side), so a level's things stand where they were
// designed, just lifted onto the hill. `shoulder` is how wide the slope from a
// plateau back to the rolling hills is.
//
// Returns null (flat ground) or { at(x): height above GROUND_Y, pts: [[x, h]],
// plateaus: [{ l, r, h }] }.
export function groundProfile(level, worldDef) {
  const hills = worldDef?.hills;
  if (!hills) return null;
  const A = hills.height ?? 110;
  const L = hills.length ?? 620;
  const from = hills.from ?? 360;
  const pad = hills.pad ?? 12;
  const shoulder = hills.shoulder ?? 110;
  let seed = 7;
  for (const ch of String(level.id ?? '')) seed = (seed * 31 + ch.charCodeAt(0)) % 100003;
  const ph1 = ((seed % 997) / 997) * Math.PI * 2;
  const ph2 = ((seed % 389) / 389) * Math.PI * 2;
  const smooth = (t) => { const u = clamp(t, 0, 1); return u * u * (3 - 2 * u); };
  const roll = (x) => {
    if (x <= from) return 0;
    const u = x - from;
    const w = 0.62 * (0.5 - 0.5 * Math.cos((2 * Math.PI * u) / L + ph1)) +
      0.38 * (0.5 - 0.5 * Math.cos((2 * Math.PI * u) / (L * 0.53) + ph2));
    return A * smooth(u / 160) * w;
  };
  // where things stand: every block and squeaky, and each squeaky's own mound
  const spans = [];
  const mounds = jelloMounds(level, worldDef.jello, { anchoredOnly: true });
  for (const b of level.blocks ?? []) {
    const half = b.shape === 'round' ? b.r : b.w / 2;
    spans.push([b.x - half - pad, b.x + half + pad]);
  }
  (level.targets ?? []).forEach((t, i) => {
    const m = mounds.find((q) => q.holds === i);
    const half = m ? m.w / 2 : 40;
    spans.push([t.x - half - pad, t.x + half + pad]);
  });
  spans.sort((p, q) => p[0] - q[0]);
  const plateaus = [];
  for (const [l, r] of spans) {
    const last = plateaus.at(-1);
    if (last && l <= last.r) last.r = Math.max(last.r, r);
    else plateaus.push({ l, r });
  }
  // a flat spot sits as high as the hill it's on (its highest point)
  for (const p of plateaus) {
    p.h = 0;
    for (let x = p.l; x <= p.r; x += 10) p.h = Math.max(p.h, roll(x));
  }
  // keep the slope between two flat spots gentle (no cliffs), starting from
  // the flat ground by the launcher
  const steep = hills.steep ?? 0.35;
  for (let k = 0; k < plateaus.length; k++) {
    const p = plateaus[k];
    const prev = k ? plateaus[k - 1] : { r: from, h: 0 };
    p.h = Math.min(p.h, prev.h + Math.max(0, p.l - prev.r) * steep);
  }
  for (let k = plateaus.length - 2; k >= 0; k--) {
    const p = plateaus[k];
    const next = plateaus[k + 1];
    p.h = Math.min(p.h, next.h + (next.l - p.r) * steep);
  }
  for (const p of plateaus) p.h = Math.round(Math.max(0, p.h));
  // Between two plateaus the ground dips into a little valley, so the
  // ground rolls up and down from one thing to the next.
  const dipMax = hills.dip ?? 45;
  const at = (x) => {
    let left = null;
    let right = null;
    for (const p of plateaus) {
      if (x >= p.l && x <= p.r) return p.h;
      if (p.r < x) left = p;
      else if (!right && p.l > x) right = p;
    }
    let base = roll(x);
    if (left && right) {
      const g = right.l - left.r;
      const dip = Math.min(dipMax, g * 0.3) * Math.sin((Math.PI * (x - left.r)) / g);
      base = Math.min(base, Math.min(left.h, right.h) - dip * (1 - smooth((g - 2 * shoulder) / 300)));
    }
    let wb = 1;
    let sum = 0;
    let wsum = 0;
    for (const p of [left, right]) {
      if (!p) continue;
      const d = p.r < x ? x - p.r : p.l - x;
      const k = 1 - smooth(d / shoulder);
      sum += p.h * k;
      wsum += k;
      wb *= 1 - k;
    }
    return Math.max(-30, (base * wb + sum) / (wb + wsum));
  };
  const pts = [];
  for (let x = -600; x <= WORLD_W + 600; x += 10) pts.push([x, at(x)]);
  return { at, pts, plateaus };
}

// The level's pups, with any pup the player hasn't found yet swapped for its
// stand-in (Kuro stands in for Daifuku until Bouncy Hills opens).
export function pupLineup(data, level, lockedPups = []) {
  const locked = new Set(lockedPups);
  return level.shibas.map((type) => {
    let t = type;
    for (let n = 0; n < 5 && locked.has(t); n++) t = data.shibas[t]?.standIn ?? 'mochi';
    return locked.has(t) ? 'mochi' : t;
  });
}

export function createGame(Matter, data, levelIndex, opts = {}) {
  const { Engine, Bodies, Body, Composite, Events, Sleeping, Constraint } = Matter;
  const level = data.levels[levelIndex];
  if (!level) throw new Error(`No level ${levelIndex}`);
  const cfg = data.game;
  const maxPull = cfg.maxPull ?? 140;
  const power = cfg.launchPower ?? 0.15;
  const levelSet = parseInt(level.id, 10);
  const worldDef = (data.worlds?.worlds ?? []).find((w) => w.set === levelSet) ?? {};
  const groundBounce = clamp(worldDef.groundBounce ?? 0, 0, 1);
  const pupBounce = clamp(worldDef.pupBounce ?? 0, 0, 3);
  // launch speed that rises pupPopHeight px
  const pupPopSpeed = Math.sqrt(2 * GRAVITY_PER_STEP * clamp(worldDef.pupPopHeight ?? 0, 0, 800));
  // every third bounce of a pup heads it on toward the squeakies at least
  // this fast, so bounces can't keep throwing it back at the launcher
  const pupForward = clamp(worldDef.pupForward ?? 0, 0, 20);

  const engine = Engine.create({
    enableSleeping: true,
    positionIterations: 10,
    velocityIterations: 8,
    gravity: { x: 0, y: GRAVITY, scale: GRAVITY_SCALE },
  });
  const world = engine.world;

  const game = {
    level,
    levelIndex,
    engine,
    steps: 0,
    state: 'aiming', // aiming | flying | won | lost
    score: 0,
    queue: pupLineup(data, level, opts.lockedPups), // shiba type ids still waiting
    current: null, // { type } sitting on the launcher
    pull: { x: 0, y: 0 },
    flying: [], // shiba bodies in the air from the latest launch
    abilityUsed: false,
    bodies: [], // everything drawable that has a physics body
    effects: [], // short-lived puffs, confetti, stars
    events: [],
    shotsTaken: 0,
    endTimer: 0,
    quietTimer: 0,
    ties: [], // balloon strings: { constraint, balloon, cargo }
  };
  const bursts = []; // popper crates that broke this step, burst after it
  const bounces = []; // things that landed on a bounce pad this step

  const emit = (type, x = 0, y = 0, extra = {}) => game.events.push({ type, x, y, ...extra });

  // --- build the level -----------------------------------------------------
  // Slippy Ice: worlds.json "groundFriction" makes the ground slippery (0.01),
  // so things slide along it a long way once pushed.
  const groundFriction = clamp(worldDef.groundFriction ?? 0.9, 0, 1);
  const profile = groundProfile(level, worldDef);
  const groundTop = profile ? GROUND_Y + 60 : GROUND_Y; // rolling hills: the slices make the top
  const ground = Bodies.rectangle(WORLD_W / 2, groundTop + 200, WORLD_W * 3, 400, {
    isStatic: true, friction: groundFriction, label: 'ground',
  });
  ground.friction = groundFriction; // (a static body starts at 1)
  ground.meta = { kind: 'ground' };
  Composite.add(world, ground);

  // Rolling hills: the hill tops are made of many slim slices of ground that
  // follow the hills' shape (straight runs are one slice). Things bounce off
  // them at the slope's angle.
  game.ground = profile;
  game.groundAt = (x) => GROUND_Y - (profile ? profile.at(x) : 0);
  game.groundWobble = []; // where the jello hills were hit: { x, amt }
  if (profile) {
    const pts = profile.pts;
    let i = 0;
    while (i < pts.length - 1) {
      const [x0, h0] = pts[i];
      let j = i + 1;
      const slope = (pts[j][1] - h0) / (pts[j][0] - x0);
      // one slice for as long as the slope stays the same
      while (j < pts.length - 1 && Math.abs((pts[j + 1][1] - pts[j][1]) / (pts[j + 1][0] - pts[j][0]) - slope) < 0.004) j += 1;
      const [x1, h1] = pts[j];
      {
        const verts = [
          { x: x0, y: GROUND_Y - h0 }, { x: x1, y: GROUND_Y - h1 },
          { x: x1, y: GROUND_Y + 120 }, { x: x0, y: GROUND_Y + 120 },
        ];
        const c = Matter.Vertices.centre(verts);
        const slice = Bodies.fromVertices(c.x, c.y, [verts], { isStatic: true, friction: groundFriction, label: 'ground' });
        Body.setPosition(slice, c);
        slice.friction = groundFriction;
        slice.meta = { kind: 'ground', hill: true };
        Composite.add(world, slice);
      }
      i = j;
    }
  }
  const baseY = (x) => game.groundAt(x);

  function addBody(body, meta) {
    body.meta = { squish: 0, squishAngle: 0, ...meta };
    Composite.add(world, body);
    game.bodies.push(body);
    return body;
  }

  // With balloons about, nothing sleeps: a sleeping squeaky on a held plank
  // would pin the plank in place.
  if ((level.blocks ?? []).some((b) => (data.materials[b.material]?.lift ?? 0) > 0)) engine.enableSleeping = false;

  // Jello mounds (worlds.json "jello", Bouncy Hills): big wobbly lime humps
  // on the grass wherever nothing stands on it, so pups bounce off them at
  // all sorts of angles. They're part of the ground: bouncy, never break.
  game.mounds = [];
  for (const m of jelloMounds(level, worldDef.jello, { anchoredOnly: !!profile })) {
    const R = (m.w * m.w / 4 + m.h * m.h) / (2 * m.h);
    const base = baseY(m.x);
    const body = Bodies.circle(m.x, base - m.h + R, R, { isStatic: true, friction: 0.6, label: 'ground' });
    body.meta = { kind: 'ground', mound: true, x: m.x, w: m.w, h: m.h, base, holds: m.holds, wobble: 0, seed: m.x };
    Composite.add(world, body);
    game.mounds.push(body);
  }

  // Jello walls (levels.json "walls", Benton, Dec 22: 2-25 has bouncy jello
  // walls on the left and right and a jello ceiling, so pups ping around
  // inside). Each is a slab of the ground's jello: x = its middle, w = width,
  // up = how high its bottom is above the flat grass line (it can go below,
  // into the hills), h = height. They never break and don't flatten the hills.
  game.walls = [];
  for (const wl of level.walls ?? []) {
    const cy = GROUND_Y - (wl.up ?? 0) - wl.h / 2;
    const body = Bodies.rectangle(wl.x, cy, wl.w, wl.h, { isStatic: true, friction: 0.6, restitution: 0.8, label: 'ground' });
    body.meta = { kind: 'ground', wall: true, x: wl.x, y: cy, w: wl.w, h: wl.h, wobble: 0, seed: wl.x + wl.h };
    Composite.add(world, body);
    game.walls.push(body);
  }

  const blockBodies = [];
  for (const b of level.blocks ?? []) {
    const mat = data.materials[b.material];
    const floats = (mat.lift ?? 0) > 0;
    const common = {
      density: mat.density, friction: mat.friction, restitution: mat.restitution,
      isStatic: !!b.static, angle: ((b.angle ?? 0) * Math.PI) / 180, label: 'block',
      sleepThreshold: floats ? 1e9 : 30,
    };
    if (floats) common.frictionAir = 0.06;
    else if (mat.frictionAir !== undefined) common.frictionAir = mat.frictionAir; // ice keeps sliding
    let body;
    if (b.shape === 'round') {
      body = Bodies.circle(b.x, baseY(b.x) - (b.up ?? 0) - b.r, b.r, common);
    } else {
      body = Bodies.rectangle(b.x, baseY(b.x) - (b.up ?? 0) - b.h / 2, b.w, b.h, common);
    }
    blockBodies.push(addBody(body, {
      kind: 'block', material: b.material, shape: b.shape ?? 'box', w: b.w, h: b.h, r: b.r,
      hp: mat.strength > 0 && !b.static ? mat.strength : Infinity, maxHp: mat.strength,
      homeY: body.position.y,
    }));
  }

  // A squeaky marked "onJello" sits on top of its own jello mound; with no
  // jello (or no room for a mound) it sits on the grass.
  (level.targets ?? []).forEach((t, i) => {
    const def = data.targets[t.type];
    const tx = t.x;
    const mound = t.onJello ? game.mounds.find((m) => m.meta.holds === i) : null;
    const up = mound ? mound.meta.h : (t.onJello ? 0 : t.up ?? 0);
    const body = Bodies.circle(tx, baseY(tx) - up - def.radius, def.radius, {
      density: def.density, friction: 0.6, restitution: 0.2, label: 'target', sleepThreshold: 30,
    });
    addBody(body, { kind: 'target', type: t.type, r: def.radius, hp: def.toughness, maxHp: def.toughness, onJello: !!t.onJello });
    if (mound) {
      // A round squeaky won't balance on a round hill by itself: a soft
      // invisible pin keeps it on top until something knocks it off.
      body.meta.pin = Constraint.create({ pointA: { x: tx, y: body.position.y }, bodyB: body, length: 0, stiffness: 0.05, damping: 0.1 });
      Composite.add(world, body.meta.pin);
      mound.meta.sitter = body;
    }
  });

  const targetBodies = game.bodies.filter((b) => b.meta.kind === 'target');

  // Balloon strings: "holds": "target 2" or "block 5" ties the balloon to that
  // thing, which then hangs from it. The string starts tight.
  (level.blocks ?? []).forEach((b, i) => {
    const m = /^(target|block) (\d+)$/.exec(b.holds ?? '');
    if (!m) return;
    const balloon = blockBodies[i];
    const cargo = (m[1] === 'target' ? targetBodies : blockBodies)[Number(m[2]) - 1];
    if (!balloon || !cargo || cargo === balloon) return;
    const cargoTop = cargo.meta.kind === 'target' ? cargo.meta.r : (cargo.meta.shape === 'round' ? cargo.meta.r : cargo.meta.h / 2);
    const pointA = { x: 0, y: balloon.meta.r ?? balloon.meta.h / 2 };
    // tied right under the balloon on a plank, at the top of anything round
    const boxy = cargo.meta.kind === 'block' && cargo.meta.shape !== 'round';
    const pointB = { x: boxy ? clamp(balloon.position.x - cargo.position.x, -cargo.meta.w / 2, cargo.meta.w / 2) : 0, y: -cargoTop };
    const length = Math.max(1, (cargo.position.y + pointB.y) - (balloon.position.y + pointA.y));
    const constraint = Constraint.create({ bodyA: balloon, pointA, bodyB: cargo, pointB, length, stiffness: 0.9, damping: 0.1 });
    Composite.add(world, constraint);
    cargo.sleepThreshold = 1e9;
    game.ties.push({ constraint, balloon, cargo });
  });

  // Where to draw each balloon string.
  game.groundBounce = groundBounce;
  game.lineup = [...game.queue];
  game.tieLines = () => game.ties.map(({ constraint: c }) => {
    const a = Constraint.pointAWorld(c);
    const b = Constraint.pointBWorld(c);
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  });

  game.targetsLeft = () => game.bodies.filter((b) => b.meta.kind === 'target').length;
  // For tests: bump a body as if something hit it this hard.
  game.damage = (body, amount) => damage(body, amount);

  function loadNext() {
    if (game.queue.length === 0) {
      game.current = null;
      return false;
    }
    game.current = { type: game.queue.shift() };
    game.pull = { x: 0, y: 0 };
    game.abilityUsed = false;
    game.state = 'aiming';
    emit('yip', LAUNCHER.x, LAUNCHER.y);
    return true;
  }
  loadNext();

  // --- removal and damage --------------------------------------------------
  function wakeAll() {
    for (const b of game.bodies) if (!b.isStatic) Sleeping.set(b, false);
  }

  // Let a squeaky off its jello mound (see "onJello").
  function unpin(body) {
    if (!body.meta?.pin) return;
    Composite.remove(world, body.meta.pin);
    body.meta.pin = null;
  }

  function remove(body, why) {
    if (body.meta.removed) return;
    body.meta.removed = true;
    unpin(body);
    Composite.remove(world, body);
    // Cut any balloon string tied to it. When a balloon pops, the other
    // balloons holding the same thing let go too, so it all drops; a balloon
    // left holding nothing floats away up off the screen (Benton, Dec 22).
    const dropped = new Set(game.ties.filter((t) => t.balloon === body).map((t) => t.cargo));
    if (body.meta.kind !== 'block' || !(data.materials[body.meta.material]?.lift > 0)) dropped.add(body);
    const cut = game.ties.filter((t) => t.balloon === body || dropped.has(t.cargo));
    for (const t of cut) {
      Composite.remove(world, t.constraint);
      if (t.balloon !== body) t.balloon.meta.flyAway = true;
    }
    game.ties = game.ties.filter((t) => !cut.includes(t));
    game.bodies = game.bodies.filter((b) => b !== body);
    game.flying = game.flying.filter((b) => b !== body);
    const { x, y } = body.position;
    if (body.meta.kind === 'target') {
      const def = data.targets[body.meta.type];
      game.score += def.points;
      game.effects.push({ kind: 'confetti', x, y, t: 0, color: def.color, spot: def.spot, seed: game.steps });
      if (why !== 'fell') emit('squeak', x, y);
      emit('pop', x, y, { points: def.points });
    } else if (body.meta.kind === 'block' && why === 'broke') {
      const mat = data.materials[body.meta.material];
      game.score += 50;
      game.effects.push({ kind: 'puff', x, y, t: 0, color: mat.color, seed: game.steps });
      if ((mat.lift ?? 0) > 0) emit('balloon', x, y);
      else emit('break', x, y);
      if ((mat.burst ?? 0) > 0) bursts.push({ x, y, radius: mat.burst, power: mat.burstPower ?? 8 });
    }
    wakeAll(); // so things resting on it fall instead of floating
  }

  function damage(body, amount) {
    if (!body.meta || body.meta.hp === Infinity || body.meta.removed) return;
    body.meta.hp -= amount;
    if (body.meta.hp <= 0) remove(body, 'broke');
  }

  Events.on(engine, 'collisionStart', (ev) => {
    for (const pair of ev.pairs) {
      const a = pair.bodyA.parent;
      const b = pair.bodyB.parent;
      const n = pair.collision.normal;
      const rvx = a.velocity.x - b.velocity.x;
      const rvy = a.velocity.y - b.velocity.y;
      const impact = Math.abs(rvx * n.x + rvy * n.y);
      const angle = Math.atan2(n.y, n.x);
      // Bounce pads: something landing hard on one is sent back off it.
      for (const [pad, other] of [[a, b], [b, a]]) {
        const boost = pad.meta?.kind === 'block' ? data.materials[pad.meta.material].bounce ?? 0 : 0;
        if (boost > 0 && !other.isStatic && other.meta && game.steps >= GRACE_STEPS && impact > 2) {
          // normal pointing from the pad to the other thing
          let nx = n.x;
          let ny = n.y;
          if (nx * (other.position.x - pad.position.x) + ny * (other.position.y - pad.position.y) < 0) { nx = -nx; ny = -ny; }
          bounces.push({ body: other, nx, ny, boost });
        }
      }
      // Bouncy ground: a hard landing on the grass hops back up.
      if (game.steps >= GRACE_STEPS && impact > GROUND_HOP_MIN) {
        for (const [gnd, other] of [[a, b], [b, a]]) {
          if (gnd.meta?.kind !== 'ground' || other.isStatic || !other.meta || other.meta.kind === 'ground') continue;
          // off the flat grass: straight up; off a jello mound: away from its middle
          let nx = 0;
          let ny = -1;
          if (gnd.meta.mound || gnd.meta.hill || gnd.meta.wall) {
            nx = n.x; ny = n.y;
            if (nx * (other.position.x - gnd.position.x) + ny * (other.position.y - gnd.position.y) < 0) { nx = -nx; ny = -ny; }
          }
          // Pups on wacky grass, and puffed-up Daifuku on any grass, bounce back
          // faster than they came in and pop up at least so high. Puffed-up
          // Daifuku on wacky grass gets both, a quarter extra on top.
          const own = other.meta.kind === 'shiba' ? (other.meta.groundBounce ?? 0) : 0;
          const ownPop = other.meta.kind === 'shiba' ? (other.meta.popSpeed ?? 0) : 0;
          const worldPup = other.meta.kind === 'shiba' && (pupBounce > 0 || pupPopSpeed > 0);
          if (worldPup || own > 0 || ownPop > 0) {
            const extra = worldPup && (own > 0 || ownPop > 0) ? 1.25 : 1;
            const boost = Math.max(impact * Math.max(pupBounce, own), Math.max(pupPopSpeed, ownPop)) * extra;
            bounces.push({ body: other, nx, ny, boost, ground: true, forward: pupForward || (own > 0 ? 3 : 0) });
            continue;
          }
          const hop = groundBounce;
          if (hop > 0) bounces.push({ body: other, nx, ny, boost: impact * Math.min(hop, 0.95), ground: true });
        }
      }
      // the jello hills wobble where something lands on them
      for (const [h, other] of [[a, b], [b, a]]) {
        if (!h.meta?.hill || impact < 2 || other.isStatic) continue;
        const near = game.groundWobble.find((w) => Math.abs(w.x - other.position.x) < 80);
        const amt = Math.min(1, impact / 12);
        if (near) near.amt = Math.max(near.amt, amt);
        else if (game.groundWobble.length < 8) game.groundWobble.push({ x: other.position.x, amt, seed: game.steps });
      }
      // a jello wall wobbles where it's hit
      for (const [w, other] of [[a, b], [b, a]]) {
        if (w.meta?.wall && impact > 1 && !other.isStatic) w.meta.wobble = Math.min(1, Math.max(w.meta.wobble, impact / 10));
      }
      // a jello mound wobbles when something lands on it, and a hard landing
      // jiggles the squeaky on top up into the air
      for (const [m, other] of [[a, b], [b, a]]) {
        if (!m.meta?.mound) continue;
        if (impact > 1) m.meta.wobble = Math.min(1, Math.max(m.meta.wobble, impact / 10));
        const sitter = m.meta.sitter;
        if (sitter?.meta.pin && other !== sitter && impact > 4 && game.steps >= GRACE_STEPS) {
          unpin(sitter);
          Sleeping.set(sitter, false);
          Body.setVelocity(sitter, { x: sitter.velocity.x, y: sitter.velocity.y - Math.min(impact * 0.6, 7) });
        }
      }
      // anything bumping a squeaky on a mound knocks it loose
      for (const [self, other] of [[a, b], [b, a]]) {
        if (self.meta?.pin && other.meta?.kind !== 'ground' && impact > 0.5) unpin(self);
      }
      for (const [self, other] of [[a, b], [b, a]]) {
        if (!self.meta || self.meta.kind === 'ground') continue;
        if (impact > 1) {
          self.meta.squish = Math.max(self.meta.squish, clamp(impact * 0.035, 0, 0.35));
          self.meta.squishAngle = angle;
        }
        if (game.steps < GRACE_STEPS) continue;
        if (self.meta.kind === 'shiba' && impact > 3) emit('thud', self.position.x, self.position.y, { impact });
        const massRatio = other.isStatic ? 2 : clamp(other.mass / self.mass, 0.25, 3);
        let dmg = Math.max(0, impact - 1) * massRatio;
        // a direct bonk from a pup always counts double on squeakies
        if (self.meta.kind === 'target' && other.meta?.kind === 'shiba' && impact > 0.8) dmg = Math.max(dmg * 2, self.meta.hp);
        // some pups are strong or weak against a material (shibas.json "hits":
        // Yuki smashes wood and ice but barely dents brick)
        if (self.meta.kind === 'block' && other.meta?.kind === 'shiba') dmg *= data.shibas[other.meta.type]?.hits?.[self.meta.material] ?? 1;
        if (dmg > 0) damage(self, dmg);
      }
    }
  });

  // --- aiming and launching ------------------------------------------------
  game.setPull = (dx, dy) => {
    if (game.state !== 'aiming' || !game.current) return;
    const len = Math.hypot(dx, dy);
    const k = len > maxPull ? maxPull / len : 1;
    game.pull = { x: dx * k, y: dy * k };
  };

  game.launchVelocity = (pull = game.pull) => ({ x: -pull.x * power, y: -pull.y * power });

  game.shibaPosition = () => ({ x: LAUNCHER.x + game.pull.x, y: LAUNCHER.y + game.pull.y });

  // Predicted flight path for the aim helper. Ignores collisions.
  game.predictPath = (pull = game.pull, n = cfg.aimHelperDots ?? 26, every = 3) => {
    const v = game.launchVelocity(pull);
    let x = LAUNCHER.x + pull.x;
    let y = LAUNCHER.y + pull.y;
    let vx = v.x;
    let vy = v.y;
    const pts = [];
    for (let i = 1; i <= n * every; i++) {
      vx *= 1 - SHIBA_AIR;
      vy = vy * (1 - SHIBA_AIR) + GRAVITY_PER_STEP;
      x += vx;
      y += vy;
      if (i % every === 0) pts.push({ x, y });
      if (y > GROUND_Y) break;
    }
    return pts;
  };

  function makeShiba(type, x, y, radiusScale = 1) {
    const def = data.shibas[type];
    const r = def.radius * radiusScale;
    const body = Bodies.circle(x, y, r, {
      density: def.density, friction: 0.5, frictionAir: SHIBA_AIR, restitution: 0.35, label: 'shiba',
      sleepThreshold: 9999,
    });
    return addBody(body, { kind: 'shiba', type, r, age: 0, restSteps: 0 });
  }

  game.release = () => {
    if (game.state !== 'aiming' || !game.current) return false;
    if (Math.hypot(game.pull.x, game.pull.y) < 20) {
      game.pull = { x: 0, y: 0 };
      return false; // too small a pull: treat as a cancel
    }
    const p = game.shibaPosition();
    const body = makeShiba(game.current.type, p.x, p.y);
    Body.setVelocity(body, game.launchVelocity());
    Body.setAngularVelocity(body, -0.05);
    game.flying = [body];
    game.current = null;
    game.state = 'flying';
    game.shotsTaken += 1;
    game.flightType = body.meta.type;
    game.pull = { x: 0, y: 0 };
    emit('launch', p.x, p.y);
    return true;
  };

  // Tap during flight: Goma splits in three, Daifuku puffs up, Yuki dashes.
  game.useAbility = () => {
    if (game.state !== 'flying' || game.abilityUsed || game.flying.length === 0) return false;
    const lead = game.flying[0];
    const ability = data.shibas[lead.meta.type].ability;
    if (!ability || ability === 'none') return false;
    game.abilityUsed = true;
    const { x, y } = lead.position;
    if (ability === 'split') {
      const v = lead.velocity;
      const speed = Math.hypot(v.x, v.y);
      const base = Math.atan2(v.y, v.x);
      const type = lead.meta.type;
      remove(lead, 'split');
      const pups = [-0.22, 0, 0.22].map((da, i) => {
        const pup = makeShiba(type, x, y + (i - 1) * 22, 0.75);
        Body.setVelocity(pup, { x: Math.cos(base + da) * speed, y: Math.sin(base + da) * speed });
        return pup;
      });
      game.flying = pups;
    } else if (ability === 'grow') {
      const def = data.shibas[lead.meta.type];
      const size = def.growSize ?? 1.9;
      Body.scale(lead, size, size);
      lead.meta.r *= size;
      lead.meta.squish = 0.3;
      // "grownLike": weighs as much as that pup once puffed up (Daifuku hits
      // like Kuro). "grownBounce": hops off the ground.
      const like = data.shibas[def.grownLike];
      if (like) Body.setMass(lead, like.density * Math.PI * like.radius * like.radius);
      if (def.grownBounce > 0) lead.meta.groundBounce = def.grownBounce;
      if (def.grownPopHeight > 0) lead.meta.popSpeed = Math.sqrt(2 * GRAVITY_PER_STEP * def.grownPopHeight);
    } else if (ability === 'dash') {
      // Burst forward: on the way it's going (flattened, never backward), and
      // faster: "dashBoost" times its speed, at least "dashSpeed".
      const def = data.shibas[lead.meta.type];
      const v = lead.velocity;
      let dx = Math.max(v.x, 0.5);
      let dy = v.y * 0.4;
      const len = Math.hypot(dx, dy);
      dx /= len; dy /= len;
      const speed = Math.max(Math.hypot(v.x, v.y) * (def.dashBoost ?? 1.8), def.dashSpeed ?? 20);
      Body.setVelocity(lead, { x: dx * speed, y: dy * speed });
      lead.meta.squish = 0.3;
      lead.meta.squishAngle = Math.atan2(dy, dx);
      lead.meta.dashing = true;
      game.effects.push({ kind: 'puff', x: x - dx * 30, y: y - dy * 30, t: 0, color: '#ffffff', seed: game.steps });
    }
    game.effects.push({ kind: 'sparkle', x, y, t: 0, seed: game.steps });
    emit('ability', x, y, { ability });
    return true;
  };

  game.canUseAbility = () =>
    game.state === 'flying' && !game.abilityUsed && game.flying.length > 0 &&
    (data.shibas[game.flying[0].meta.type].ability ?? 'none') !== 'none';

  // --- the main tick -------------------------------------------------------
  function worldIsQuiet() {
    return game.bodies.every((b) => b.isStatic || b.isSleeping || b.speed < 0.25);
  }

  game.step = () => {
    if (game.state === 'won' || game.state === 'lost') {
      decayEffects();
      return;
    }
    floatBalloons();
    Engine.update(engine, STEP_MS);
    game.steps += 1;
    doBounces();
    doBursts();

    for (const b of [...game.bodies]) {
      if (b.position.y > KILL_Y || b.position.x < -400 || b.position.x > WORLD_W + 400) remove(b, 'fell');
      else if (b.meta.kind === 'shiba' && b.position.y < PUP_GONE_Y) remove(b, 'done'); // rocketed off the top
      b.meta.squish *= 0.88;
    }

    for (const s of [...game.flying]) {
      s.meta.age += 1;
      s.meta.restSteps = s.speed < 0.2 ? s.meta.restSteps + 1 : 0;
      if (s.meta.restSteps > SHIBA_REST_STEPS || s.meta.age > SHIBA_MAX_STEPS) {
        game.effects.push({ kind: 'poof', x: s.position.x, y: s.position.y, t: 0, seed: game.steps });
        remove(s, 'done');
      }
    }

    decayEffects();
    for (const m of game.mounds) m.meta.wobble *= 0.965;
    for (const w of game.walls) w.meta.wobble *= 0.95;
    for (const w of game.groundWobble) w.amt *= 0.965;
    game.groundWobble = game.groundWobble.filter((w) => w.amt > 0.02);

    if (game.targetsLeft() === 0) {
      game.endTimer += 1;
      if (game.endTimer > 45) finish(true);
      return;
    }

    if (game.state === 'flying' && game.flying.length === 0) {
      if (game.queue.length > 0) {
        game.quietTimer += 1;
        if (worldIsQuiet() || game.quietTimer > 90) {
          game.quietTimer = 0;
          loadNext();
        }
      } else {
        game.quietTimer += 1;
        if ((worldIsQuiet() && game.quietTimer > 30) || game.quietTimer > QUIET_MAX_STEPS) finish(false);
      }
    }
  };

  // Balloons hover at the height they were placed, carrying their own weight
  // and their share of whatever hangs from them. Balloons that rise off the
  // top of the screen are gone.
  function floatBalloons() {
    const g = GRAVITY * GRAVITY_SCALE;
    for (const b of [...game.bodies]) {
      const lift = b.meta.kind === 'block' ? data.materials[b.meta.material].lift ?? 0 : 0;
      if (lift <= 0 || b.isStatic) continue;
      if (b.position.y < -300) { remove(b, 'fell'); continue; }
      if (b.meta.flyAway) {
        // let go: drift up and away
        Body.applyForce(b, b.position, { x: 0, y: -b.mass * g * 1.6 });
        continue;
      }
      let carry = b.mass;
      for (const t of game.ties) {
        if (t.balloon !== b) continue;
        const holders = game.ties.filter((u) => u.cargo === t.cargo).length;
        carry += t.cargo.mass / holders;
      }
      // Below its spot: lift harder; above it: less. The slow "trim" part
      // learns to carry extra weight, like a squeaky sitting on a held plank.
      const off = b.position.y - b.meta.homeY;
      b.meta.trim = clamp((b.meta.trim ?? 0) + off * lift * 0.004, -0.8, 2);
      const extra = clamp(off * lift + b.velocity.y * lift * 12 + b.meta.trim, -0.9, 3);
      Body.applyForce(b, b.position, { x: 0, y: -carry * g * (1 + extra) });
    }
  }

  function doBounces() {
    for (const { body, nx, ny, boost, ground, forward = 0 } of bounces.splice(0)) {
      if (body.meta.removed) continue;
      const vn = body.velocity.x * nx + body.velocity.y * ny;
      if (vn >= boost) continue;
      Sleeping.set(body, false);
      const vx = body.velocity.x + nx * (boost - vn);
      // Every third bounce of a pup carries it on toward the squeakies; the
      // others go the way the surface sends them (Benton, Dec 22). Each pup
      // counts its own bounces, split Gomas too.
      let push = 0;
      if (forward > 0) {
        body.meta.hops = (body.meta.hops ?? 0) + 1;
        if (body.meta.hops % 3 === 0) push = forward;
      }
      Body.setVelocity(body, { x: Math.max(vx, push || -Infinity), y: body.velocity.y + ny * (boost - vn) });
      body.meta.squish = Math.max(body.meta.squish ?? 0, 0.3);
      // a pad sparkles; a hard hop off bouncy grass kicks up a little puff
      if (!ground) game.effects.push({ kind: 'sparkle', x: body.position.x, y: body.position.y, t: 0, seed: game.steps });
      else if (boost > 3) game.effects.push({ kind: 'puff', x: body.position.x, y: game.groundAt(body.position.x), t: 0, color: '#d8f5b0', seed: game.steps });
      if (!ground || body.meta.kind === 'shiba') emit('bounce', body.position.x, body.position.y);
    }
  }

  // Popper crates: push and bump everything nearby, more the closer it is.
  // A crate caught in another crate's burst can break and burst too.
  function doBursts() {
    let guard = 0;
    while (bursts.length && guard++ < 100) {
      const { x, y, radius, power } = bursts.shift();
      game.effects.push({ kind: 'boom', x, y, r: radius, t: 0, seed: game.steps });
      emit('boom', x, y);
      for (const b of [...game.bodies]) {
        if (b.isStatic || b.meta.removed) continue;
        const dx = b.position.x - x;
        const dy = b.position.y - y;
        const d = Math.hypot(dx, dy);
        if (d >= radius) continue;
        const k = 1 - d / radius;
        const ux = d > 1 ? dx / d : 0;
        const uy = d > 1 ? dy / d : -1;
        Sleeping.set(b, false);
        unpin(b);
        Body.setVelocity(b, { x: b.velocity.x + ux * power * k, y: b.velocity.y + (uy - 0.3) * power * k });
        if (b.meta.kind !== 'shiba') damage(b, power * (0.25 + k));
      }
    }
  }

  function finish(won) {
    game.state = won ? 'won' : 'lost';
    game.spareShibas = won ? game.queue.length + (game.current ? 1 : 0) : 0;
    if (won) game.score += game.spareShibas * 1000;
    game.stars = won ? clamp(1 + game.spareShibas, 1, 3) : 0;
    emit(won ? 'win' : 'lose');
  }

  function decayEffects() {
    for (const e of game.effects) e.t += 1;
    game.effects = game.effects.filter((e) => e.t < 70);
  }

  game.drainEvents = () => game.events.splice(0, game.events.length);

  return game;
}
