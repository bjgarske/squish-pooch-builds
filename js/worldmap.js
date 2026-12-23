// The world map: which worlds and level stops are open, where everything sits,
// and the map drawn as SVG text. No DOM here, so tests can check it; main.js
// puts the SVG on screen and drives the cart.
//
// Each world is one set of levels (set 1 = levels coded 1a..1z). Colors and
// names come from data/worlds.json.

import { codeSet, passed } from './stars.js';

export const MAP_W = 1000;
export const MAP_H = 560;

const DEFAULT_LOOK = { land: '#8ee07a', edge: '#5fae4c', road: '#ffe9b8', deco: 'trees', ground: {} };

// ------------------------------------------------------------------ worlds

// Every world, in set order: the ones in worlds.json, plus a plain one for
// any set that has levels but no entry there.
export function worldList(data) {
  const listed = Array.isArray(data.worlds?.worlds) ? data.worlds.worlds : [];
  const bySet = new Map();
  for (const w of listed) bySet.set(w.set, { ...DEFAULT_LOOK, ...w, ground: { ...(w.ground ?? {}) } });
  for (const lv of data.levels ?? []) {
    const s = codeSet(lv.id);
    if (!bySet.has(s)) bySet.set(s, { ...DEFAULT_LOOK, set: s, name: `World ${s}` });
  }
  return [...bySet.values()].sort((a, b) => a.set - b.set);
}

// All the stars got so far, on every level.
export function totalStars(data, stars) {
  return data.levels.reduce((n, lv) => n + (stars[lv.id] ?? 0), 0);
}

// Which worlds are open, one true/false per world from worldList().
// With locking on, the first world is always open. A world with "starsToOpen"
// in worlds.json opens once that many stars are got in all (Benton, Dec 22:
// 50 for Bouncy Hills, 100 for Slippy Ice). A world without it opens when the
// last level of the world before it is beaten. A world where a level already
// has stars always stays open, so a beaten level is never locked again.
function worldsOpen(data, stars, lock, worlds) {
  const total = totalStars(data, stars);
  const setOf = (lv) => codeSet(lv.id);
  return worlds.map((w, k) => {
    if (!lock || k === 0) return true;
    if (data.levels.some((lv) => setOf(lv) === w.set && passed(stars, lv.id))) return true;
    if (Number.isInteger(w.starsToOpen)) return total >= w.starsToOpen;
    const before = data.levels.filter((lv) => setOf(lv) === worlds[k - 1].set);
    return before.length > 0 && passed(stars, before.at(-1).id);
  });
}

// Which levels can be played, one true/false per level in list order. Inside
// an open world a level opens once the level before it in that world is beaten
// (the first one straight away). A level that has stars stays open.
export function levelsOpen(data, stars, lock = true) {
  const worlds = worldList(data);
  const wOpen = worldsOpen(data, stars, lock, worlds);
  const openSet = new Set(worlds.filter((_, k) => wOpen[k]).map((w) => w.set));
  return data.levels.map((lv, i) => {
    if (!lock || passed(stars, lv.id)) return true;
    const set = codeSet(lv.id);
    if (!openSet.has(set)) return false;
    let j = i - 1;
    while (j >= 0 && codeSet(data.levels[j].id) !== set) j -= 1;
    return j < 0 || passed(stars, data.levels[j].id);
  });
}

// For each world: its levels (their places in the full list), whether it can
// be entered, stars got, how many stars in all it needs (if it opens by stars)
// and whether it has no levels yet.
export function worldStates(data, stars, lock = true) {
  const worlds = worldList(data);
  const wOpen = worldsOpen(data, stars, lock, worlds);
  const open = levelsOpen(data, stars, lock);
  const total = totalStars(data, stars);
  return worlds.map((w, k) => {
    const levels = [];
    data.levels.forEach((lv, i) => { if (codeSet(lv.id) === w.set) levels.push(i); });
    const got = levels.reduce((n, i) => n + (stars[data.levels[i].id] ?? 0), 0);
    const beaten = levels.filter((i) => (stars[data.levels[i].id] ?? 0) > 0).length;
    return {
      world: w,
      levels,
      open: levels.length > 0 && wOpen[k],
      comingSoon: levels.length === 0,
      stars: got,
      maxStars: levels.length * 3,
      beaten,
      needStars: k > 0 && Number.isInteger(w.starsToOpen) ? w.starsToOpen : null,
      totalStars: total,
      levelOpen: levels.map((i) => open[i]),
      starsByLevel: levels.map((i) => stars[data.levels[i].id] ?? 0),
    };
  });
}

