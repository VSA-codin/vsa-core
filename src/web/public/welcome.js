/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The welcome moment after sign-in: small particles gather into "Welcome back to VSA Core", hold for a breath, and scatter.
// It plays once, about two and a half seconds, and any key or tap ends it. With "reduce motion" on, the words just fade in and out.
// Nothing here talks to the server and nothing is stored. The helpers at the top are plain functions (tested without a browser).

(function (root) {
  const TIMELINE = { coverMs: 220, gatherStart: 160, gatherMs: 900, gatherSpread: 280, holdUntil: 1750, releaseMs: 520, releaseSpread: 220, endMs: 2650 };
  const MAX_PARTICLES = 7000;

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const easeOut = (t) => 1 - Math.pow(1 - clamp01(t), 3);
  const easeIn = (t) => Math.pow(clamp01(t), 3);

  // A small deterministic random source, so a layout can be checked.
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // The words in at most "maxLines" lines, split so that the longest line is as short as it can be
  // ("Welcome back" / "to VSA Core"). A tall screen asks for three lines, so the letters can be bigger.
  function splitLines(text, maxLines) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    const lines = Math.max(1, Math.min(maxLines || 2, words.length));
    if (lines === 1) return [words.join(' ')];
    const len = (a, b) => words.slice(a, b).join(' ').length;
    // best[k][i]: for the first i words in k lines, the shortest possible "longest line", then the fewest tiny lines (a lone "С" or "w")
    const tiny = (a, b) => (len(a, b) < 3 ? 1 : 0);
    const best = [];
    const cut = [];
    for (let k = 0; k <= lines; k++) { best.push(new Array(words.length + 1).fill(null)); cut.push(new Array(words.length + 1).fill(0)); }
    best[0][0] = { max: 0, tiny: 0 };
    for (let k = 1; k <= lines; k++) {
      for (let i = k; i <= words.length; i++) {
        for (let m = k - 1; m < i; m++) {
          const prev = best[k - 1][m];
          if (!prev) continue;
          const cand = { max: Math.max(prev.max, len(m, i)), tiny: prev.tiny + tiny(m, i) };
          const cur = best[k][i];
          if (!cur || cand.max < cur.max || (cand.max === cur.max && cand.tiny < cur.tiny)) { best[k][i] = cand; cut[k][i] = m; }
        }
      }
    }
    // fewer lines when they are about as short: "С возвращением" / "в VSA Core" reads better than "С" / "возвращением" / "в VSA Core"
    const target = best[lines][words.length].max * 1.25;
    let use = 1;
    while (use < lines && !(best[use][words.length] && best[use][words.length].max <= target)) use++;
    const out = [];
    let end = words.length;
    for (let k = use; k >= 1; k--) { const m = cut[k][end]; out.unshift(words.slice(m, end).join(' ')); end = m; }
    return out;
  }

  // alpha: a width*height array of 0..255 (the text drawn white on nothing). Returns the points [x0, y0, x1, y1, ...] on a grid
  // of "step" pixels where the text is drawn; if there are more than "max", an even share of them is kept.
  function pickTargets(alpha, width, height, step, max) {
    const all = [];
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        if (alpha[y * width + x] > 140) all.push(x, y);
      }
    }
    const count = all.length / 2;
    if (count <= max) return all;
    const keep = [];
    const every = count / max;
    for (let i = 0; i < max; i++) {
      const k = Math.floor(i * every) * 2;
      keep.push(all[k], all[k + 1]);
    }
    return keep;
  }

  // One particle: where it starts (far out), where it ends (a point of the text), and its own small delays.
  function makeParticle(random, tx, ty, width, height) {
    const angle = random() * Math.PI * 2;
    const far = Math.max(width, height) * (0.55 + random() * 0.45);
    const out = 60 + random() * Math.max(width, height) * 0.18;
    const away = random() * Math.PI * 2;
    return {
      tx, ty,
      sx: width / 2 + Math.cos(angle) * far, sy: height / 2 + Math.sin(angle) * far,
      ox: Math.cos(away) * out, oy: Math.sin(away) * out,
      delay: random() * TIMELINE.gatherSpread, rdelay: random() * TIMELINE.releaseSpread,
      tint: random() < 0.2 ? 1 : 0
    };
  }

  // Where a particle is at "ms" after the start, and how visible it is (0..1).
  function stateAt(p, ms, jitter) {
    const g = easeOut((ms - TIMELINE.gatherStart - p.delay) / TIMELINE.gatherMs);
    let x = p.sx + (p.tx - p.sx) * g;
    let y = p.sy + (p.ty - p.sy) * g;
    let alpha = 0.15 + 0.85 * g;
    if (ms > TIMELINE.holdUntil) {
      const r = easeIn((ms - TIMELINE.holdUntil - p.rdelay) / TIMELINE.releaseMs);
      x = p.tx + p.ox * r;
      y = p.ty + p.oy * r;
      alpha = 1 - r;
    } else if (g >= 1 && jitter) {
      x += jitter.x;
      y += jitter.y;
    }
    return { x, y, alpha };
  }

  const api = { TIMELINE, MAX_PARTICLES, rng, splitLines, pickTargets, makeParticle, stateAt, easeOut, easeIn };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || !root.document) return;

  // ---------- the player (browser only) ----------

  let running = null;

  function play(text, hooks) {
    const overlay = document.getElementById('welcome');
    const canvas = document.getElementById('welcome-canvas');
    const label = document.getElementById('welcome-text');
    const onCovered = (hooks && hooks.onCovered) || function () {};
    const onDone = (hooks && hooks.onDone) || function () {};
    if (!overlay || !canvas || running) { onCovered(); onDone(); return; }

    const reduced = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    label.textContent = text;
    overlay.hidden = false;
    // one frame later, so the fade in is a transition and not a jump
    root.requestAnimationFrame(() => overlay.classList.add('on'));

    let finished = false;
    let frame = 0;
    let covered = false;
    const timers = [];
    const cover = () => { if (!covered) { covered = true; onCovered(); } };
    function finish() {
      if (finished) return;
      finished = true;
      root.cancelAnimationFrame(frame);
      timers.forEach(clearTimeout);
      root.removeEventListener('keydown', finish, true);
      overlay.removeEventListener('pointerdown', finish);
      overlay.classList.remove('on');
      cover();
      timers.push(setTimeout(() => {
        overlay.hidden = true;
        overlay.classList.remove('static');
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        running = null;
        onDone();
      }, 280));
    }
    running = { finish };
    root.addEventListener('keydown', finish, true);
    overlay.addEventListener('pointerdown', finish);

    timers.push(setTimeout(cover, TIMELINE.coverMs));

    if (reduced || !canvas.getContext) {
      overlay.classList.add('static');
      timers.push(setTimeout(finish, 1300));
      return;
    }

    const dpr = Math.min(2, root.devicePixelRatio || 1);
    const W = Math.max(240, Math.floor(root.innerWidth * dpr));
    const H = Math.max(240, Math.floor(root.innerHeight * dpr));
    canvas.width = W;
    canvas.height = H;

    // the words, drawn once, to learn which points are "inside" the letters
    const lines = splitLines(text, H > W * 1.2 ? 3 : 2);
    const probe = document.createElement('canvas');
    probe.width = W;
    probe.height = H;
    const pctx = probe.getContext('2d');
    const family = '"Segoe UI Variable Display", "Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif';
    let size = Math.min(W * 0.16, 150 * dpr);
    pctx.font = '800 ' + size + 'px ' + family;
    const widest = Math.max.apply(null, lines.map((l) => pctx.measureText(l).width));
    if (widest > W * 0.86) size = size * (W * 0.86) / widest;
    pctx.font = '800 ' + size + 'px ' + family;
    pctx.fillStyle = '#fff';
    pctx.textAlign = 'center';
    pctx.textBaseline = 'middle';
    const lineH = size * 1.12;
    lines.forEach((l, i) => pctx.fillText(l, W / 2, H / 2 + (i - (lines.length - 1) / 2) * lineH));
    const data = pctx.getImageData(0, 0, W, H).data;
    const alpha = new Uint8Array(W * H);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
    const step = Math.max(2, Math.round(size / 46));
    const points = pickTargets(alpha, W, H, step, MAX_PARTICLES);

    const random = rng(20261130);
    const particles = [];
    // a little scatter inside each grid cell, so the letters look like dust and not like a screen of dots
    for (let i = 0; i < points.length; i += 2) particles.push(makeParticle(random, points[i] + (random() - 0.5) * step, points[i + 1] + (random() - 0.5) * step, W, H));
    const dot = Math.max(1.3, size / 85);

    const ctx = canvas.getContext('2d');
    const started = performance.now();
    function draw(now) {
      if (finished) return;
      const ms = now - started;
      ctx.clearRect(0, 0, W, H);
      const jitter = { x: Math.sin(ms / 230) * dpr * 0.5, y: Math.cos(ms / 190) * dpr * 0.5 };
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const s = stateAt(p, ms, jitter);
        if (s.alpha <= 0.01) continue;
        ctx.globalAlpha = s.alpha;
        ctx.fillStyle = p.tint ? '#5fd6ff' : '#ffffff';
        ctx.fillRect(s.x, s.y, dot, dot);
      }
      ctx.globalAlpha = 1;
      if (ms >= TIMELINE.endMs) { finish(); return; }
      frame = root.requestAnimationFrame(draw);
    }
    frame = root.requestAnimationFrame(draw);
  }

  root.vsaWelcome = { play };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
