/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// The part of the panel that runs INSIDE a module's page (a sandboxed frame, see src/web/module-frame.js).
// It gives the module the small `api` it always had and `window.vsaCore.registerModule`, and talks to the panel only through ONE message
// channel with a fixed set of messages (protocol 1). It cannot reach the panel's page, cookies, storage or tokens: the frame has an opaque
// origin and no allow-same-origin. The panel checks every message (src/web/public/app.js, "module frames").
//
// Messages to the panel (port):  hello | req | art | badge | download | height | registered
// Messages from the panel:       init | res | art-res | lang | visible | show
(function () {
  'use strict';
  const meta = document.querySelector('meta[name="vsa-frame"]');
  const parts = meta ? String(meta.getAttribute('content')).split('|') : [];
  const MOD_ID = parts[0] || '';
  const NONCE = parts[1] || '';
  const I18N = window.VsaI18n;
  const state = { language: 'en', timeZone: null, artwork: false, visible: false, ready: false };
  const listeners = [];
  const pending = new Map();
  let port = null;
  let nextId = 1;
  let def = null;
  let translations = {};
  let rendered = false;
  let started = false;

  const post = (message) => { if (port) port.postMessage(message); };
  const t = (key, vars) => {
    const table = translations[state.language];
    if (table && Object.prototype.hasOwnProperty.call(table, key)) return I18N.interpolate(table[key], vars);
    return I18N.t(state.language, key, vars);
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const bold = (parent, text) => { parent.appendChild(el('b', null, text)); };

  function duration(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 90) return t('{n} s', { n: s });
    const m = Math.round(s / 60);
    if (m < 90) return t('{n} min', { n: m });
    const h = Math.floor(m / 60);
    const rest = m % 60;
    if (h < 48) return rest ? t('{h} h {m} min', { h, m: rest }) : t('{n} h', { n: h });
    const d = Math.floor(h / 24);
    return (h % 24) ? t('{d} d {h} h', { d, h: h % 24 }) : t('{n} d', { n: d });
  }

  // ---- requests to the panel (the module's own endpoints only; the panel adds the module id) ----
  function request(method, path, body) {
    return new Promise((resolve, reject) => {
      if (!port) { reject(new Error('The panel is not connected.')); return; }
      const id = nextId++;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('The panel did not answer in time.')); }, 100000);
      pending.set(id, { resolve, reject, timer });
      post({ t: 'req', id, method, path: String(path), body: body === undefined ? null : body });
    });
  }

  // ---- game pictures: the panel fetches them and hands over a small data URL ----
  function initials(name) {
    const words = String(name || '').match(/[A-Za-z0-9]+/g) || [];
    if (words.length === 0) return '#';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  const artFailed = new Set();
  function art(appid, name, size) {
    const box = el('span', 'art ' + size);
    box.setAttribute('aria-hidden', 'true');
    box.style.setProperty('--h', String((appid * 47) % 360));
    box.appendChild(el('span', 'mono', initials(name)));
    if (state.artwork && !artFailed.has(appid) && Number.isInteger(appid) && appid > 0) {
      request('ART', String(appid)).then((url) => {
        const img = document.createElement('img');
        img.alt = '';
        img.decoding = 'async';
        img.addEventListener('error', () => { artFailed.add(appid); img.remove(); });
        img.src = url;
        box.appendChild(img);
      }, () => { artFailed.add(appid); });
    }
    return box;
  }

  async function copy(text) {
    const value = String(text);
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(value); return true; }
    } catch (e) { /* fall through to the old way */ }
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', '');
    area.className = 'offscreen';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(area);
    return ok;
  }

  // An in-page question instead of window.confirm (a frame without allow-modals cannot show the browser's own).
  function confirmDialog(text) {
    return new Promise((resolve) => {
      const shade = el('div', 'mconfirm');
      shade.setAttribute('role', 'alertdialog');
      const box = el('div', 'mconfirm-box');
      box.appendChild(el('p', null, String(text)));
      const row = el('div', 'mtools');
      const yes = el('button', 'danger', t('Yes'));
      const no = el('button', null, t('Cancel'));
      const done = (v) => { shade.remove(); resolve(v); };
      yes.addEventListener('click', () => done(true));
      no.addEventListener('click', () => done(false));
      row.appendChild(yes); row.appendChild(no); box.appendChild(row); shade.appendChild(box);
      document.body.appendChild(shade);
      no.focus();
    });
  }

  const NS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs, text) {
    const node = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach((k) => node.setAttribute(k, String(attrs[k])));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function niceMax(v) {
    if (!(v > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const n = v / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  }

  // Draws a line or bar chart as SVG that scales with its box (no fixed pixel width, so it never overflows a phone).
  // opts: { labels: [text], series: [{ name, values: [number | null] }], height, unit, label (accessible summary), format(n) }
  // A null value is a gap (no measurement), never a zero.
  function drawChart(parent, kind, opts) {
    const W = 640;
    const H = Math.max(120, Math.min(360, opts.height || 200));
    const left = 44; const right = 12; const top = 10; const bottom = 26;
    const labels = opts.labels || [];
    const series = (opts.series || []).slice(0, 4);
    const all = [];
    series.forEach((s) => s.values.forEach((v) => { if (Number.isFinite(v)) all.push(v); }));
    const max = niceMax(opts.max !== undefined ? opts.max : Math.max(0, ...all));
    const fmt = opts.format || ((n) => String(Math.round(n * 10) / 10));
    const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'mchart', role: 'img', preserveAspectRatio: 'xMidYMid meet' });
    svg.setAttribute('aria-label', opts.label || '');
    const plotW = W - left - right; const plotH = H - top - bottom;
    const y = (v) => top + plotH - (v / max) * plotH;
    for (let i = 0; i <= 4; i++) {
      const v = (max / 4) * i;
      svg.appendChild(svgEl('line', { x1: left, x2: W - right, y1: y(v), y2: y(v), class: 'grid' }));
      svg.appendChild(svgEl('text', { x: left - 6, y: y(v) + 4, 'text-anchor': 'end' }, fmt(v)));
    }
    const n = Math.max(1, labels.length);
    const x = (i) => left + (kind === 'bar' ? (plotW / n) * (i + 0.5) : (n === 1 ? plotW / 2 : (plotW / (n - 1)) * i));
    [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i && labels[v] !== undefined).forEach((i) => {
      svg.appendChild(svgEl('text', { x: x(i), y: H - 8, 'text-anchor': i === 0 && kind !== 'bar' ? 'start' : (i === n - 1 && kind !== 'bar' ? 'end' : 'middle') }, labels[i]));
    });
    series.forEach((s, si) => {
      if (kind === 'bar') {
        const slot = plotW / n; const bw = Math.max(2, Math.min(28, (slot * 0.7) / series.length));
        s.values.forEach((v, i) => {
          if (!Number.isFinite(v)) return;
          const bar = svgEl('rect', { x: x(i) - (bw * series.length) / 2 + bw * si, y: y(v), width: bw, height: Math.max(1, top + plotH - y(v)), class: 'bar s' + si });
          bar.appendChild(svgEl('title', {}, (labels[i] || '') + ' · ' + s.name + ': ' + fmt(v) + (opts.unit ? ' ' + opts.unit : '')));
          svg.appendChild(bar);
        });
      } else {
        let d = ''; let pen = false;
        s.values.forEach((v, i) => {
          if (!Number.isFinite(v)) { pen = false; return; }
          d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1) + ' ';
          pen = true;
        });
        if (d) svg.appendChild(svgEl('path', { d: d.trim(), class: 'line s' + si, fill: 'none' }));
        s.values.forEach((v, i) => {
          if (!Number.isFinite(v) || n > 60) return;
          const dot = svgEl('circle', { cx: x(i), cy: y(v), r: 3, class: 'dot s' + si });
          dot.appendChild(svgEl('title', {}, (labels[i] || '') + ' · ' + s.name + ': ' + fmt(v) + (opts.unit ? ' ' + opts.unit : '')));
          svg.appendChild(dot);
        });
      }
    });
    const box = el('div', 'mchart-box');
    box.appendChild(svg);
    if (series.length > 1) {
      const legend = el('div', 'mchart-legend');
      series.forEach((s, si) => { const item = el('span', 's' + si, s.name); legend.appendChild(item); });
      box.appendChild(legend);
    }
    parent.appendChild(box);
    return box;
  }


  const api = {
    copy,
    confirm: confirmDialog,
    download: (name, text, type) => { post({ t: 'download', name: String(name), text: String(text), type: String(type || 'text/plain;charset=utf-8') }); },
    badge: (n) => { post({ t: 'badge', n: Number.isFinite(n) ? n : 0 }); },
    lineChart: (parent, opts) => drawChart(parent, 'line', opts),
    barChart: (parent, opts) => drawChart(parent, 'bar', opts),
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body || {}),
    el, bold, duration, art,
    language: () => state.language,
    timeZone: () => state.timeZone,
    t,
    onLanguageChange: (callback) => { if (typeof callback === 'function') listeners.push(callback); },
    visible: () => state.visible
  };

  function renderNow() {
    if (rendered || !def || !state.ready) return;
    rendered = true;
    const root = document.getElementById('root');
    try { def.render(root, api); } catch (e) { root.textContent = t('This module failed to start: {error}', { error: e.message }); }
  }
  function startNow() {
    if (started || !def || !state.ready) return;
    started = true;
    if (typeof def.start === 'function') { try { def.start(api); } catch (e) { /* a broken start must not break the page */ } }
  }

  window.vsaCore = {
    registerModule(d) {
      if (def || !d || d.id !== MOD_ID || typeof d.render !== 'function') return;
      def = d;
      translations = d.translations && typeof d.translations === 'object' ? d.translations : {};
      post({ t: 'registered' });
      startNow();
      if (state.shown) renderNow();
    }
  };

  function onPort(ev) {
    const m = ev.data;
    if (!m || typeof m !== 'object') return;
    if (m.t === 'init') {
      state.language = typeof m.language === 'string' ? m.language : 'en';
      state.timeZone = typeof m.timeZone === 'string' ? m.timeZone : null;
      state.artwork = m.artwork === true;
      if (m.theme === 'dark' || m.theme === 'light') document.documentElement.setAttribute('data-theme', m.theme); else document.documentElement.removeAttribute('data-theme');
      document.documentElement.lang = state.language;
      state.ready = true;
      startNow();
      if (state.shown) renderNow();
    } else if (m.t === 'show') {
      state.shown = true;
      renderNow();
    } else if (m.t === 'visible') {
      state.visible = m.value === true;
    } else if (m.t === 'lang') {
      state.language = typeof m.language === 'string' ? m.language : state.language;
      state.timeZone = typeof m.timeZone === 'string' ? m.timeZone : state.timeZone;
      if (typeof m.artwork === 'boolean') state.artwork = m.artwork;
      if (m.theme === 'dark' || m.theme === 'light') document.documentElement.setAttribute('data-theme', m.theme); else document.documentElement.removeAttribute('data-theme');
      document.documentElement.lang = state.language;
      listeners.slice().forEach((cb) => { try { cb(); } catch (e) { /* ignore */ } });
    } else if (m.t === 'res') {
      const call = pending.get(m.id);
      if (!call) return;
      pending.delete(m.id);
      clearTimeout(call.timer);
      if (m.ok) call.resolve(m.body);
      else call.reject(Object.assign(new Error(typeof m.error === 'string' ? m.error : 'Request failed.'), { status: m.status }));
    }
  }

  window.addEventListener('message', (ev) => {
    if (port || ev.source !== window.parent) return;
    const d = ev.data;
    if (!d || d.t !== 'vsa-init' || d.v !== 1 || !ev.ports || ev.ports.length !== 1) return;
    port = ev.ports[0];
    port.onmessage = onPort;
    post({ t: 'hello', v: 1, id: MOD_ID, nonce: NONCE });
    // the page's height, so the panel can size the frame (the page scrolls, not the frame)
    if (typeof ResizeObserver === 'function') {
      let last = 0;
      new ResizeObserver(() => {
        const h = Math.ceil(document.documentElement.scrollHeight);
        if (h !== last) { last = h; post({ t: 'height', px: h }); }
      }).observe(document.body);
    }
  });
})();