// Pups the player hasn't found yet: a pup with "opensWith": N in shibas.json
// joins when world N opens (Daifuku with Bouncy Hills). Until then its
// "standIn" plays in its place.
export function lockedPups(data, stars, lock = true) {
  const states = worldStates(data, stars, lock);
  return Object.entries(data.shibas ?? {})
    .filter(([, s]) => Number.isInteger(s.opensWith) && !states.some((st) => st.world.set === s.opensWith && st.open))
    .map(([id]) => id);
}

// Pups that join with world `set` (shown a hello the first time you play there).
export function pupsJoiningWith(data, set) {
  return Object.entries(data.shibas ?? {}).filter(([, s]) => s.opensWith === set).map(([id]) => id);
}

// Is level i the last level of its world? Beating it ends the world, so the
// game goes back to the map to show the road to the next world.
export function lastInWorld(levels, i) {
  const set = codeSet(levels[i].id);
  return !levels.slice(i + 1).some((lv) => codeSet(lv.id) === set);
}

// Worlds that are open now but weren't open when the island map last showed
// them (seen: set numbers). The first world never counts as new.
export function newlyOpenWorlds(states, seen) {
  const fresh = new Set();
  states.forEach((st, k) => { if (k > 0 && st.open && !seen.has(st.world.set)) fresh.add(k); });
  return fresh;
}

// "2-3": world 2, its third level. What a level is called on the map and while
// playing (the code, like "2c", stays hidden).
export function levelLabel(levels, i) {
  const set = codeSet(levels[i].id);
  let n = 0;
  for (let j = 0; j <= i; j++) if (codeSet(levels[j].id) === set) n += 1;
  return `${set}-${n}`;
}

// How a level's sky, far hills and ground look: game.json colors, changed by
// its world's "ground" in worlds.json.
export function groundLook(data, levelId) {
  const g = data.game ?? {};
  const base = { skyTop: g.skyTop, skyBottom: g.skyBottom, hills: g.hills, ground: g.ground, dirt: g.dirt, hillScale: 1 };
  const w = worldList(data).find((x) => x.set === codeSet(levelId));
  const look = { ...base };
  for (const [k, v] of Object.entries(w?.ground ?? {})) if (v !== '' && v !== undefined) look[k] = v;
  look.snow = !!w?.snow; // Slippy Ice: snowflakes and snowy ground
  return look;
}

// ------------------------------------------------------------------ shapes

// A tiny seeded random, so the map looks the same every time.
function rng(seed) {
  let s = (seed * 9301 + 49297) % 233280 || 1;
  return () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
}

// Smooth curve through points (Catmull-Rom), as many little steps.
export function smoothPath(pts, steps = 12, closed = false) {
  const out = [];
  const n = pts.length;
  if (n < 2) return pts.map((p) => ({ ...p }));
  const at = (k) => (closed ? pts[(k + n) % n] : pts[Math.max(0, Math.min(n - 1, k))]);
  const segs = closed ? n : n - 1;
  for (let k = 0; k < segs; k++) {
    const p0 = at(k - 1), p1 = at(k), p2 = at(k + 1), p3 = at(k + 2);
    for (let s = 0; s < steps; s++) {
      const t = s / steps, t2 = t * t, t3 = t2 * t;
      out.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  if (!closed) out.push({ ...pts[n - 1] });
  return out;
}

// Distance along a list of points, from the first to each.
export function lengths(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  return cum;
}

// Where the cart is (x, y, and which way it faces) at distance d along pts.
export function pointAt(pts, cum, d) {
  if (d <= 0) return { ...pts[0], dir: Math.sign(pts[1]?.x - pts[0].x) || 1 };
  const last = pts.length - 1;
  if (d >= cum[last]) return { ...pts[last], dir: Math.sign(pts[last].x - pts[last - 1]?.x) || 1 };
  let lo = 0, hi = last;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= d) lo = mid; else hi = mid; }
  const t = (d - cum[lo]) / (cum[hi] - cum[lo] || 1);
  const a = pts[lo], b = pts[hi];
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, dir: Math.sign(b.x - a.x) || 1 };
}

