// Browser side: screens, touch input, the game loop and sounds.
/* global Matter */
import { loadData, checkData } from './data.js';
import { createGame, LAUNCHER, STEP_MS } from './game.js';
import { createRenderer } from './render.js';
import { createSound } from './sound.js';
import { readStars, starsToSave } from './stars.js';
import { createAttemptCounter, resultButtons, resultFeedbackRow, afterThumb, sendFeedback, playSeconds } from './feedback.js';

const $ = (sel) => document.querySelector(sel);
const STORE = 'squish-pooch-stars';

// Saved stars. Some browsers (private windows, sandboxed web pages) block
// storage, so the game keeps playing without saving instead of stopping.
// Stars are kept by level id, so they stay with a level when levels move.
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

  let game = null;
  let texts = [];
  let hintTimer = 0;
  const attempts = createAttemptCounter();

  // ------------------------------------------------------------ menus
  const titlePups = Object.keys(data.shibas);
  const titleIcon = $('#title-pup');
  let titlePupIndex = 0;
  const drawTitlePup = () => renderer.drawIcon(titleIcon, titlePups[titlePupIndex % titlePups.length], true);

  function buildLevelGrid() {
    const grid = $('#level-grid');
    grid.innerHTML = '';
    data.levels.forEach((lv, i) => {
      const btn = document.createElement('button');
      btn.className = 'level-btn';
      const got = stars[lv.id] ?? 0;
      btn.innerHTML = `<span class="num">${i + 1}</span><span class="name"></span><span class="stars">${'★'.repeat(got)}${'☆'.repeat(3 - got)}</span>`;
      btn.querySelector('.name').textContent = lv.name ?? `Level ${i + 1}`;
      btn.addEventListener('click', () => playLevel(i, true));
      grid.append(btn);
    });
  }

  // fresh: opened from the level list or a thumb, so the try count starts over.
  function playLevel(i, fresh = false) {
    sound.unlock();
    if (fresh) attempts.reset();
    attempts.start(i);
    game = createGame(Matter, data, i);
    texts = [];
    hintTimer = 0;
    $('#level-name').textContent = `${i + 1}. ${game.level.name ?? ''}`;
    $('#hint').textContent = game.level.hint ?? '';
    $('#hint').hidden = !game.level.hint;
    $('#result').hidden = true;
    show('play');
    renderer.resize();
  }

  function endLevel() {
    const won = game.state === 'won';
    const id = game.level.id;
    if (won && (stars[id] ?? 0) < game.stars) {
      stars[id] = game.stars;
      saveStars(stars);
    }
    $('#result-title').textContent = won ? 'Squished it!' : 'So close!';
    $('#result-stars').textContent = won ? '★'.repeat(game.stars) + '☆'.repeat(3 - game.stars) : '';
    $('#result-score').textContent = `Score ${game.score}`;
    const buttons = resultButtons(won);
    $('#btn-again').hidden = !buttons.again;
    $('#btn-thumb-up').hidden = !buttons.up;
    $('#btn-thumb-down').hidden = !buttons.down;
    $('#btn-result-levels').hidden = !buttons.levels;
    renderer.drawIcon($('#result-pup'), game.level.shibas[0], won);
    $('#result').hidden = false;
  }

  $('#btn-play').addEventListener('click', () => { sound.unlock(); buildLevelGrid(); show('levels'); });
  $('#btn-levels-back').addEventListener('click', () => { show('title'); drawTitlePup(); });
  $('#btn-home').addEventListener('click', () => { game = null; buildLevelGrid(); show('levels'); });
  $('#btn-restart').addEventListener('click', () => game && playLevel(game.levelIndex));
  $('#btn-again').addEventListener('click', () => playLevel(game.levelIndex));
  // Thumbs up or down: send one row to the feedback sheet (if set up and
  // online). After a win, go on to the next level (or back to the list after
  // the last); after a loss, go back to the level list.
  function thumb(dir) {
    if (!game || (game.state !== 'won' && game.state !== 'lost')) return;
    const won = game.state === 'won';
    const i = game.levelIndex;
    sendFeedback(data.game.feedbackUrl, resultFeedbackRow({
      won, version: data.game.version, levelId: game.level.id, thumb: dir,
      attempts: attempts.attempts, pups: game.shotsTaken, stars: game.stars,
      seconds: playSeconds(game.steps, STEP_MS),
    }));
    const next = afterThumb({ won, levelIndex: i, levelCount: data.levels.length });
    if (next.go === 'level') playLevel(next.levelIndex, true);
    else { game = null; buildLevelGrid(); show('levels'); }
  }
  $('#btn-thumb-up').addEventListener('click', () => thumb('up'));
  $('#btn-thumb-down').addEventListener('click', () => thumb('down'));
  $('#btn-result-levels').addEventListener('click', () => { game = null; buildLevelGrid(); show('levels'); });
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
