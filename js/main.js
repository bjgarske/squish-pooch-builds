// Browser side: screens, touch input, the game loop and sounds.
/* global Matter */
import { loadData, checkData } from './data.js';
import { createGame, LAUNCHER, STEP_MS } from './game.js';
import { createRenderer } from './render.js';
import { createSound } from './sound.js';
import { readStars, starsToSave, codeSet, passed, SKIPPED } from './stars.js';
import { playerTag } from './player.js';
import { worldStates, levelsOpen, lockedPups, pupsJoiningWith, overworldSvg, worldSvg, levelLabel, pointAt, lastInWorld, newlyOpenWorlds, MAP_W, MAP_H } from './worldmap.js';
import { createAttemptCounter, resultButtons, resultFeedbackRow, afterThumb, sendFeedback, playSeconds } from './feedback.js';

const $ = (sel) => document.querySelector(sel);
const STORE = 'squish-pooch-stars';
const SEEN = 'squish-pooch-seen-open'; // level codes already shown open on the map
const SEEN_WORLDS = 'squish-pooch-seen-worlds'; // worlds already shown open on the island map
const MET = 'squish-pooch-met-pups'; // new pups that have already said hello

// Saved stars. Some browsers (private windows, sandboxed web pages) block
// storage, so the game keeps playing without saving instead of stopping.
// Stars are kept by level code, so they stay with a level when levels move.
function saveStars(stars) {
  try { localStorage.setItem(STORE, JSON.stringify(starsToSave(stars))); } catch { /* not saved here */ }
}
function loadStars() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch { return {}; }
  const { stars, moved } = readStars(saved);
  if (moved) saveStars(stars); // an old save, kept by level number: store it the new way
  return stars;
}

function show(id) {
  for (const el of document.querySelectorAll('.screen')) el.hidden = el.id !== id;
}

function showError(lines) {
  $('#error-list').innerHTML = '';
  for (const line of lines) {
    const li = document.createElement('li');
    li.textContent = line;
    $('#error-list').append(li);
  }
  show('error');
}

