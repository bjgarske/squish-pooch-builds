// Squish Pooch game core: physics, rules and scoring. No DOM in here, so the
// same code runs in the browser and in the Node tests.
//
// createGame(Matter, data, levelIndex) -> game object. Call game.step() 60
// times a second. Drawing and sound live in render.js / sound.js and read
// game.bodies, game.effects and game.drainEvents().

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

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Per-step gravity increment, matching Matter's integrator at a fixed step.
export const GRAVITY_PER_STEP = GRAVITY * GRAVITY_SCALE * STEP_MS * STEP_MS;

export function createGame(Matter, data, levelIndex, opts = {}) {
  const { Engine, Bodies, Body, Composite, Events, Sleeping } = Matter;
  const level = data.levels[levelIndex];
  if (!level) throw new Error(`No level ${levelIndex}`);
  const cfg = data.game;
  const maxPull = cfg.maxPull ?? 140;
  const power = cfg.launchPower ?? 0.15;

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
    queue: [...level.shibas], // shiba type ids still waiting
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
  };

  const emit = (type, x = 0, y = 0, extra = {}) => game.events.push({ type, x, y, ...extra });

  // --- build the level -----------------------------------------------------
  const ground = Bodies.rectangle(WORLD_W / 2, GROUND_Y + 200, WORLD_W * 3, 400, {
    isStatic: true, friction: 0.9, label: 'ground',
  });
  ground.meta = { kind: 'ground' };
  Composite.add(world, ground);

  function addBody(body, meta) {
    body.meta = { squish: 0, squishAngle: 0, ...meta };
    Composite.add(world, body);
    game.bodies.push(body);
    return body;
  }

  for (const b of level.blocks ?? []) {
    const mat = data.materials[b.material];
    const common = {
      density: mat.density, friction: mat.friction, restitution: mat.restitution,
      isStatic: !!b.static, angle: ((b.angle ?? 0) * Math.PI) / 180, label: 'block',
      sleepThreshold: 30,
    };
    let body;
    if (b.shape === 'round') {
      body = Bodies.circle(b.x, GROUND_Y - (b.up ?? 0) - b.r, b.r, common);
    } else {
      body = Bodies.rectangle(b.x, GROUND_Y - (b.up ?? 0) - b.h / 2, b.w, b.h, common);
    }
    addBody(body, {
      kind: 'block', material: b.material, shape: b.shape ?? 'box', w: b.w, h: b.h, r: b.r,
      hp: mat.strength > 0 && !b.static ? mat.strength : Infinity, maxHp: mat.strength,
    });
  }

  for (const t of level.targets ?? []) {
    const def = data.targets[t.type];
    const body = Bodies.circle(t.x, GROUND_Y - (t.up ?? 0) - def.radius, def.radius, {
      density: def.density, friction: 0.6, restitution: 0.2, label: 'target', sleepThreshold: 30,
    });
    addBody(body, { kind: 'target', type: t.type, r: def.radius, hp: def.toughness, maxHp: def.toughness });
  }

  game.targetsLeft = () => game.bodies.filter((b) => b.meta.kind === 'target').length;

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

  function remove(body, why) {
    if (body.meta.removed) return;
    body.meta.removed = true;
    Composite.remove(world, body);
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
      game.score += 50;
      game.effects.push({ kind: 'puff', x, y, t: 0, color: data.materials[body.meta.material].color, seed: game.steps });
      emit('break', x, y);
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

  // Tap during flight: Goma splits in three, Daifuku puffs up.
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
      Body.scale(lead, 1.9, 1.9);
      lead.meta.r *= 1.9;
      lead.meta.squish = 0.3;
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
    Engine.update(engine, STEP_MS);
    game.steps += 1;

    for (const b of [...game.bodies]) {
      if (b.position.y > KILL_Y || b.position.x < -400 || b.position.x > WORLD_W + 400) remove(b, 'fell');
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
