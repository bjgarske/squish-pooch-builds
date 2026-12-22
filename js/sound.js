// Sounds. Every sound is either made on the fly by a little synthesizer (no
// files needed) or played from a file you drop in web/sounds/. Which one is
// picked comes from data/sounds.json.

export function createSound(config) {
  let ctx = null;
  let master = null;
  let muted = false;
  try { muted = localStorage.getItem('squish-pooch-muted') === '1'; } catch { /* storage blocked */ }
  const buffers = {};
  const lastPlayed = {};

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = config.volume ?? 0.6;
    master.connect(ctx.destination);
    // load any sound files
    for (const [name, def] of Object.entries(config)) {
      if (def && typeof def === 'object' && def.file) {
        fetch(def.file)
          .then((r) => r.arrayBuffer())
          .then((buf) => ctx.decodeAudioData(buf))
          .then((audio) => { buffers[name] = audio; })
          .catch(() => console.warn(`Could not load sound ${def.file}; using the built-in one`));
      }
    }
    return ctx;
  }

  // ---- tiny synth helpers ----
  function tone({ type = 'sine', from, to = from, dur = 0.2, vol = 0.3, delay = 0, attack = 0.005 }) {
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  function noise({ dur = 0.15, vol = 0.3, freq = 800, q = 1, delay = 0 }) {
    const t = ctx.currentTime + delay;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = vol;
    src.connect(f).connect(g).connect(master);
    src.start(t);
  }

  const synths = {
    boing: () => { tone({ type: 'sine', from: 180, to: 520, dur: 0.18, vol: 0.35 }); tone({ type: 'triangle', from: 520, to: 260, dur: 0.25, vol: 0.2, delay: 0.12 }); },
    squeak: () => { const f = 900 + Math.random() * 300; tone({ type: 'square', from: f, to: f * 1.8, dur: 0.09, vol: 0.12 }); tone({ type: 'sine', from: f * 1.8, to: f * 1.2, dur: 0.12, vol: 0.15, delay: 0.08 }); },
    crunch: () => { noise({ dur: 0.18, vol: 0.5, freq: 1200, q: 0.8 }); noise({ dur: 0.12, vol: 0.3, freq: 400, delay: 0.04 }); },
    thud: (e) => { const v = Math.min(0.45, 0.08 + (e?.impact ?? 4) * 0.03); tone({ type: 'sine', from: 140, to: 60, dur: 0.15, vol: v }); noise({ dur: 0.06, vol: v * 0.5, freq: 300 }); },
    pop: () => { tone({ type: 'sine', from: 600, to: 1400, dur: 0.07, vol: 0.25 }); noise({ dur: 0.05, vol: 0.15, freq: 3000, delay: 0.02 }); },
    sparkle: () => { [1200, 1600, 2000, 2600].forEach((f, i) => tone({ type: 'triangle', from: f, dur: 0.12, vol: 0.12, delay: i * 0.05 })); },
    yip: () => { tone({ type: 'sawtooth', from: 700, to: 1100, dur: 0.06, vol: 0.08 }); tone({ type: 'sawtooth', from: 1100, to: 650, dur: 0.1, vol: 0.08, delay: 0.06 }); },
    fanfare: () => { [523, 659, 784, 1046].forEach((f, i) => tone({ type: 'triangle', from: f, dur: i === 3 ? 0.5 : 0.16, vol: 0.25, delay: i * 0.14 })); },
    boom: () => { noise({ dur: 0.3, vol: 0.55, freq: 250, q: 0.7 }); tone({ type: 'sine', from: 220, to: 60, dur: 0.3, vol: 0.4 }); [900, 1300, 1700].forEach((f, i) => tone({ type: 'triangle', from: f, dur: 0.08, vol: 0.1, delay: 0.08 + i * 0.05 })); },
    wah: () => { [392, 370, 349, 330].forEach((f, i) => tone({ type: 'triangle', from: f, to: f * 0.97, dur: i === 3 ? 0.6 : 0.25, vol: 0.2, delay: i * 0.28 })); },
  };

  function play(name, event) {
    if (muted || !ensure()) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = performance.now();
    if (now - (lastPlayed[name] ?? 0) < 70) return; // don't stack the same sound
    lastPlayed[name] = now;
    const def = config[name];
    if (!def) return;
    if (buffers[name]) {
      const src = ctx.createBufferSource();
      src.buffer = buffers[name];
      src.connect(master);
      src.start();
      return;
    }
    const synth = synths[def.synth ?? name];
    if (synth) synth(event);
  }

  return {
    unlock: () => { if (ensure() && ctx.state === 'suspended') ctx.resume().catch(() => {}); },
    play,
    get muted() { return muted; },
    toggle() {
      muted = !muted;
      try { localStorage.setItem('squish-pooch-muted', muted ? '1' : '0'); } catch { /* storage blocked */ }
      return muted;
    },
  };
}