async function start() {
  let data;
  try {
    data = await loadData(async (name) => {
      const res = await fetch(`data/${name}.json`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      try { return await res.json(); } catch (e) { throw new Error(`it is not valid JSON (${e.message})`); }
    });
  } catch (err) {
    showError([err.message]);
    return;
  }
  const problems = checkData(data);
  if (problems.length) {
    showError(problems);
    return;
  }

  document.title = data.game.title;
  $('#title-text').textContent = data.game.title;
  $('#subtitle-text').textContent = data.game.subtitle ?? '';
  $('#version-text').textContent = data.game.version ? `Version ${data.game.version}` : '';

  const canvas = $('#game');
  const renderer = createRenderer(canvas, data);
  const sound = createSound(data.sounds);
  const stars = loadStars();
  const player = playerTag();
  const lockLevels = data.game.lockLevels !== false;

  let game = null;
  let texts = [];
  let hintTimer = 0;
  const attempts = createAttemptCounter();
  // Losses in a row on the level being played; after three, the lose screen
  // offers Skip (Benton, Dec 22).
  const losses = { level: null, n: 0 };
  // New pups that have said hello (kept in memory too, for when storage is blocked).
  const metPups = (() => {
    try { return new Set(JSON.parse(localStorage.getItem(MET) || '[]')); } catch { return new Set(); }
  })();

  // ------------------------------------------------------------ menus
  const titlePups = Object.keys(data.shibas);
  const titleIcon = $('#title-pup');
  let titlePupIndex = 0;
  const drawTitlePup = () => renderer.drawIcon(titleIcon, titlePups[titlePupIndex % titlePups.length], true);

  function buildLevelGrid() {
    const grid = $('#level-grid');
    grid.innerHTML = '';
    const open = levelsOpen(data, stars, lockLevels);
    let set = null;
    data.levels.forEach((lv, i) => {
      // A heading where each set starts, if there is more than one set.
      if (codeSet(lv.id) !== set) {
        set = codeSet(lv.id);
        if (codeSet(data.levels.at(-1).id) !== codeSet(data.levels[0].id)) {
          const h = document.createElement('h3');
          h.className = 'set-heading';
          const name = data.sets.sets.find((s) => s.set === set)?.name;
          h.textContent = name ? `Set ${set}: ${name}` : `Set ${set}`;
          grid.append(h);
        }
      }
      const btn = document.createElement('button');
      btn.className = 'level-btn';
      const got = stars[lv.id] ?? 0;
      btn.innerHTML = `<span class="num">${levelLabel(data.levels, i)}</span><span class="name"></span><span class="stars"></span>`;
      btn.querySelector('.name').textContent = lv.name ?? `Level ${i + 1}`;
      if (open[i]) {
        btn.querySelector('.stars').textContent = '★'.repeat(got) + '☆'.repeat(3 - got);
        btn.addEventListener('click', () => playLevel(i, true));
      } else {
        // Locked until the level before it is beaten.
        btn.classList.add('locked');
        btn.disabled = true;
        btn.querySelector('.stars').textContent = '🔒';
        btn.setAttribute('aria-label', `Level ${levelLabel(data.levels, i)} is locked.`);
      }
      grid.append(btn);
    });
  }

  // ------------------------------------------------------------ world map
  // Play opens a map of island worlds (one per set of levels). A pup in a cart
  // drives along the roads: to a world to go in, then to a level to play it.
  const stage = $('#map-stage');
  const mapState = { mode: null, world: 0, states: [], layout: null, cartD: 0, cartStop: -1, busy: false };
  const cartAtStop = {}; // world set -> stop the cart was last at
  const cartSpeed = (data.worlds?.cartSpeed ?? 5) * 100; // map units a second

  function loadSeen() {
    try { const v = JSON.parse(localStorage.getItem(SEEN) || 'null'); return Array.isArray(v) ? new Set(v) : null; } catch { return null; }
  }
  let seenOpen = loadSeen();
  // Worlds the island map has already shown open. The first time, only the
  // first world counts, so the road to any other open world builds itself once.
  let seenWorlds = (() => {
    try { const v = JSON.parse(localStorage.getItem(SEEN_WORLDS) || 'null'); if (Array.isArray(v)) return new Set(v); } catch { /* storage blocked */ }
    const first = worldStates(data, stars, lockLevels)[0];
    return new Set(first ? [first.world.set] : []);
  })();

  // The world and stop of a level, so the cart waits there after playing it.
  function rememberCart(i) {
    const states = worldStates(data, stars, lockLevels);
    states.forEach((st, k) => {
      const at = st.levels.indexOf(i);
      if (at >= 0) { mapState.world = k; cartAtStop[st.world.set] = at; }
    });
  }

  function bubble(text) {
    const b = $('#map-bubble');
    b.textContent = text;
    b.hidden = false;
    clearTimeout(bubble.t);
    bubble.t = setTimeout(() => { b.hidden = true; }, 1800);
  }

  function wiggle(el) {
    if (!el) return;
    el.classList.remove('wiggle');
    void el.getBoundingClientRect();
    el.classList.add('wiggle');
  }

  // An island is drawn in two layers (land, then trees and hills over the road).
  const wiggleIsle = (k) => { for (const el of stage.querySelectorAll(`[data-world="${k}"] .isle-pop`)) wiggle(el); };

  // Park the cart at distance d along the road.
  function placeCart(d, back = false) {
    const lay = mapState.layout;
    const cart = stage.querySelector('#cart');
    if (!lay || !cart) return;
    mapState.cartD = d;
    const p = pointAt(lay.route, lay.cum, d);
    if (p.dir) mapState.dir = back ? -p.dir : p.dir;
    const dir = mapState.dir ?? 1;
    const size = mapState.mode === 'world' ? 0.72 : 1; // smaller among the level stops
    cart.setAttribute('transform', `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) scale(${dir * size} ${size})`);
    const turn = ((d / (2 * Math.PI * 9)) * 360).toFixed(1);
    for (const w of cart.querySelectorAll('.spin')) w.setAttribute('transform', `rotate(${turn})`);
  }

  // Drive the cart to distance d, then call done.
  function driveTo(d, done) {
    const from = mapState.cartD;
    const dist = Math.abs(d - from);
    if (dist < 2) { placeCart(d); done?.(); return; }
    const ms = Math.min(2200, Math.max(300, (dist / cartSpeed) * 1000));
    const cart = stage.querySelector('#cart');
    cart?.classList.add('driving');
    mapState.busy = true;
    const t0 = performance.now();
    const token = (mapState.token = {});
    function tick(now) {
      if (mapState.token !== token) return; // the map was redrawn
      const t = Math.min(1, (now - t0) / ms);
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      placeCart(from + (d - from) * e, d < from);
      if (t < 1) requestAnimationFrame(tick);
      else { cart?.classList.remove('driving'); mapState.busy = false; done?.(); }
    }
    requestAnimationFrame(tick);
  }

  // The cart waits on the road just before a stop, so the stop stays visible.
  const parkAt = (lay, k) => Math.max(0, lay.cum[lay.stopAt[k]] - (mapState.mode === 'world' ? 44 : 0));

  function zoomInto(x, y, then) {
    stage.style.transformOrigin = `${(x / MAP_W) * 100}% ${(y / MAP_H) * 100}%`;
    stage.classList.remove('zoom-in');
    stage.classList.add('zoom-out');
    setTimeout(() => { stage.classList.remove('zoom-out'); stage.style.transformOrigin = ''; then(); }, 380);
  }

  function showOverworld(zoom = false) {
    mapState.token = null;
    mapState.busy = false;
    mapState.mode = 'over';
    const states = worldStates(data, stars, lockLevels);
    mapState.states = states;
    // A world that opened since the map last showed it: its road builds itself
    // across the sea, its lock pops off, and the cart drives over.
    const fresh = newlyOpenWorlds(states, seenWorlds);
    // A world that is locked again (fewer stars, say after a fresh start)
    // gets its road-building show again when it next opens.
    for (const st of states) if (st.open) seenWorlds.add(st.world.set); else seenWorlds.delete(st.world.set);
    try { localStorage.setItem(SEEN_WORLDS, JSON.stringify([...seenWorlds])); } catch { /* not saved here */ }
    const { svg, layout } = overworldSvg(data, states, { fresh });
    stage.innerHTML = svg;
    if (zoom) { stage.classList.remove('zoom-in'); void stage.offsetWidth; stage.classList.add('zoom-in'); }
    mapState.layout = layout;
    // The cart waits at the world played last, or else the newest open world.
    let k = mapState.world;
    if (!states[k]?.open) k = Math.max(0, states.map((st) => st.open).lastIndexOf(true));
    mapState.world = k;
    mapState.cartStop = k;
    mapState.dir = 1;
    placeCart(parkAt(layout, k));
    $('#btn-map-list').hidden = true;
    show('map');
    if (fresh.size) {
      const target = Math.min(...fresh);
      const token = (mapState.token = {});
      mapState.busy = true;
      const still = () => mapState.token === token;
      setTimeout(() => { if (still()) sound.play('ability'); }, 800);
      setTimeout(() => { if (still()) sound.play('win'); }, 2450);
      setTimeout(() => {
        if (!still()) return;
        driveTo(parkAt(layout, target), () => {
          mapState.world = target;
          mapState.cartStop = target;
          bubble(`${states[target].world.name} is open! Tap it to go in.`);
        });
      }, 3100);
    }
  }

  // Beat the last level of a world: back to its road, then out to the island
  // map, where the road to the next world builds itself.
  function finishWorld() {
    game = null;
    const k = mapState.world;
    showWorld(k);
    const token = (mapState.token = {});
    mapState.busy = true;
    setTimeout(() => {
      if (mapState.token !== token) return;
      stage.classList.remove('zoom-in');
      stage.classList.add('shrink-out');
      setTimeout(() => { stage.classList.remove('shrink-out'); showOverworld(true); }, 380);
    }, 1800);
  }

  function showWorld(k, zoom = false) {
    mapState.token = null;
    mapState.busy = false;
    mapState.mode = 'world';
    mapState.world = k;
    const states = worldStates(data, stars, lockLevels);
    mapState.states = states;
    const st = states[k];
    // Stops that opened since the map last showed them flip up.
    const openCodes = st.levels.filter((_, j) => st.levelOpen[j]).map((i) => data.levels[i].id);
    const fresh = new Set(seenOpen ? st.levels.filter((i, j) => st.levelOpen[j] && !seenOpen.has(data.levels[i].id)) : []);
    seenOpen = new Set([...(seenOpen ?? []), ...openCodes]);
    try { localStorage.setItem(SEEN, JSON.stringify([...seenOpen])); } catch { /* not saved here */ }
    const { svg, layout } = worldSvg(data, st, { fresh });
    stage.innerHTML = svg;
    mapState.layout = layout;
    mapState.dir = 1;
    if (zoom) { stage.classList.remove('zoom-in'); void stage.offsetWidth; stage.classList.add('zoom-in'); }
    $('#btn-map-list').hidden = false;
    show('map');
    // The cart waits at the level played last here; the first time, it drives
    // in from the start of the road to the next level to play.
    const remembered = cartAtStop[st.world.set];
    if (remembered !== undefined && st.levels.length) {
      mapState.cartStop = remembered;
      placeCart(parkAt(layout, remembered));
    } else {
      placeCart(0);
      mapState.cartStop = -1;
      let target = st.levelOpen.findIndex((o, j) => o && !st.starsByLevel[j]);
      if (target < 0) target = st.levelOpen.lastIndexOf(true);
      if (target >= 0) {
        mapState.cartStop = target;
        cartAtStop[st.world.set] = target;
        setTimeout(() => { if (mapState.mode === 'world' && mapState.world === k) driveTo(parkAt(layout, target)); }, 350);
      }
    }
  }

  stage.addEventListener('click', (ev) => {
    sound.unlock();
    if (mapState.busy) return;
    if (mapState.mode === 'over') {
      const el = ev.target.closest('[data-world]');
      if (!el) return;
      const k = Number(el.dataset.world);
      const st = mapState.states[k];
      if (st.comingSoon) { wiggleIsle(k); sound.play('squeak'); bubble(`${st.world.name} is coming soon!`); return; }
      if (!st.open) {
        wiggleIsle(k);
        sound.play('thud');
        const before = mapState.states[k - 1]?.world.name;
        if (st.needStars !== null) bubble(`Get ${st.needStars} stars to open ${st.world.name}! You have ${st.totalStars}.`);
        else bubble(before ? `Beat ${before} to open it!` : 'Locked for now!');
        return;
      }
      const lay = mapState.layout;
      sound.play('yip');
      driveTo(parkAt(lay, k), () => {
        mapState.world = k;
        zoomInto(lay.spots[k].x, lay.spots[k].y, () => showWorld(k, true));
      });
    } else if (mapState.mode === 'world') {
      const el = ev.target.closest('[data-stop]');
      if (!el) return;
      const j = Number(el.dataset.stop);
      const st = mapState.states[mapState.world];
      if (!st.levelOpen[j]) {
        wiggle(el.querySelector('.stop-pop'));
        sound.play('thud');
        bubble('Beat the level before it to open this one!');
        return;
      }
      sound.play('squeak');
      const go = () => { cartAtStop[st.world.set] = j; mapState.cartStop = j; playLevel(st.levels[j], true); };
      if (mapState.cartStop === j && Math.abs(mapState.cartD - parkAt(mapState.layout, j)) < 3) go();
      else driveTo(parkAt(mapState.layout, j), () => setTimeout(go, 150));
    }
  });

  // Back to the map, at the world of the level just played.
  function backToMap() {
    game = null;
    showWorld(mapState.world);
  }

  $('#btn-map-back').addEventListener('click', () => {
    if (mapState.mode === 'world') { mapState.cartStop = mapState.world; showOverworld(); }
    else { show('title'); drawTitlePup(); }
  });
  $('#btn-map-list').addEventListener('click', () => { buildLevelGrid(); show('levels'); });

  // fresh: opened from the level list or a thumb, so the try count starts over.
  function playLevel(i, fresh = false) {
    sound.unlock();
    if (fresh) attempts.reset();
    attempts.start(i);
    const locked = lockedPups(data, stars, lockLevels);
    game = createGame(Matter, data, i, { lockedPups: locked });
    texts = [];
    hintTimer = 0;
    $('#level-name').textContent = `${levelLabel(data.levels, i)} ${game.level.name ?? ''}`;
    rememberCart(i);
    $('#hint').textContent = game.level.hint ?? '';
    $('#hint').hidden = !game.level.hint;
    $('#result').hidden = true;
    show('play');
    renderer.resize();
    // A pup that joins with this world says hello the first time you play here.
    const hello = pupsJoiningWith(data, codeSet(game.level.id)).find((p) => !locked.includes(p) && !metPups.has(p));
    $('#meet').hidden = !hello;
    if (hello) {
      const def = data.shibas[hello];
      metPups.add(hello);
      try { localStorage.setItem(MET, JSON.stringify([...metPups])); } catch { /* not saved here */ }
      $('#meet-title').textContent = `Meet ${def.name ?? hello}!`;
      $('#meet-text').textContent = def.about ?? '';
      $('#hint').hidden = true;
      renderer.drawIcon($('#meet-pup'), hello, true);
      sound.play('yip');
    }
  }
  $('#btn-meet').addEventListener('click', () => {
    $('#meet').hidden = true;
    if (game?.level.hint) { $('#hint').hidden = false; hintTimer = 0; }
  });

  // The try that just ended, for its feedback row and a thumb tap on it.
  let lastTry = null;

  function endLevel() {
    const won = game.state === 'won';
    // One feedback row for every try that ends, thumb left blank. A thumb tap
    // sends it again with the thumb; the Sheet fills it in on the same row.
    lastTry = {
      won, version: data.game.version, levelId: game.level.id, player,
      attempts: attempts.attempts, pups: game.shotsTaken, stars: game.stars,
      seconds: playSeconds(game.steps, STEP_MS), now: new Date(),
    };
    sendFeedback(data.game.feedbackUrl, resultFeedbackRow({ ...lastTry, thumb: '' }));
    const id = game.level.id;
    if (won && (stars[id] ?? 0) < game.stars) {
      stars[id] = game.stars;
      saveStars(stars);
    }
    $('#result-title').textContent = won ? 'Squished it!' : 'So close!';
    $('#result-stars').textContent = won ? '★'.repeat(game.stars) + '☆'.repeat(3 - game.stars) : '';
    $('#result-score').textContent = `Score ${game.score}`;
    if (losses.level !== id) { losses.level = id; losses.n = 0; }
    losses.n = won ? 0 : losses.n + 1;
    const buttons = resultButtons(won, losses.n);
    $('#btn-skip').hidden = !buttons.skip;
    $('#btn-again').hidden = !buttons.again;
    $('#btn-thumb-up').hidden = !buttons.up;
    $('#btn-thumb-down').hidden = !buttons.down;
    $('#btn-result-levels').hidden = !buttons.levels;
    renderer.drawIcon($('#result-pup'), game.lineup[0], won);
    $('#result').hidden = false;
  }

  $('#btn-play').addEventListener('click', () => { sound.unlock(); showOverworld(); });
  // Reset progress (title screen, Benton, Dec 22), after an "are you sure?".
  $('#btn-reset').addEventListener('click', () => { sound.unlock(); $('#reset-ask').hidden = false; });
  $('#btn-reset-no').addEventListener('click', () => { $('#reset-ask').hidden = true; });
  $('#btn-reset-yes').addEventListener('click', () => {
    for (const k of Object.keys(stars)) delete stars[k];
    saveStars(stars);
    for (const key of [SEEN, SEEN_WORLDS, MET]) { try { localStorage.removeItem(key); } catch { /* storage blocked */ } }
    seenOpen = null;
    const first = worldStates(data, stars, lockLevels)[0];
    seenWorlds = new Set(first ? [first.world.set] : []);
    metPups.clear();
    for (const k of Object.keys(cartAtStop)) delete cartAtStop[k];
    mapState.world = 0;
    losses.level = null;
    attempts.reset();
    $('#reset-ask').hidden = true;
    sound.play('pop');
  });
  $('#btn-levels-back').addEventListener('click', () => showWorld(mapState.world));
  $('#btn-home').addEventListener('click', backToMap);
  $('#btn-restart').addEventListener('click', () => game && playLevel(game.levelIndex));
  $('#btn-again').addEventListener('click', () => playLevel(game.levelIndex));
  // Thumbs up or down: send one row to the feedback sheet (if set up and
  // online). After a win, go on to the next level (or back to the list after
  // the last); after a loss, go back to the level list.
  function thumb(dir) {
    if (!game || (game.state !== 'won' && game.state !== 'lost')) return;
    const won = game.state === 'won';
    const i = game.levelIndex;
    if (lastTry) sendFeedback(data.game.feedbackUrl, resultFeedbackRow({ ...lastTry, thumb: dir }));
    lastTry = null;
    // The end of a world, or a win that got enough stars to open a new world:
    // back to the map, where the road to the new world builds itself.
    if (won && (lastInWorld(data.levels, i) || newlyOpenWorlds(worldStates(data, stars, lockLevels), seenWorlds).size)) {
      finishWorld();
      return;
    }
    const next = afterThumb({ won, levelIndex: i, levelCount: data.levels.length });
    if (next.go === 'level') playLevel(next.levelIndex, true);
    else backToMap();
  }
  // Skip (after three losses in a row): the level is saved with 0 stars, so
  // the next one opens, and play goes on to it, or to the map at the end of
  // a world. Winning it later still gives its stars.
  $('#btn-skip').addEventListener('click', () => {
    if (!game || game.state !== 'lost') return;
    const i = game.levelIndex;
    const id = game.level.id;
    if (!passed(stars, id)) { stars[id] = SKIPPED; saveStars(stars); }
    losses.level = null;
    lastTry = null;
    if (lastInWorld(data.levels, i) || newlyOpenWorlds(worldStates(data, stars, lockLevels), seenWorlds).size) { finishWorld(); return; }
    playLevel(i + 1, true);
  });
  $('#btn-thumb-up').addEventListener('click', () => thumb('up'));
  $('#btn-thumb-down').addEventListener('click', () => thumb('down'));
  $('#btn-result-levels').addEventListener('click', backToMap);
  const soundBtn = $('#btn-sound');
  const paintSound = () => { soundBtn.textContent = sound.muted ? '🔇' : '🔊'; };
  soundBtn.addEventListener('click', () => { sound.toggle(); paintSound(); });
  paintSound();
  titleIcon.addEventListener('click', () => { titlePupIndex += 1; drawTitlePup(); sound.unlock(); sound.play('yip'); });

  // ------------------------------------------------------------ screen fit
  // Size the game to the part of the window you can actually see. Phone
  // browsers count their toolbar in 100vh, which cut off the bottom. On a phone
  // held upright the game turns sideways to fill the screen (the Android app is
  // always sideways, so this never happens there).
  const app = $('#app');
  let rotated = false;
  function fitScreen() {
    const vv = window.visualViewport;
    const w = Math.round(vv ? vv.width : window.innerWidth);
    const h = Math.round(vv ? vv.height : window.innerHeight);
    const coarse = window.matchMedia?.('(pointer: coarse)').matches;
    rotated = h > w && (coarse || w < 600);
    app.style.width = `${rotated ? h : w}px`;
    app.style.height = `${rotated ? w : h}px`;
    app.style.transform = rotated ? `translateX(${w}px) rotate(90deg)` : '';
    renderer.resize();
    if (titleIcon.clientWidth) drawTitlePup();
  }
  window.addEventListener('resize', fitScreen);
  window.visualViewport?.addEventListener('resize', fitScreen);
  window.addEventListener('orientationchange', () => setTimeout(fitScreen, 250));
  fitScreen();

  // Touch position on the game, in the game's own (maybe turned) layout.
  function pointerXY(ev) {
    if (!rotated) return { x: ev.offsetX, y: ev.offsetY };
    const r = canvas.getBoundingClientRect();
    return { x: ev.clientY - r.top, y: r.right - ev.clientX };
  }

  // ------------------------------------------------------------ touch
  let drag = null;
  canvas.addEventListener('pointerdown', (ev) => {
    if (!game) return;
    sound.unlock();
    const p = pointerXY(ev);
    const w = renderer.toWorld(p.x, p.y);
    if (game.state === 'aiming' && game.current) {
      canvas.setPointerCapture(ev.pointerId);
      const near = Math.hypot(w.x - LAUNCHER.x, w.y - LAUNCHER.y) < 130;
      // Grab the pup directly, or drag from anywhere (easier for small hands).
      drag = { id: ev.pointerId, near, sx: w.x, sy: w.y };
      if (near) game.setPull(w.x - LAUNCHER.x, w.y - LAUNCHER.y);
      $('#hint').hidden = true;
    } else if (game.state === 'flying') {
      game.useAbility();
    }
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!drag || drag.id !== ev.pointerId || !game) return;
    const p = pointerXY(ev);
    const w = renderer.toWorld(p.x, p.y);
    if (drag.near) game.setPull(w.x - LAUNCHER.x, w.y - LAUNCHER.y);
    else game.setPull(w.x - drag.sx, w.y - drag.sy);
  });
  const endDrag = (ev) => {
    if (!drag || drag.id !== ev.pointerId || !game) return;
    drag = null;
    game.release();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', (ev) => { drag = null; if (game) game.setPull(0, 0); void ev; });

  // ------------------------------------------------------------ loop
  let last = performance.now();
  let acc = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (!game) return;
    acc += Math.min(100, now - last);
    last = now;
    const wasOver = game.state === 'won' || game.state === 'lost';
    let n = 0;
    while (acc >= STEP_MS && n < 5) {
      game.step();
      acc -= STEP_MS;
      n += 1;
      for (const t of texts) t.t += 1;
      texts = texts.filter((t) => t.t < 60);
    }
    for (const ev of game.drainEvents()) {
      sound.play(ev.type, ev);
      if (ev.type === 'pop') texts.push({ text: `+${ev.points}`, x: ev.x, y: ev.y - 20, t: 0 });
    }
    hintTimer += n;
    if (hintTimer > 60 * 6) $('#hint').hidden = true;
    $('#score').textContent = game.score;
    $('#tap-hint').hidden = !game.canUseAbility();
    renderer.draw(game, { texts });
    if (!wasOver && (game.state === 'won' || game.state === 'lost')) setTimeout(endLevel, 700);
  }
  requestAnimationFrame((t) => { last = t; frame(t); });

  show('title');
  requestAnimationFrame(drawTitlePup);
}

start();
