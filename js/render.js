// Drawing. Everything is drawn with plain canvas shapes, so there are no image
// files to manage. Colors come from the data files.

import { WORLD_W, WORLD_H, GROUND_Y, LAUNCHER } from './game.js';
import { groundLook } from './worldmap.js';

// Small repeatable random numbers for effects.
function rand(seed) {
  let s = seed * 9301 + 49297;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// The part of the world that must always be on screen.
const VIEW = { x: 0, y: 260, w: 1600, h: 640 };

export function createRenderer(canvas, data) {
  let ctx = canvas.getContext('2d');
  const g = data.game;
  // The level's world can change its sky, far hills and ground (worlds.json).
  let look = groundLook(data, '1a');
  const view = { scale: 1, ox: 0, oy: 0 };
  let time = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    // Zoom in on the part of the world where the action is.
    const s = Math.min(w / VIEW.w, h / VIEW.h);
    view.scale = s * dpr;
    view.ox = ((w - VIEW.w * s) / 2 - VIEW.x * s) * dpr;
    view.oy = (h - (VIEW.y + VIEW.h) * s) * dpr; // sit the world on the bottom edge
    view.dpr = dpr;
  }

  // screen (CSS px) -> world
  function toWorld(px, py) {
    const d = view.dpr || 1;
    return { x: (px * d - view.ox) / view.scale, y: (py * d - view.oy) / view.scale };
  }

  // ---------------------------------------------------------------- scenery
  function drawBackground(game) {
    const W = canvas.width;
    const H = canvas.height;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, look.skyTop);
    sky.addColorStop(1, look.skyBottom);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.setTransform(view.scale, 0, 0, view.scale, view.ox, view.oy);
    const left = -view.ox / view.scale;
    const right = (W - view.ox) / view.scale;
    const top = -view.oy / view.scale;

    // sun
    ctx.fillStyle = '#fff3b0';
    ctx.beginPath();
    ctx.arc(1380, 350, 70, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffe066';
    ctx.beginPath();
    ctx.arc(1380, 350, 52, 0, Math.PI * 2);
    ctx.fill();

    // clouds drift slowly
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    for (const [cx, cy, s, speed] of [[200, 330, 1, 6], [750, 300, 1.3, 4], [1150, 420, 0.9, 7], [1600, 200, 1.1, 5]]) {
      const span = right - left + 400;
      const x = left - 200 + (((cx + time * speed * 0.02 - left + 200) % span) + span) % span;
      for (const [dx, dy, r] of [[0, 0, 40], [45, -18, 50], [95, 0, 38], [45, 12, 42]]) {
        ctx.beginPath();
        ctx.arc(x + dx * s, cy + dy * s, r * s, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // far hills
    ctx.fillStyle = look.hills;
    ctx.globalAlpha = 0.55;
    for (const [hx, hw, hh] of [[100, 500, 220], [650, 600, 160], [1250, 700, 250], [1900, 500, 180], [-500, 600, 200]]) {
      ctx.beginPath();
      ctx.ellipse(hx, GROUND_Y + 10, hw / 2, hh * (look.hillScale ?? 1), 0, Math.PI, 0);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // snow caps on the far hills
    if (look.snow) {
      ctx.fillStyle = look.snowCap ?? '#ffffff';
      for (const [hx, hw, hh] of [[100, 500, 220], [650, 600, 160], [1250, 700, 250], [1900, 500, 180], [-500, 600, 200]]) {
        const H2 = hh * (look.hillScale ?? 1);
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(hx, GROUND_Y + 10, hw / 2, H2, 0, Math.PI, 0);
        ctx.clip();
        ctx.beginPath();
        ctx.moveTo(hx - hw / 2, GROUND_Y + 10 - H2 * 0.62);
        for (let k = 0; k <= 8; k++) ctx.lineTo(hx - hw / 2 + (hw * k) / 8, GROUND_Y + 10 - H2 * (k % 2 ? 0.7 : 0.6));
        ctx.lineTo(hx + hw / 2, GROUND_Y - H2 - 20);
        ctx.lineTo(hx - hw / 2, GROUND_Y - H2 - 20);
        ctx.fill();
        ctx.restore();
      }
    }

    // Rolling jello hills (Bouncy Hills): the ground follows the level's hills
    if (game?.ground) {
      drawRollingGround(game, left, right);
      ctx.restore();
      return;
    }

    // ground
    ctx.fillStyle = look.dirt;
    ctx.fillRect(left, GROUND_Y + 18, right - left, WORLD_H - GROUND_Y + 400);
    ctx.fillStyle = look.ground;
    ctx.fillRect(left, GROUND_Y, right - left, 22);
    if (look.snow) {
      // soft snow drifts along the top of the ground, with a shiny ice line
      ctx.fillStyle = look.ground;
      for (let x = Math.floor(left / 70) * 70; x < right; x += 70) {
        ctx.beginPath();
        ctx.ellipse(x + 35, GROUND_Y + 4, 44, 10 + ((x / 70) % 3) * 3, 0, Math.PI, 0);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(150,200,235,0.55)';
      ctx.fillRect(left, GROUND_Y + 14, right - left, 4);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    for (let x = Math.floor(left / 60) * 60; x < right; x += 60) {
      ctx.beginPath();
      ctx.arc(x + 30, GROUND_Y + 40 + ((x / 60) % 2) * 20, 6, 0, Math.PI * 2);
      ctx.fill();
    }

    if (g.showGrid) {
      ctx.strokeStyle = 'rgba(0,0,0,0.15)';
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.font = '16px sans-serif';
      ctx.lineWidth = 1;
      for (let x = 0; x <= WORLD_W; x += 100) {
        ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, GROUND_Y); ctx.stroke();
        ctx.fillText(`x ${x}`, x + 4, GROUND_Y - 6);
      }
      for (let up = 100; up <= 800; up += 100) {
        ctx.beginPath(); ctx.moveTo(left, GROUND_Y - up); ctx.lineTo(right, GROUND_Y - up); ctx.stroke();
        ctx.fillText(`up ${up}`, 460, GROUND_Y - up - 4);
      }
    }
    ctx.restore();
  }


  // The rolling hills' top edge, with a jiggle where something just landed.
  function hillTop(game, x) {
    let y = game.groundAt(x);
    const t = game.steps ?? time;
    for (const w of game.groundWobble ?? []) {
      const d = (x - w.x) / 90;
      if (Math.abs(d) < 3) y += w.amt * 9 * Math.sin(t * 0.5 + w.seed) * Math.exp(-d * d) * Math.cos(d * 2);
    }
    return y + Math.sin(time * 0.05 + x * 0.01) * 0.8;
  }

  // Bouncy Hills: the ground is lime jello that rolls in smooth hills, with a
  // darker band deeper down, a firm edge on top and a shine on each hilltop.
  function drawRollingGround(game, left, right) {
    const jello = (data.worlds?.worlds ?? []).find((w) => w.set === parseInt(game.level?.id, 10))?.jello ?? {};
    const x0 = Math.floor(left / 10) * 10 - 10;
    const x1 = right + 10;
    const bottom = WORLD_H + 400;
    const xs = [];
    for (let x = x0; x <= x1; x += 10) xs.push(x);
    const tops = xs.map((x) => hillTop(game, x));
    const band = (off, color) => {
      ctx.beginPath();
      ctx.moveTo(x0, bottom);
      xs.forEach((x, i) => ctx.lineTo(x, tops[i] + off));
      ctx.lineTo(x1, bottom);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    };
    band(0, look.ground);
    band(34, jello.edge ?? '#8fc53a');
    ctx.globalAlpha = 0.5;
    band(40, look.ground);
    ctx.globalAlpha = 1;
    band(78, look.dirt);
    // firm edge along the top
    ctx.beginPath();
    xs.forEach((x, i) => (i ? ctx.lineTo(x, tops[i]) : ctx.moveTo(x, tops[i])));
    ctx.lineWidth = 5;
    ctx.strokeStyle = jello.edge ?? '#6aa51a';
    ctx.stroke();
    // a shine on each hilltop
    const pts = game.ground.pts;
    for (let i = 1; i < pts.length - 1; i++) {
      const [x, h] = pts[i];
      if (h < 30 || h <= pts[i - 1][1] || h < pts[i + 1][1] || x < left || x > right) continue;
      const y = hillTop(game, x);
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.beginPath();
      ctx.ellipse(x - 50, y + 18, 34, 8, -0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.arc(x + 4, y + 16, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    // little speckles in the dirt
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    for (let k = 0; k < xs.length; k += 6) {
      ctx.beginPath();
      ctx.arc(xs[k] + 30, tops[k] + 100 + (k % 12 ? 20 : 0), 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ------------------------------------------------------------- the Boing
  function drawLauncherBack() {
    const { x, y } = LAUNCHER;
    for (const dx of [-34, 34]) drawPole(x + dx, y - 10);
  }
  function drawPole(px, topY) {
    const w = 16;
    ctx.save();
    roundRect(ctx, px - w / 2, topY, w, GROUND_Y - topY + 4, 6);
    ctx.clip();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(px - w / 2, topY, w, GROUND_Y - topY + 4);
    ctx.fillStyle = '#ff6b9a';
    for (let yy = topY - 20; yy < GROUND_Y; yy += 24) {
      ctx.beginPath();
      ctx.moveTo(px - w, yy);
      ctx.lineTo(px + w, yy - 12);
      ctx.lineTo(px + w, yy);
      ctx.lineTo(px - w, yy + 12);
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath();
    ctx.arc(px, topY, 11, 0, Math.PI * 2);
    ctx.fill();
  }
  function drawBand(game, behind) {
    const { x, y } = LAUNCHER;
    const p = game.current ? game.shibaPosition() : { x, y };
    const ax = behind ? x + 34 : x - 34;
    ctx.strokeStyle = '#c2185b';
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ax, y - 10);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }

  function drawRestBand() {
    const { x, y } = LAUNCHER;
    ctx.strokeStyle = '#c2185b';
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x - 34, y - 10);
    ctx.quadraticCurveTo(x, y + 14, x + 34, y - 10);
    ctx.stroke();
  }

  // ---------------------------------------------------------------- shibas
  function drawShiba(type, x, y, r, angle = 0, squish = 0, squishAngle = 0, happy = false) {
    const def = data.shibas[type];
    ctx.save();
    ctx.translate(x, y);
    if (squish > 0.01) {
      ctx.rotate(squishAngle);
      ctx.scale(1 - squish, 1 + squish * 0.6);
      ctx.rotate(-squishAngle);
    }
    ctx.rotate(angle);

    // curly tail peeking out the back
    ctx.strokeStyle = def.fur;
    ctx.lineWidth = r * 0.28;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(-r * 0.95, -r * 0.35, r * 0.28, Math.PI * 0.2, Math.PI * 1.7);
    ctx.stroke();
    ctx.strokeStyle = def.cream;
    ctx.lineWidth = r * 0.1;
    ctx.beginPath();
    ctx.arc(-r * 0.95, -r * 0.35, r * 0.28, Math.PI * 0.6, Math.PI * 1.4);
    ctx.stroke();

    // ears
    for (const side of [-1, 1]) {
      ctx.fillStyle = def.fur;
      ctx.beginPath();
      ctx.moveTo(side * r * 0.25, -r * 0.85);
      ctx.lineTo(side * r * 0.62, -r * 1.22);
      ctx.lineTo(side * r * 0.86, -r * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = def.cream;
      ctx.beginPath();
      ctx.moveTo(side * r * 0.38, -r * 0.8);
      ctx.lineTo(side * r * 0.6, -r * 1.06);
      ctx.lineTo(side * r * 0.74, -r * 0.6);
      ctx.closePath();
      ctx.fill();
    }

    // round body (a fluffy pup gets a poofy edge and a soft blue outline so
    // it shows up on the snow)
    ctx.fillStyle = def.fur;
    if (def.fluffy) {
      ctx.strokeStyle = '#9cc6e4';
      ctx.lineWidth = Math.max(1.5, r * 0.05);
      ctx.beginPath();
      const n = 14;
      for (let k = 0; k < n; k++) {
        const a0 = (k / n) * Math.PI * 2;
        ctx.arc(Math.cos(a0) * r * 0.9, Math.sin(a0) * r * 0.9, r * 0.24, a0 - Math.PI / 2, a0 + Math.PI / 2);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // cream mask and belly
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = def.cream;
    ctx.beginPath();
    ctx.ellipse(0, r * 0.42, r * 0.88, r * 0.62, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-r * 0.38, r * 0.05, r * 0.34, r * 0.3, 0, 0, Math.PI * 2);
    ctx.ellipse(r * 0.38, r * 0.05, r * 0.34, r * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    // eyebrow dots
    ctx.beginPath();
    ctx.ellipse(-r * 0.3, -r * 0.42, r * 0.11, r * 0.07, 0, 0, Math.PI * 2);
    ctx.ellipse(r * 0.3, -r * 0.42, r * 0.11, r * 0.07, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // face
    ctx.fillStyle = '#2b1d16';
    ctx.strokeStyle = '#2b1d16';
    ctx.lineWidth = Math.max(2, r * 0.07);
    if (happy || squish > 0.12) {
      for (const side of [-1, 1]) { // squeezed-shut eyes: ^ ^
        ctx.beginPath();
        ctx.moveTo(side * r * 0.4, -r * 0.08);
        ctx.lineTo(side * r * 0.3, -r * 0.2);
        ctx.lineTo(side * r * 0.2, -r * 0.08);
        ctx.stroke();
      }
    } else {
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(side * r * 0.3, -r * 0.14, r * 0.09, r * 0.12, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(side * r * 0.3 + r * 0.03, -r * 0.18, r * 0.035, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#2b1d16';
      }
    }
    // nose
    ctx.beginPath();
    ctx.ellipse(0, r * 0.12, r * 0.1, r * 0.07, 0, 0, Math.PI * 2);
    ctx.fill();
    // mouth
    ctx.lineWidth = Math.max(1.5, r * 0.05);
    ctx.beginPath();
    ctx.arc(-r * 0.09, r * 0.22, r * 0.09, 0.1, Math.PI - 0.3);
    ctx.arc(r * 0.09, r * 0.22, r * 0.09, 0.3, Math.PI - 0.1);
    ctx.stroke();
    // blush
    ctx.fillStyle = 'rgba(255,120,140,0.45)';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * r * 0.55, r * 0.15, r * 0.13, r * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // -------------------------------------------------------------- squeakies
  function drawTarget(b) {
    const def = data.targets[b.meta.type];
    const r = b.meta.r;
    const s = b.meta.squish;
    ctx.save();
    ctx.translate(b.position.x, b.position.y);
    if (s > 0.01) {
      ctx.rotate(b.meta.squishAngle);
      ctx.scale(1 - s, 1 + s * 0.6);
      ctx.rotate(-b.meta.squishAngle);
    }
    ctx.rotate(b.angle);
    // squeaker nub
    ctx.fillStyle = def.spot;
    roundRect(ctx, -r * 0.18, -r * 1.18, r * 0.36, r * 0.3, r * 0.1);
    ctx.fill();
    ctx.fillStyle = def.color;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = def.spot;
    for (const [sx, sy, sr] of [[-0.6, 0.55, 0.28], [0.7, 0.4, 0.22], [0.15, 0.85, 0.2], [0.65, -0.55, 0.16]]) {
      ctx.beginPath();
      ctx.arc(sx * r, sy * r, sr * r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.35, -r * 0.45, r * 0.28, r * 0.16, -0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // face: worried once it has been bumped
    const worried = b.meta.hp < b.meta.maxHp;
    ctx.fillStyle = '#2b2b2b';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(side * r * 0.3, -r * 0.08, r * (worried ? 0.12 : 0.09), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    if (worried) ctx.ellipse(0, r * 0.3, r * 0.12, r * 0.15, 0, 0, Math.PI * 2);
    else ctx.arc(0, r * 0.22, r * 0.12, 0.15, Math.PI - 0.15);
    if (worried) ctx.fill();
    else { ctx.strokeStyle = '#2b2b2b'; ctx.lineWidth = Math.max(2, r * 0.07); ctx.stroke(); }
    ctx.restore();
  }

  // ----------------------------------------------------------------- blocks
  function drawBlock(b) {
    const m = data.materials[b.meta.material];
    ctx.save();
    ctx.translate(b.position.x, b.position.y);
    ctx.rotate(b.angle);
    if (m.pattern === 'balloon') {
      // A balloon: shiny round body with a little knot at the bottom.
      const r = b.meta.shape === 'round' ? b.meta.r : Math.min(b.meta.w, b.meta.h) / 2;
      ctx.rotate(-b.angle); // balloons stay upright
      ctx.fillStyle = m.color;
      ctx.strokeStyle = m.edge;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(0, -r * 0.08, r * 0.92, r, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 0.16, r * 0.98);
      ctx.lineTo(r * 0.16, r * 0.98);
      ctx.lineTo(0, r * 0.84);
      ctx.closePath();
      ctx.fillStyle = m.edge;
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.beginPath();
      ctx.ellipse(-r * 0.35, -r * 0.4, r * 0.18, r * 0.3, -0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    if (b.meta.shape === 'round') {
      const r = b.meta.r;
      ctx.fillStyle = m.color;
      ctx.strokeStyle = m.edge;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, r - 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }
    const w = b.meta.w;
    const h = b.meta.h;
    roundRect(ctx, -w / 2, -h / 2, w, h, Math.min(6, w / 4, h / 4));
    ctx.fillStyle = m.color;
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = m.edge;
    ctx.fillStyle = m.edge;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.5;
    const long = w >= h;
    switch (m.pattern) {
      case 'stripes':
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        if (long) ctx.fillRect(-w / 2, -3, w, 6); else ctx.fillRect(-3, -h / 2, 6, h);
        break;
      case 'grain':
        for (const k of [-0.25, 0.2]) {
          ctx.beginPath();
          if (long) { ctx.moveTo(-w / 2, k * h); ctx.bezierCurveTo(-w / 6, k * h - 4, w / 6, k * h + 4, w / 2, k * h); }
          else { ctx.moveTo(k * w, -h / 2); ctx.bezierCurveTo(k * w - 4, -h / 6, k * w + 4, h / 6, k * w, h / 2); }
          ctx.stroke();
        }
        break;
      case 'bricks': {
        const rows = Math.max(1, Math.round(h / 15));
        for (let i = 1; i < rows; i++) { ctx.beginPath(); ctx.moveTo(-w / 2, -h / 2 + (i * h) / rows); ctx.lineTo(w / 2, -h / 2 + (i * h) / rows); ctx.stroke(); }
        for (let i = 0; i < rows; i++) {
          const off = i % 2 ? 0 : 15;
          for (let xx = -w / 2 + off; xx < w / 2; xx += 30) {
            ctx.beginPath(); ctx.moveTo(xx, -h / 2 + (i * h) / rows); ctx.lineTo(xx, -h / 2 + ((i + 1) * h) / rows); ctx.stroke();
          }
        }
        break;
      }
      case 'shine':
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.globalAlpha = 1;
        roundRect(ctx, -w / 2 + 5, -h / 2 + 4, Math.max(4, w * 0.35), Math.max(3, h * 0.18), 3);
        ctx.fill();
        break;
      case 'popper': {
        // confetti dots and a big star: it bursts when broken
        ctx.globalAlpha = 0.9;
        const cols = ['#ff6b9a', '#7bdff2', '#c3f584', '#fff59d'];
        let i = 0;
        for (let xx = -w / 2 + 9; xx < w / 2; xx += 16) for (let yy = -h / 2 + 9; yy < h / 2; yy += 16) {
          ctx.fillStyle = cols[i++ % cols.length];
          ctx.beginPath(); ctx.arc(xx, yy, 3, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = '#fff8ee';
        drawStar(0, 0, Math.min(w, h) * 0.32);
        break;
      }
      case 'spring': {
        // a zigzag spring across the pad
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.beginPath();
        const n = Math.max(3, Math.round((long ? w : h) / 14));
        for (let j = 0; j <= n; j++) {
          const t = -0.5 + j / n;
          const off = (j % 2 ? 1 : -1) * 0.25;
          if (long) ctx.lineTo(t * w, off * h); else ctx.lineTo(off * w, t * h);
        }
        ctx.stroke();
        break;
      }
      case 'ice': {
        // see-through ice: frosty diagonal shines and a bright corner
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 3;
        for (let k = -w; k < w + h; k += 22) {
          ctx.beginPath();
          ctx.moveTo(-w / 2 + k, -h / 2);
          ctx.lineTo(-w / 2 + k - h * 0.6, h / 2);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        roundRect(ctx, -w / 2 + 4, -h / 2 + 4, Math.max(4, w * 0.3), Math.max(3, h * 0.14), 3);
        ctx.fill();
        break;
      }
      case 'dots':
        for (let xx = -w / 2 + 20; xx < w / 2; xx += 40) for (let yy = -h / 2 + 20; yy < h / 2; yy += 36) {
          ctx.beginPath(); ctx.arc(xx + ((yy / 36) % 2) * 10, yy, 5, 0, Math.PI * 2); ctx.fill();
        }
        break;
      default:
    }
    // cracks when damaged
    if (b.meta.hp !== Infinity && b.meta.hp < b.meta.maxHp * 0.65) {
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = '#3b2a1a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-w * 0.3, -h * 0.4);
      ctx.lineTo(-w * 0.05, -h * 0.05);
      ctx.lineTo(-w * 0.2, h * 0.15);
      ctx.lineTo(w * 0.1, h * 0.4);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = m.edge;
    ctx.lineWidth = 3;
    roundRect(ctx, -w / 2 + 1.5, -h / 2 + 1.5, w - 3, h - 3, Math.min(5, w / 4, h / 4));
    ctx.stroke();
    ctx.restore();
  }

  // ---------------------------------------------------------------- effects
  function drawEffects(game, texts) {
    for (const e of game.effects) {
      const k = e.t / 70;
      const rnd = rand(e.seed + Math.round(e.x));
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - k);
      if (e.kind === 'confetti') {
        for (let i = 0; i < 18; i++) {
          const a = rnd() * Math.PI * 2;
          const sp = 2 + rnd() * 5;
          const px = e.x + Math.cos(a) * sp * e.t;
          const py = e.y + Math.sin(a) * sp * e.t + 0.08 * e.t * e.t;
          ctx.fillStyle = ['#ff6b9a', '#ffd23f', '#7bdff2', '#c3f584', e.color][i % 5];
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(e.t * 0.2 + i);
          ctx.fillRect(-5, -3, 10, 6);
          ctx.restore();
        }
      } else if (e.kind === 'puff' || e.kind === 'poof') {
        ctx.fillStyle = e.kind === 'puff' ? e.color : '#ffffff';
        for (let i = 0; i < 7; i++) {
          const a = rnd() * Math.PI * 2;
          const d = 10 + e.t * 1.2;
          ctx.beginPath();
          ctx.arc(e.x + Math.cos(a) * d, e.y + Math.sin(a) * d, 8 + rnd() * 10 * (1 - k), 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (e.kind === 'boom') {
        // a popper crate bursting: a ring and a shower of confetti
        ctx.strokeStyle = '#fff59d';
        ctx.lineWidth = 8 * (1 - k) + 1;
        ctx.beginPath();
        ctx.arc(e.x, e.y, Math.min(e.r, 20 + e.t * 9), 0, Math.PI * 2);
        ctx.stroke();
        for (let i = 0; i < 26; i++) {
          const a = rnd() * Math.PI * 2;
          const sp = 3 + rnd() * 7;
          ctx.fillStyle = ['#ff6b9a', '#ffd23f', '#7bdff2', '#c3f584', '#ffb347'][i % 5];
          ctx.save();
          ctx.translate(e.x + Math.cos(a) * sp * e.t, e.y + Math.sin(a) * sp * e.t + 0.08 * e.t * e.t);
          ctx.rotate(e.t * 0.25 + i);
          ctx.fillRect(-5, -3, 10, 6);
          ctx.restore();
        }
      } else if (e.kind === 'sparkle') {
        ctx.fillStyle = '#fff59d';
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          const d = 10 + e.t * 2;
          drawStar(e.x + Math.cos(a) * d, e.y + Math.sin(a) * d, 9 * (1 - k) + 2);
        }
      }
      ctx.restore();
    }
    ctx.textAlign = 'center';
    ctx.font = 'bold 34px "Baloo 2", "Trebuchet MS", sans-serif';
    for (const t of texts) {
      ctx.globalAlpha = Math.max(0, 1 - t.t / 60);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#c2185b';
      ctx.lineWidth = 6;
      ctx.strokeText(t.text, t.x, t.y - t.t);
      ctx.fillText(t.text, t.x, t.y - t.t);
    }
    ctx.globalAlpha = 1;
  }

  function drawStar(x, y, r) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 ? r * 0.45 : r;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
  }

  // ------------------------------------------------------------------ frame
  // Bouncy Hills' jello mounds: lime humps that squish and wobble when
  // something lands on them (the physics shape stays put; only the look jiggles).
  function drawJello(game) {
    const jello = (data.worlds?.worlds ?? []).find((w) => w.set === parseInt(game.level?.id, 10))?.jello ?? {};
    for (const m of game.mounds ?? []) {
      const { x, w, h, wobble, seed } = m.meta;
      const GY = m.meta.base ?? GROUND_Y;
      const t = game.steps ?? time;
      const wob = wobble * Math.sin(t * 0.5 + seed);
      const hh = h * (1 - 0.35 * wob) + Math.sin(time * 0.05 + seed) * 1.5;
      const ww = w * (1 + 0.1 * wob);
      ctx.beginPath();
      ctx.moveTo(x - ww / 2, GY + 6);
      for (let i = 0; i <= 24; i++) {
        const u = i / 24;
        const ripple = 1 + wobble * 0.12 * Math.sin(u * 10 + t * 0.8);
        ctx.lineTo(x - ww / 2 + ww * u, GY - hh * Math.pow(Math.sin(Math.PI * u), 0.75) * ripple);
      }
      ctx.lineTo(x + ww / 2, GY + 6);
      ctx.closePath();
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = jello.color ?? '#a6e22e';
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 4;
      ctx.strokeStyle = jello.edge ?? '#6aa51a';
      ctx.stroke();
      // shine
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.ellipse(x - ww * 0.18, GY - hh * 0.62, ww * 0.12, hh * 0.13, -0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.arc(x + ww * 0.12, GY - hh * 0.4, Math.max(3, hh * 0.07), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Jello walls (levels.json "walls"): lime jello slabs that wobble when hit.
  function drawWalls(game) {
    const jello = (data.worlds?.worlds ?? []).find((w) => w.set === parseInt(game.level?.id, 10))?.jello ?? {};
    const t = game.steps ?? time;
    for (const wl of game.walls ?? []) {
      const { x, y, w, h, wobble, seed } = wl.meta;
      const wob = wobble * Math.sin(t * 0.6 + seed);
      const ww = w * (1 + 0.25 * wob) + Math.sin(time * 0.05 + seed) * 1;
      const hh = h * (1 - 0.04 * wob);
      ctx.save();
      ctx.translate(x, y);
      roundRect(ctx, -ww / 2, -hh / 2, ww, hh, Math.min(14, ww / 2, hh / 2));
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = jello.color ?? '#a6e22e';
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 4;
      ctx.strokeStyle = jello.edge ?? '#6aa51a';
      ctx.stroke();
      // shine along the long side
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.beginPath();
      if (hh > ww) ctx.ellipse(-ww * 0.18, -hh * 0.2, Math.max(2, ww * 0.12), hh * 0.25, 0, 0, Math.PI * 2);
      else ctx.ellipse(-ww * 0.2, -hh * 0.18, ww * 0.25, Math.max(2, hh * 0.12), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function draw(game, extras = {}) {
    time += 1;
    if (game.level?.id && look.id !== game.level.id) look = { ...groundLook(data, game.level.id), id: game.level.id };
    drawBackground(game);
    ctx.save();
    ctx.setTransform(view.scale, 0, 0, view.scale, view.ox, view.oy);

    drawLauncherBack();
    if (game.current) drawBand(game, true);
    else drawRestBand();

    // balloon strings, behind everything they hold
    ctx.strokeStyle = '#6b5b4b';
    ctx.lineWidth = 2;
    for (const l of game.tieLines?.() ?? []) {
      ctx.beginPath();
      ctx.moveTo(l.x1, l.y1);
      ctx.quadraticCurveTo((l.x1 + l.x2) / 2 + 6, (l.y1 + l.y2) / 2, l.x2, l.y2);
      ctx.stroke();
    }
    drawJello(game);
    drawWalls(game);
    for (const b of game.bodies) if (b.meta.kind === 'block') drawBlock(b);
    for (const b of game.bodies) if (b.meta.kind === 'target') drawTarget(b);
    // speed lines behind a dashing pup
    for (const b of game.bodies) {
      if (b.meta.kind !== 'shiba' || !b.meta.dashing || b.speed < 8) continue;
      const ux = b.velocity.x / b.speed;
      const uy = b.velocity.y / b.speed;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      for (const off of [-0.6, 0, 0.6]) {
        const sx = b.position.x - ux * b.meta.r * 1.2 - uy * off * b.meta.r;
        const sy = b.position.y - uy * b.meta.r * 1.2 + ux * off * b.meta.r;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - ux * (40 + Math.abs(off) * -20), sy - uy * (40 + Math.abs(off) * -20));
        ctx.stroke();
      }
    }
    for (const b of game.bodies) {
      if (b.meta.kind === 'shiba') drawShiba(b.meta.type, b.position.x, b.position.y, b.meta.r, b.angle, b.meta.squish, b.meta.squishAngle);
    }

    // pup on the launcher, plus aim dots while pulling
    if (game.current) {
      const p = game.shibaPosition();
      const pulling = Math.hypot(game.pull.x, game.pull.y) > 20;
      if (pulling && g.aimHelper) {
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        game.predictPath().forEach((pt, i) => {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, Math.max(2.5, 7 - i * 0.18), 0, Math.PI * 2);
          ctx.fill();
        });
      }
      const def = data.shibas[game.current.type];
      const bob = pulling ? 0 : Math.sin(time * 0.12) * 3;
      drawShiba(game.current.type, p.x, p.y + bob, def.radius, 0, 0, 0, pulling);
      if (pulling) drawBand(game, false);
    }

    // waiting pups line up behind the launcher
    game.queue.forEach((type, i) => {
      const def = data.shibas[type];
      const r = Math.min(def.radius, 32) * 0.7;
      const hop = Math.abs(Math.sin(time * 0.08 + i)) * 6;
      drawShiba(type, LAUNCHER.x - 80 - i * 40, GROUND_Y - r - hop, r);
    });

    // a little arrow when a pup flies above the top of the screen
    const topEdge = -view.oy / view.scale;
    for (const b of game.bodies) {
      if (b.meta.kind === 'shiba' && b.position.y + b.meta.r < topEdge) {
        ctx.fillStyle = data.shibas[b.meta.type].fur;
        ctx.beginPath();
        ctx.moveTo(b.position.x, topEdge + 8);
        ctx.lineTo(b.position.x - 14, topEdge + 30);
        ctx.lineTo(b.position.x + 14, topEdge + 30);
        ctx.fill();
      }
    }

    drawEffects(game, extras.texts ?? []);
    if (look.snow) drawSnowfall();
    ctx.restore();
  }

  // Slippy Ice: snowflakes drifting down in front of everything.
  function drawSnowfall() {
    const left = -view.ox / view.scale;
    const right = (canvas.width - view.ox) / view.scale;
    const top = -view.oy / view.scale;
    const span = right - left;
    const tall = GROUND_Y + 40 - top;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = 0; i < 70; i++) {
      const rnd = rand(i + 7);
      const fall = 0.6 + rnd() * 0.9;
      const size = 2 + rnd() * 4;
      const x0 = rnd() * span;
      const y0 = rnd() * tall;
      const y = top + ((y0 + time * fall) % tall);
      const x = left + ((x0 + Math.sin((time + i * 40) * 0.02) * 30) % span + span) % span;
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Draws one shiba into a small canvas (for buttons and menus).
  function drawIcon(iconCanvas, type, happy = false) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const size = iconCanvas.clientWidth || 64;
    iconCanvas.width = size * dpr;
    iconCanvas.height = size * dpr;
    const main = ctx;
    ctx = iconCanvas.getContext('2d');
    try {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawShiba(type, size / 2, size * 0.58, size * 0.34, 0, 0, 0, happy);
    } finally {
      ctx = main;
    }
  }

  return { resize, draw, toWorld, drawIcon, view };
}