// A wobbly island outline around (cx, cy).
function blob(cx, cy, rx, ry, seed, bumps = 14) {
  const r = rng(seed);
  const pts = [];
  for (let k = 0; k < bumps; k++) {
    const a = (k / bumps) * Math.PI * 2;
    const w = 0.9 + r() * 0.16;
    pts.push({ x: cx + Math.cos(a) * rx * w, y: cy + Math.sin(a) * ry * w });
  }
  return smoothPath(pts, 6, true);
}

const fmt = (n) => Math.round(n * 10) / 10;
const pathD = (pts, close = false) => `M${pts.map((p) => `${fmt(p.x)} ${fmt(p.y)}`).join('L')}${close ? 'Z' : ''}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ------------------------------------------------------------------ layouts

// Islands for the worlds, left to right, bobbing up and down, with the road
// joining them. route: the road's points; stopAt[k]: where world k sits on it.
export function overworldLayout(count) {
  const n = Math.max(1, count);
  const islands = [];
  const r = Math.min(150, 400 / n);
  for (let k = 0; k < n; k++) {
    islands.push({ x: MAP_W * (k + 0.5) / n, y: k % 2 ? 250 : 330, r });
  }
  const anchors = [];
  const stopIdx = [];
  islands.forEach((p, k) => {
    if (k > 0) {
      const q = islands[k - 1];
      anchors.push({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 + (k % 2 ? 60 : -60) });
    }
    stopIdx.push(anchors.length);
    anchors.push({ x: p.x, y: p.y + r * 0.35 });
  });
  return withRoute(islands, anchors, stopIdx);
}

// Level stops inside one world: a road that snakes left and right in rows of
// up to 9, with a round turn at the end of each row.
export function worldLayout(count, perRow = 9) {
  const rows = Math.max(1, Math.ceil(count / perRow));
  const top = 175, bottom = 465;
  const rowY = (r) => (rows === 1 ? (top + bottom) / 2 : top + ((bottom - top) * r) / (rows - 1));
  const x0 = 120, x1 = 880;
  const gap = (x1 - x0) / (perRow - 1);
  const inRow0 = Math.min(count, perRow);
  const shift = rows === 1 ? ((perRow - inRow0) * gap) / 2 : 0; // center a short single row
  const stops = [];
  for (let k = 0; k < count; k++) {
    const row = Math.floor(k / perRow);
    const col = k % perRow;
    const x = row % 2 === 0 ? x0 + shift + col * gap : x1 - col * gap;
    stops.push({ x, y: rowY(row) + Math.sin(k * 1.7) * 16 });
  }
  const anchors = [];
  const stopIdx = [];
  stops.forEach((p, k) => {
    if (k > 0 && k % perRow === 0) {
      const q = stops[k - 1];
      const right = Math.floor(k / perRow) % 2 === 1;
      anchors.push({ x: right ? x1 + 70 : x0 - 70, y: (p.y + q.y) / 2 });
    }
    stopIdx.push(anchors.length);
    anchors.push(p);
  });
  // A little road in from the left edge, where the cart starts.
  const start = { x: stops[0] ? stops[0].x - 85 : 60, y: (stops[0]?.y ?? 320) + 40 };
  return withRoute(stops, [start, ...anchors], stopIdx.map((i) => i + 1));
}

function withRoute(spots, anchors, anchorIdx) {
  const steps = 10;
  const route = smoothPath(anchors, steps);
  return { spots, route, cum: lengths(route), stopAt: anchorIdx.map((i) => i * steps) };
}

// ------------------------------------------------------------------ drawing

function sea(look) {
  const r = rng(7);
  let waves = '';
  for (let k = 0; k < 22; k++) {
    const x = r() * MAP_W, y = r() * MAP_H;
    waves += `<path class="wave" style="animation-delay:-${fmt(r() * 3)}s" d="M${fmt(x)} ${fmt(y)}q8 -7 16 0t16 0" />`;
  }
  return `<rect x="-400" y="-400" width="${MAP_W + 800}" height="${MAP_H + 800}" fill="${esc(look.sea)}"/>`
    + `<g fill="none" stroke="${esc(look.seaLight)}" stroke-width="4" stroke-linecap="round">${waves}</g>`;
}

function clouds() {
  let s = '<g class="clouds" pointer-events="none" opacity="0.8">';
  for (const [x, y, sc, d] of [[120, 70, 1, 0], [600, 40, 1.3, -14], [880, 120, 0.9, -27]]) {
    s += `<g class="cloud" style="animation-delay:${d}s"><g transform="translate(${x} ${y}) scale(${sc})" fill="#fff" opacity="0.9">`
      + '<ellipse cx="0" cy="0" rx="38" ry="24"/><ellipse cx="34" cy="-12" rx="30" ry="26"/><ellipse cx="64" cy="2" rx="30" ry="20"/></g></g>';
  }
  return `${s}</g>`;
}

function island(pts, w) {
  const d = pathD(pts, true);
  return `<g class="island">`
    + `<path d="${d}" transform="translate(0 22)" fill="${esc(w.edge)}" stroke="#fff" stroke-opacity="0.55" stroke-width="10"/>`
    + `<path d="${d}" transform="translate(0 22)" fill="${esc(w.edge)}"/>`
    + `<path d="${d}" fill="${esc(w.land)}"/>`
    + `<path d="${d}" fill="none" stroke="#fff" stroke-opacity="0.35" stroke-width="5" transform="translate(-3 -4)"/>`
    + '</g>';
}

// One decoration: a round tree, a rolling hill, an ice spike or a flower.
function decoShape(kind, x, y, s, r) {
  const X = fmt(x), Y = fmt(y);
  if (kind === 'trees') {
    if (r < 0.3) {
      return `<g transform="translate(${X} ${Y}) scale(${fmt(s)})"><circle r="5" fill="#fff"/><circle r="2.5" fill="#ffd23f"/></g>`;
    }
    return `<g transform="translate(${X} ${Y}) scale(${fmt(s)})"><ellipse cy="4" rx="16" ry="6" fill="#000" opacity="0.12"/>`
      + '<rect x="-3.5" y="-8" width="7" height="12" rx="3" fill="#a0673a"/>'
      + '<circle cy="-18" r="15" fill="#3fa34d"/><circle cx="-5" cy="-23" r="7" fill="#7fd36e"/></g>';
  }
  if (kind === 'hills') {
    const c = r < 0.5 ? '#9bd25a' : '#7cc24a';
    return `<g transform="translate(${X} ${Y}) scale(${fmt(s)})"><path d="M-30 6Q-15 -34 0 -34T30 6Z" fill="${c}"/>`
      + '<path d="M-16 -18Q-6 -30 6 -28" fill="none" stroke="#fff" stroke-opacity="0.5" stroke-width="4" stroke-linecap="round"/></g>';
  }
  if (kind === 'ice') {
    if (r < 0.35) {
      return `<g transform="translate(${X} ${Y}) scale(${fmt(s)})"><circle cy="-6" r="11" fill="#fff" stroke="#bfe3f5" stroke-width="2"/>`
        + '<circle cy="-24" r="8" fill="#fff" stroke="#bfe3f5" stroke-width="2"/><circle cx="-3" cy="-26" r="1.5" fill="#4a2c1d"/>'
        + '<circle cx="3" cy="-26" r="1.5" fill="#4a2c1d"/><path d="M0 -23l6 2l-6 1z" fill="#ff9f43"/></g>';
    }
    return `<g transform="translate(${X} ${Y}) scale(${fmt(s)})"><path d="M-14 4L-4 -30L4 4Z" fill="#a8dcf5"/>`
      + '<path d="M0 4L10 -20L18 4Z" fill="#cdeefd"/><path d="M-6 -16L-4 -30L-2 -16" fill="#fff"/></g>';
  }
  return '';
}

function decorations(kind, outline, avoid, seed, count, box) {
  const r = rng(seed);
  const placed = [];
  const inside = (x, y) => {
    // point in polygon
    let c = false;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
      const a = outline[i], b = outline[j];
      if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  for (let tries = 0; tries < count * 12 && placed.length < count; tries++) {
    const x = box.x0 + r() * (box.x1 - box.x0);
    const y = box.y0 + r() * (box.y1 - box.y0);
    if (!inside(x, y + 10) || !inside(x, y - 25)) continue;
    if (avoid.some((p) => Math.hypot(p.x - x, p.y - y) < (p.r ?? 42))) continue;
    if (placed.some((p) => Math.hypot(p.x - x, p.y - y) < 34)) continue;
    placed.push({ x, y, s: 0.8 + r() * 0.5, k: r() });
  }
  placed.sort((a, b) => a.y - b.y);
  return placed.map((p) => decoShape(kind, p.x, p.y, p.s, p.k)).join('');
}

function road(pts, w, from, to, dotted, grow = false) {
  if (to <= from) return '';
  const part = pts.slice(from, to + 1);
  const d = pathD(part);
  if (grow) {
    // pathLength="1" lets the stylesheet draw it from start to end.
    return `<path class="grow" pathLength="1" d="${d}" fill="none" stroke="${esc(w.edge)}" stroke-width="34" stroke-linecap="round" stroke-linejoin="round" transform="translate(0 4)"/>`
      + `<path class="grow" pathLength="1" d="${d}" fill="none" stroke="${esc(w.road)}" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>`
      + `<path class="grow-dash" d="${d}" fill="none" stroke="${esc(w.edge)}" stroke-opacity="0.45" stroke-width="4" stroke-linecap="round" stroke-dasharray="10 14"/>`;
  }
  if (dotted) {
    return `<path d="${d}" fill="none" stroke="#fff" stroke-opacity="0.65" stroke-width="7" stroke-linecap="round" stroke-dasharray="1 16"/>`;
  }
  return `<path d="${d}" fill="none" stroke="${esc(w.edge)}" stroke-width="34" stroke-linecap="round" stroke-linejoin="round" transform="translate(0 4)"/>`
    + `<path d="${d}" fill="none" stroke="${esc(w.road)}" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>`
    + `<path d="${d}" fill="none" stroke="${esc(w.edge)}" stroke-opacity="0.45" stroke-width="4" stroke-linecap="round" stroke-dasharray="10 14"/>`;
}

// The pup in its cart, driving to the right: a rounded nose with a headlight
// in front, the pup looking ahead with a paw on the wheel, a flag streaming
// out behind, and puffs from the back while it drives. main.js flips it to
// face left and moves it.
export function cartSvg() {
  const wheel = (x) => `<g class="wheel" transform="translate(${x} 0)"><g class="spin"><circle r="9.5" fill="#4a3b4f"/>`
    + '<circle r="4" fill="#ffd23f"/><path d="M-8 0H8M0 -8V8" stroke="#6d5a73" stroke-width="2"/></g></g>';
  return '<g id="cart" class="cart"><g class="cart-bob">'
    + '<ellipse cy="7" rx="34" ry="7" fill="#000" opacity="0.18"/>'
    // puffs behind (shown while driving)
    + '<g class="puffs" fill="#fff"><circle class="puff" cx="-40" cy="-8" r="5"/><circle class="puff p2" cx="-40" cy="-8" r="4"/></g>'
    // flag streaming backwards
    + '<path d="M-24 -24V-56" stroke="#8b5a2b" stroke-width="3" stroke-linecap="round"/>'
    + '<path class="cart-flag" d="M-24 -56L-44 -50L-24 -43Z" fill="#ffd23f"/>'
    // pup, side view, looking ahead
    + '<g class="pup-head" transform="translate(-2 -38)">'
    + '<path d="M-12 -8L-9 -27L0 -13Z" fill="#e0893a"/><path d="M-9.5 -10L-8 -21L-3 -13Z" fill="#ffd9b8"/>'
    + '<circle r="15" fill="#f2a65a"/>'
    + '<ellipse cx="13" cy="4" rx="10" ry="7.5" fill="#fff4e6"/>'
    + '<ellipse cx="21" cy="1.5" rx="3.4" ry="2.8" fill="#4a2c1d"/>'
    + '<circle cx="6" cy="-4" r="2.6" fill="#4a2c1d"/><circle cx="6.8" cy="-4.8" r="0.9" fill="#fff"/>'
    + '<path d="M12 9q4 3 8 0" fill="none" stroke="#4a2c1d" stroke-width="1.5" stroke-linecap="round"/>'
    + '<ellipse cx="4" cy="5" rx="3.5" ry="2.2" fill="#ff8fa3" opacity="0.7"/></g>'
    // windshield and steering wheel in front of the pup
    + '<path d="M16 -24L21 -44L25 -44L22 -24Z" fill="#bfefff" stroke="#7cc8e8" stroke-width="1.5"/>'
    + '<path d="M10 -27L16 -34" stroke="#4a3b4f" stroke-width="3" stroke-linecap="round"/>'
    + '<circle cx="13" cy="-30" r="3.5" fill="#f2a65a"/>'
    // body: tall at the back, a rounded nose in front
    + '<path d="M-32 -26H14Q24 -26 30 -18Q36 -12 36 -6V-2Q36 2 32 2H-28Q-32 2 -32 -2Z" fill="#ff6b6b"/>'
    + '<path d="M-32 -10H36V-2Q36 2 32 2H-28Q-32 2 -32 -2Z" fill="#e04848"/>'
    + '<rect x="-27" y="-22" width="22" height="6" rx="3" fill="#fff" opacity="0.45"/>'
    + '<circle cx="31" cy="-14" r="4.5" fill="#fff59d" stroke="#e0a800" stroke-width="1.5"/>'
    + '<path d="M37 -14l8 -3M37 -14l8 3" stroke="#fff59d" stroke-width="2" stroke-linecap="round" opacity="0.8"/>'
    + '<rect x="-35" y="-8" width="5" height="6" rx="2" fill="#8a8a8a"/>'
    + wheel(-18) + wheel(20)
    + '</g></g>';
}

function sign(x, y, text, fill = '#fff8ee', color = '#4a2c1d', size = 24) {
  const w = Math.max(60, text.length * size * 0.56 + 28);
  return `<g transform="translate(${fmt(x)} ${fmt(y)})"><rect x="${fmt(-w / 2)}" y="-17" width="${fmt(w)}" height="38" rx="19" fill="#c9a98c"/>`
    + `<rect x="${fmt(-w / 2)}" y="-21" width="${fmt(w)}" height="38" rx="19" fill="${fill}"/>`
    + `<text y="7" text-anchor="middle" font-size="${size}" font-weight="bold" fill="${color}">${esc(text)}</text></g>`;
}

function lockBadge(x, y, s = 1) {
  return `<g transform="translate(${fmt(x)} ${fmt(y)}) scale(${s})"><path d="M-9 -4V-11a9 9 0 0 1 18 0V-4" fill="none" stroke="#7a6a5a" stroke-width="5"/>`
    + '<rect x="-14" y="-5" width="28" height="22" rx="6" fill="#ffd23f" stroke="#c9a400" stroke-width="2"/><circle cy="5" r="3.5" fill="#7a6a5a"/></g>';
}

const SEA = (data) => ({ sea: data.worlds?.sea ?? '#4fc3f7', seaLight: data.worlds?.seaLight ?? '#8fe0ff' });

// The big map: one island per world. states from worldStates().
// fresh: places in states of worlds that just opened: the road to each
// builds itself across the sea and its lock pops off.
export function overworldSvg(data, states, { fresh = new Set() } = {}) {
  const lay = overworldLayout(states.length);
  let s = `<svg class="map-svg" viewBox="0 0 ${MAP_W} ${MAP_H}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" font-family="Trebuchet MS, Nunito, sans-serif">`;
  s += sea(SEA(data));
  // Islands first (the road crosses the sea between them), then the roads,
  // then each island's trees, hills and ice on top, so a road runs behind
  // them instead of over them (Benton, Dec 22: the road to Slippy Ice looked
  // broken where its edge lay over the hills). Each island is two groups (land,
  // then its top layer), both popping and wiggling together.
  const isleGroup = (k, st, inner) => {
    const p = lay.spots[k];
    return `<g class="world-isle${st.open ? ' open' : ' locked'}${st.comingSoon ? ' soon' : ''}${fresh.has(k) ? ' fresh' : ''}" data-world="${k}">`
      + `<g class="isle-pop" style="transform-origin:${fmt(p.x)}px ${fmt(p.y)}px">${inner}</g></g>`;
  };
  states.forEach((st, k) => {
    const p = lay.spots[k];
    s += isleGroup(k, st, island(blob(p.x, p.y, p.r, p.r * 0.72, st.world.set * 31 + 5), st.world));
  });
  // Roads between neighbouring islands: solid once the next world is open.
  for (let k = 1; k < states.length; k++) {
    const solid = states[k].open;
    if (fresh.has(k)) {
      // Dotted road underneath, the new road drawing itself over it.
      s += `<g class="map-road" pointer-events="none">${road(lay.route, states[k - 1].world, lay.stopAt[k - 1], lay.stopAt[k], true)}</g>`;
      s += `<g class="map-road new-road" pointer-events="none">${road(lay.route, states[k - 1].world, lay.stopAt[k - 1], lay.stopAt[k], false, true)}</g>`;
    } else {
      s += `<g class="map-road" pointer-events="none">${road(lay.route, states[k - 1].world, lay.stopAt[k - 1], lay.stopAt[k], !solid)}</g>`;
    }
  }
  states.forEach((st, k) => {
    const p = lay.spots[k];
    const w = st.world;
    const outline = blob(p.x, p.y, p.r, p.r * 0.72, w.set * 31 + 5);
    let top = decorations(w.deco, outline, [{ x: p.x, y: p.y + p.r * 0.35, r: 46 }], w.set * 13 + 1, 6, { x0: p.x - p.r, x1: p.x + p.r, y0: p.y - p.r, y1: p.y + p.r });
    top += `<circle class="isle-hit" cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="${fmt(p.r)}" fill="transparent"/>`;
    if (!st.open && !st.comingSoon) top += lockBadge(p.x, p.y - 10, 1.6);
    if (fresh.has(k)) {
      top += `<g class="unlock" style="transform-origin:${fmt(p.x)}px ${fmt(p.y - 10)}px">${lockBadge(p.x, p.y - 10, 1.6)}</g>`;
      let sparks = '';
      for (let j = 0; j < 10; j++) {
        const a = (j / 10) * Math.PI * 2;
        sparks += `<circle class="spark" cx="${fmt(p.x)}" cy="${fmt(p.y - 10)}" r="6" fill="${j % 2 ? '#ffd23f' : '#ff6b9a'}" style="--dx:${fmt(Math.cos(a) * 90)}px;--dy:${fmt(Math.sin(a) * 70)}px"/>`;
      }
      top += `<g class="sparks">${sparks}</g>`;
    }
    s += isleGroup(k, st, top);
  });
  // Name signs and progress.
  states.forEach((st, k) => {
    const p = lay.spots[k];
    s += `<g pointer-events="none">${sign(p.x, p.y + p.r * 0.72 + 44, st.world.name ?? `World ${st.world.set}`)}`;
    const top = p.y - p.r * 0.72 - 12;
    if (st.comingSoon) {
      s += sign(p.x, p.y - p.r * 0.2, 'Coming soon!', '#ffd23f', '#4a2c1d', 20);
      if (st.needStars !== null) s += sign(p.x, top, `${st.needStars} ★ to open`, '#e9dccb', '#7a5a3a', 18);
    } else if (!st.open && st.needStars !== null) {
      // Locked by stars: how many are needed, and how many are got.
      s += sign(p.x, top, `★ ${Math.min(st.totalStars, st.needStars)} / ${st.needStars} to open`, '#e9dccb', '#7a5a3a', 18);
    } else s += sign(p.x, top, `★ ${st.stars} / ${st.maxStars}`, '#fff59d', '#c2621d', 18);
    s += '</g>';
  });
  s += clouds();
  const total = states[0]?.totalStars ?? 0;
  s += `<g pointer-events="none">${sign(MAP_W / 2, 44, `★ ${total}`, '#fff59d', '#c2621d', 26)}</g>`;
  s += `<g id="cart-layer">${cartSvg()}</g></svg>`;
  return { svg: s, layout: lay };
}

// One world: its island, the road and a stop for each level.
// states: this world's entry from worldStates(); labels: what each stop says;
// fresh: level places that just opened (their stop flips up).
export function worldSvg(data, st, { fresh = new Set() } = {}) {
  const w = st.world;
  const lay = worldLayout(st.levels.length);
  const outline = blob(MAP_W / 2, 320, 470, 235, w.set * 17 + 3, 18);
  let s = `<svg class="map-svg" viewBox="0 0 ${MAP_W} ${MAP_H}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" font-family="Trebuchet MS, Nunito, sans-serif">`;
  s += sea(SEA(data));
  s += island(outline, w);
  const avoid = [...lay.route.filter((_, i) => i % 3 === 0).map((p) => ({ ...p, r: 36 })), ...lay.spots.map((p) => ({ ...p, r: 50 }))];
  s += decorations(w.deco, outline, avoid, w.set * 7 + 2, 26, { x0: 40, x1: 960, y0: 100, y1: 540 });
  // The road: solid up to the newest open stop, dotted after it.
  let lastOpen = -1;
  st.levelOpen.forEach((o, k) => { if (o) lastOpen = k; });
  const solidTo = lastOpen >= 0 ? lay.stopAt[lastOpen] : 0;
  s += `<g pointer-events="none">${road(lay.route, w, 0, solidTo, false)}${road(lay.route, w, solidTo, lay.route.length - 1, true)}</g>`;
  // Stops.
  st.levels.forEach((li, k) => {
    const p = lay.spots[k];
    const lv = data.levels[li];
    const got = st.starsByLevel?.[k] ?? 0;
    const open = st.levelOpen[k];
    const next = open && got === 0;
    const cls = ['stop', open ? 'open' : 'locked', got ? 'done' : '', next ? 'next' : '', fresh.has(li) ? 'fresh' : ''].filter(Boolean).join(' ');
    s += `<g class="${cls}" data-stop="${k}" transform="translate(${fmt(p.x)} ${fmt(p.y)})">`
      + `<g class="stop-pop" style="animation-delay:${fmt(k * 0.04)}s">`
      + '<ellipse cy="10" rx="30" ry="10" fill="#000" opacity="0.15"/>'
      + `<circle cy="6" r="26" fill="${open ? (got ? '#d9a400' : '#c2185b') : '#9e9e9e'}"/>`
      + `<circle r="26" fill="${open ? (got ? '#ffd23f' : '#ff6b9a') : '#cfcfcf'}"/>`
      + '<ellipse cx="-8" cy="-11" rx="9" ry="5" fill="#fff" opacity="0.5"/>'
      + `<text y="9" text-anchor="middle" font-size="24" font-weight="bold" fill="${open ? '#fff' : '#8a8a8a'}" stroke="${open ? (got ? '#b38600' : '#c2185b') : 'none'}" stroke-width="1">${k + 1}</text>`;
    if (got) s += `<text y="48" text-anchor="middle" font-size="16" fill="#ffb703" stroke="#8a5a00" stroke-width="0.6">${'★'.repeat(got)}${'☆'.repeat(3 - got)}</text>`;
    if (next) s += '<g class="flag"><path d="M14 -22V-62" stroke="#8b5a2b" stroke-width="4" stroke-linecap="round"/><path class="flag-cloth" d="M14 -62L42 -53L14 -44Z" fill="#ffd23f"/></g>';
    if (!open) s += lockBadge(0, -2, 0.8).replace('<g ', '<g opacity="0.85" ');
    s += `<title>${esc(lv.name ?? '')}</title><circle class="stop-hit" r="36" fill="transparent"/></g></g>`;
  });
  if (st.levels.length < 26 && st.levels.length > 0) {
    const end = lay.route[lay.route.length - 1];
    s += `<g pointer-events="none">${sign(Math.min(MAP_W - 90, end.x + 90), end.y - 50, 'More soon!', '#fff59d', '#c2621d', 18)}</g>`;
  }
  s += clouds();
  s += sign(MAP_W / 2, 52, w.name ?? `World ${w.set}`, '#fff8ee', '#e8873a', 30);
  s += `<g id="cart-layer">${cartSvg()}</g></svg>`;
  return { svg: s, layout: lay };
}
