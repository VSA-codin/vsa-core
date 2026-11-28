/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Everything that comes from the server is rendered with textContent, never as HTML.
// Nothing is stored in the browser: the session is an HttpOnly cookie set by the server.
(function () {
  const $ = (id) => document.getElementById(id);
  const VIEWS = ['overview', 'games', 'farming', 'stats', 'machine', 'free', 'add', 'settings', 'log']; // add-on modules append 'mod-<id>'
  const POLL_MS = 5000;
  const SETTINGS_REFRESH_MS = 30000; // settings change rarely; they were fetched on every poll
  const LIST_LIMIT = 300;
  const LOG_LIMIT = 600;
  const SEGMENT_LIMIT = 24;
  const MIN_ROTATION_H = 0.5;
  const MAX_ROTATION_H = 168;

  const PRESET_HOURS = [0.5, 1, 3, 6, 12, 24, 72];

  // Texts come from i18n.js. English is the source language and the fallback for anything missing.
  const I18N = window.VsaI18n;
  const ui = { language: 'en', timeZone: null };
  const t = (key, vars) => I18N.t(ui.language, key, vars);

  const app = {
    view: 'overview',
    startedAt: 0,
    accounts: [],
    idle: null,          // saved settings from the server
    farm: null,
    libraries: new Map(), // account id -> { games, names, at, loading }
    logLines: [],
    signature: '',
    lanes: [],
    pollTimer: null,
    tickTimer: null,
    theme: 'system',
    artwork: false,
    persona: 'invisible',
    overrides: new Map(),
    // Overview toolbar: search, filter, sort and the selection (by masked login, stable when accounts come and go)
    tools: { query: '', filter: 'all', sort: 'default', selected: new Set(), builtFor: null, nodes: null }
  };

  // scope: null = the settings for everyone, otherwise the id of one account. own: that account has its own games and rotation.
  const form = { selected: [], libraryAccount: 0, listSignature: '', rows: new Map(), scope: null, own: false };
  const OWN_KEYS = ['mode', 'selectedApps', 'batchSize', 'rotateHours'];

  // ---------- small helpers ----------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function bold(parent, text) {
    parent.appendChild(el('b', null, text));
  }

  // Puts a translated sentence into an element. {name} placeholders are replaced by text, or by a node
  // (for example a <b>), so translations may reorder them.
  function fill(parent, template, vars) {
    String(template).split(/(\{\w+\})/).forEach((part) => {
      const m = /^\{(\w+)\}$/.exec(part);
      if (!m) { if (part) parent.appendChild(document.createTextNode(part)); return; }
      const v = vars ? vars[m[1]] : undefined;
      parent.appendChild(v instanceof Node ? v : document.createTextNode(v === undefined ? part : String(v)));
    });
  }

  const strong = (text) => el('b', null, String(text));

  // Static texts in index.html: data-i18n (the element's English text is the key) and
  // data-i18n-attrs="title,aria-label,placeholder" (the English attribute values are the keys).
  function translateStatic() {
    document.documentElement.lang = ui.language;
    document.querySelectorAll('[data-i18n]').forEach((node) => {
      if (node.dataset.en === undefined) node.dataset.en = node.textContent;
      node.textContent = t(node.dataset.en);
    });
    document.querySelectorAll('[data-i18n-attrs]').forEach((node) => {
      node.dataset.i18nAttrs.split(',').forEach((attr) => {
        const key = 'en' + attr.replace(/-/g, '');
        if (node.dataset[key] === undefined) node.dataset[key] = node.getAttribute(attr) || '';
        node.setAttribute(attr, t(node.dataset[key]));
      });
    });
  }

  async function api(path, options) {
    const res = await fetch(path, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, options));
    let data = null;
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (res.status === 401 && path !== '/api/login') {
      showLogin();
      throw Object.assign(new Error('Not signed in.'), { signedOut: true });
    }
    if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
    return data;
  }

  function post(path, body) {
    return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  }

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

  function hoursLabel(hours) {
    return duration(hours * 3600 * 1000);
  }

  function initials(name, appid) {
    const words = String(name || '').match(/[A-Za-z0-9]+/g) || [];
    if (words.length === 0) return '#';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[1][0]).toUpperCase();
  }

  // Game picture: a letter tile first, replaced by the real image when the server has one.
  // The image comes from this panel's own address (the server downloads and caches it).
  const artFailed = new Set();

  function art(appid, name, size) {
    const box = el('span', 'art ' + size);
    box.setAttribute('aria-hidden', 'true');
    box.style.setProperty('--h', String((appid * 47) % 360));
    box.appendChild(el('span', 'mono', initials(name, appid)));

    if (app.artwork && !artFailed.has(appid)) {
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.addEventListener('error', () => { artFailed.add(appid); img.remove(); });
      img.src = '/api/art/' + appid;
      box.appendChild(img);
    }
    return box;
  }

  // ---------- views, theme, status ----------

  function showView(name) {
    if (!VIEWS.includes(name)) name = 'overview';
    app.view = name;
    app.settingsAt = 0; // a view you open should show current settings
    VIEWS.forEach((v) => { $('view-' + v).hidden = v !== name; });
    document.querySelectorAll('nav a').forEach((a) => {
      if (a.dataset.view === name) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    if (name === 'log') refreshLogs();
    if (name === 'games') renderGames();
    if (name === 'farming') { farmSig = ''; renderFarming(); }
    if (name === 'stats') loadStats();
    if (name === 'machine' || name === 'free') loadSystem();
    qrPoll(name === 'add');
    if (name === 'settings') renderSettings();
    if (name.startsWith('mod-')) showModule(name.slice(4));
  }

  function applyTheme() {
    const root = document.documentElement;
    if (app.theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', app.theme);
    $('theme-label').textContent = app.theme === 'system' ? t('System theme') : (app.theme === 'dark' ? t('Dark theme') : t('Light theme'));
  }

  function setLive(ok, text) {
    const live = $('live');
    live.className = 'live ' + (ok ? 'ok' : 'bad');
    $('live-text').textContent = text;
  }

  function showLogin() {
    clearInterval(app.pollTimer);
    clearInterval(app.tickTimer);
    app.pollTimer = null;
    app.tickTimer = null;
    app.signature = '';
    $('app').hidden = true;
    $('login').hidden = false;
  }

  function showApp() {
    $('login').hidden = true;
    $('app').hidden = false;
  }

  // ---------- libraries (names for the app IDs) ----------

  function libraryOf(id) {
    let lib = app.libraries.get(id);
    if (!lib) {
      lib = { games: [], names: new Map(), at: 0, loading: false };
      app.libraries.set(id, lib);
    }
    return lib;
  }

  async function ensureLibrary(id, force) {
    const lib = libraryOf(id);
    if (lib.loading) return;
    if (!force && (lib.games.length > 0 || Date.now() - lib.at < 15000)) return;
    lib.loading = true;
    try {
      const data = await api('/api/accounts/' + id + '/library');
      lib.games = data.games;
      lib.names = new Map(data.games.map((g) => [g.appid, g.name]));
    } catch (e) {
      if (e.signedOut) return;
    } finally {
      lib.at = Date.now();
      lib.loading = false;
    }
    app.signature = ''; // names arrived: redraw
    farmSig = '';
    if (app.view === 'games') renderLibraryPicker();
    if (app.view === 'farming') renderFarming();
    renderOverview();
    renderPlan();
  }

  function nameOf(accountId, appid) {
    const name = libraryOf(accountId).names.get(appid);
    return name || ('App ' + appid);
  }

  // ---------- account pictures ----------

  const AVATAR_COLORS = [190, 210, 250, 285, 330, 20, 45, 150];

  function initialOf(name) {
    const chars = Array.from(String(name || '?').trim());
    return (chars[0] || '?').toUpperCase();
  }

  // A round picture: the Steam profile picture when the process has it (served from this panel), otherwise the
  // first letter of the name on a colour taken from the name. Never an address outside this panel.
  function avatarNode(a, size) {
    const wrap = el('span', 'avatar');
    wrap.style.setProperty('--size', size + 'px');
    const name = profileName(a);
    let sum = 0;
    for (const ch of name) sum = (sum * 31 + ch.codePointAt(0)) % 360;
    wrap.style.setProperty('--hue', String(AVATAR_COLORS[sum % AVATAR_COLORS.length]));
    wrap.appendChild(el('span', 'avatar-letter', initialOf(name)));
    if (app.artwork && a.avatar && a.id !== undefined) {
      const img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      img.addEventListener('error', () => img.remove());
      img.src = '/api/accounts/' + a.id + '/avatar?v=' + encodeURIComponent(a.avatar);
      wrap.appendChild(img);
    }
    return wrap;
  }

  // The name shown for an account everywhere in the panel: the public Steam profile name. The server falls back to
  // the masked login while Steam has not sent the name yet; that is never shown, a neutral label stands in.
  function profileName(a) {
    const n = a && typeof a.name === 'string' ? a.name.trim() : '';
    if (n && n !== a.account) return n;
    return t('Steam profile {n}', { n: a && a.id !== undefined ? Number(a.id) + 1 : '' }).trim();
  }

  // ---------- overview ----------

  function statusLine(a, state) {
    switch (a.status) {
      case 'paused':
        if (a.pausedBy === 'limit') return [t('Hour limit reached'), ' ' + t('Still signed in. Raise or remove the limit in Settings to continue.')];
        if (a.pausedBy === 'schedule') return [t('Outside active hours'), ' ' + t('Still signed in. Playing starts again with the active hours.')];
        return [t('Paused'), ' ' + t('Still signed in. Resume to start playing again.')];
      case 'blocked': return [t('Waiting'), ' ' + t('Steam reports this account playing somewhere else, so nothing is started here.')];
      case 'needs-login': return [t('Signed out'), ' ' + t('Steam no longer accepts the saved login. Run vsa-idle login for this account.')];
      case 'stopped': return [t('Stopped'), ''];
      case 'connecting': return [t('Connecting'), ''];
      case 'reconnecting': return [t('Reconnecting'), ''];
      default:
        if (a.mode === 'farming') return [t('Farming cards'), a.dropsLeft === null ? '' : ' ' + t('Card drops left: {n}.', { n: a.dropsLeft })];
        if (a.mode === 'idling') return [t('Idling hours'), ''];
        return [t('Online'), ' ' + t('Nothing to play yet.')];
    }
  }

  function signatureOf() {
    const libs = [...app.libraries.entries()].map(([id, l]) => id + ':' + l.games.length).join(',');
    return JSON.stringify(app.accounts) + '|' + libs + '|' + JSON.stringify(app.farm) + '|' + (app.idle ? app.idle.rotateHours : '');
  }

  function renderOverview() {
    const box = $('lanes');
    box.textContent = '';
    app.lanes = [];

    if (app.accounts.length === 0) {
      const empty = el('div', 'empty');
      bold(empty, t('No accounts are running.') + ' ');
      fill(empty, t('Sign in from a terminal with {cmd}, then restart vsa-idle.'), { cmd: el('code', null, 'vsa-idle login') });
      box.appendChild(empty);
    }

    renderTools();
    const shown = visibleAccounts();
    if (app.accounts.length > 0 && shown.length === 0) box.appendChild(el('div', 'empty', t('No account matches the search or filter.')));

    shown.forEach((a) => {
      const lane = el('article', 'lane tile');

      const head = el('header', 'lane-head');
      const pick = el('input', 'pick');
      pick.type = 'checkbox';
      pick.checked = app.tools.selected.has(a.account);
      pick.setAttribute('aria-label', t('Select {name}', { name: profileName(a) }));
      pick.addEventListener('change', () => {
        if (pick.checked) app.tools.selected.add(a.account); else app.tools.selected.delete(a.account);
        renderToolsState();
      });
      head.appendChild(pick);
      head.appendChild(avatarNode(a, 30));
      head.appendChild(el('span', 'lamp ' + a.status));
      head.appendChild(el('h3', null, profileName(a)));
      const [lead, rest] = statusLine(a);
      const state = el('span', 'state');
      bold(state, lead);
      if (rest) state.appendChild(document.createTextNode(rest));
      lane.appendChild(head);
      lane.appendChild(state);
      const actions = el('div', 'tile-actions');

      if (a.status !== 'needs-login' && a.status !== 'stopped') {
        const paused = a.status === 'paused';
        const btn = el('button', null, paused ? t('Resume') : t('Pause'));
        btn.type = 'button';
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try { await post('/api/accounts/' + a.id + '/' + (paused ? 'resume' : 'pause')); } catch (e) { showBanner(e.message); }
          refresh();
        });
        actions.appendChild(btn);
      }

      const meta = el('div', 'lane-meta');
      if (typeof a.loginDaysLeft === 'number') {
        meta.appendChild(el('span', a.loginDaysLeft < 14 ? 'soon' : null, a.loginDaysLeft <= 0 ? t('The login expires today.') : t('Login valid for {n} more days.', { n: a.loginDaysLeft })));
      }
      if (a.group) meta.appendChild(el('span', 'group-tag', a.group));
      if (a.note) meta.appendChild(el('span', 'acct-note', a.note));
      actions.appendChild(removeButton(a));
      lane.appendChild(meta);

      const ref = { account: a, fill: null, note: null };
      const rotating = a.nextPlanAt && (a.mode === 'idling' || a.mode === 'farming') && a.status !== 'paused';
      const total = a.batch ? a.batch.total : 0;

      if (rotating && (a.mode === 'farming' || total > 1)) {
        const cycle = el('div', 'cycle');
        cycle.setAttribute('role', 'img');
        if (a.mode === 'idling' && total <= SEGMENT_LIMIT) {
          cycle.setAttribute('aria-label', t('Batch {a} of {b}', { a: a.batch.index, b: total }));
          for (let i = 1; i <= total; i++) {
            const seg = el('i', i < a.batch.index ? 'done' : (i === a.batch.index ? 'now' : ''));
            if (i === a.batch.index) {
              ref.fill = el('b');
              seg.appendChild(ref.fill);
            }
            cycle.appendChild(seg);
          }
        } else {
          cycle.classList.add('single');
          cycle.setAttribute('aria-label', t('Time until the next change'));
          const seg = el('i', 'now');
          ref.fill = el('b');
          seg.appendChild(ref.fill);
          cycle.appendChild(seg);
        }
        lane.appendChild(cycle);
      }

      ref.note = el('p', 'cycle-note');
      lane.appendChild(ref.note);

      lane.appendChild(actions);
      app.lanes.push(ref);
      box.appendChild(lane);
    });

    const farm = $('farm-note');
    if (app.farm) {
      farm.textContent = app.farm.enabled
        ? t('Card farming is on: up to {n} games at once, drops are checked every {m} min.', { n: app.farm.simultaneous, m: app.farm.recheckMinutes })
        : t('Card farming is off. Turn it on on the Farming page.');
    }

    tick();
  }

  // ---------- overview toolbar: search, filter, sort, bulk actions, remove ----------

  const STATUS_ORDER = ['needs-login', 'reconnecting', 'connecting', 'blocked', 'paused', 'online', 'stopped'];
  const filterOptions = () => [['all', t('All accounts')], ['active', t('Playing')], ['paused', t('Paused')], ['problem', t('Need attention')]];
  const sortOptions = () => [['default', t('Order: as started')], ['name', t('Order: name')], ['status', t('Order: problems first')], ['login', t('Order: login expires soonest')]];
  const CS_APP = 730; // Counter-Strike 2 (the app ID Steam uses for it)

  function matchesFilter(a, filter) {
    if (filter === 'active') return a.status === 'online';
    if (filter === 'paused') return a.status === 'paused';
    if (filter === 'problem') return ['needs-login', 'reconnecting', 'connecting', 'blocked'].includes(a.status);
    return true;
  }

  function visibleAccounts() {
    const { query, filter, sort } = app.tools;
    const q = query.trim().toLowerCase();
    const list = app.accounts.filter((a) => matchesFilter(a, filter) && (!q || profileName(a).toLowerCase().includes(q) || (a.group || '').toLowerCase().includes(q) || (a.note || '').toLowerCase().includes(q)));
    if (sort === 'name') list.sort((x, y) => profileName(x).localeCompare(profileName(y), ui.language));
    else if (sort === 'status') list.sort((x, y) => STATUS_ORDER.indexOf(x.status) - STATUS_ORDER.indexOf(y.status));
    else if (sort === 'login') list.sort((x, y) => (x.loginDaysLeft === null || x.loginDaysLeft === undefined ? 1e9 : x.loginDaysLeft) - (y.loginDaysLeft === null || y.loginDaysLeft === undefined ? 1e9 : y.loginDaysLeft));
    return list;
  }

  function toolButton(text, onClick, className) {
    const b = el('button', className || null, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  function renderTools() {
    const box = $('lanes-tools');
    if (!box) return;
    box.hidden = app.accounts.length === 0;
    if (app.tools.builtFor === ui.language && app.tools.nodes) { renderToolsState(); return; }

    box.textContent = '';
    const nodes = {};
    const row = el('div', 'tools-row');

    nodes.search = el('input');
    nodes.search.type = 'search';
    nodes.search.maxLength = 64;
    nodes.search.placeholder = t('Search accounts');
    nodes.search.setAttribute('aria-label', t('Search accounts'));
    nodes.search.value = app.tools.query;
    nodes.search.addEventListener('input', () => { app.tools.query = nodes.search.value; renderOverview(); });
    row.appendChild(nodes.search);

    nodes.filter = selectOf(filterOptions(), app.tools.filter);
    nodes.filter.setAttribute('aria-label', t('Show'));
    nodes.filter.addEventListener('change', () => { app.tools.filter = nodes.filter.value; renderOverview(); });
    row.appendChild(nodes.filter);

    nodes.sort = selectOf(sortOptions(), app.tools.sort);
    nodes.sort.setAttribute('aria-label', t('Order'));
    nodes.sort.addEventListener('change', () => { app.tools.sort = nodes.sort.value; renderOverview(); });
    row.appendChild(nodes.sort);

    row.appendChild(toolButton(t('Select shown'), () => { visibleAccounts().forEach((a) => app.tools.selected.add(a.account)); renderOverview(); }));
    nodes.count = el('span', 'tools-count');
    row.appendChild(nodes.count);
    box.appendChild(row);

    const bulkBar = el('div', 'tools-bulk');
    nodes.bulk = bulkBar;
    nodes.selected = el('b', 'tools-selected');
    bulkBar.appendChild(nodes.selected);
    bulkBar.appendChild(toolButton(t('Pause'), () => runBulk('pause')));
    bulkBar.appendChild(toolButton(t('Resume'), () => runBulk('resume')));
    bulkBar.appendChild(toolButton(t('Only Counter-Strike'), () => runBulk({ mode: 'selected', selectedApps: [CS_APP] })));
    bulkBar.appendChild(toolButton(t('Whole library'), () => runBulk({ mode: 'all', selectedApps: null })));
    nodes.ids = el('input');
    nodes.ids.type = 'text';
    nodes.ids.maxLength = 120;
    nodes.ids.placeholder = t('App IDs, e.g. 730, 440');
    nodes.ids.setAttribute('aria-label', t('App IDs, e.g. 730, 440'));
    bulkBar.appendChild(nodes.ids);
    bulkBar.appendChild(toolButton(t('Only these games'), () => {
      const text = nodes.ids.value.trim();
      const ids = /^\d{1,10}([\s,;]+\d{1,10})*$/.test(text) ? [...new Set(text.split(/[\s,;]+/).map(Number))].filter((n) => n > 0) : [];
      if (ids.length === 0 || ids.length > 200) { nodes.msg.textContent = t('Enter app IDs separated by commas.'); nodes.msg.className = 'msg bad'; return; }
      runBulk({ mode: 'selected', selectedApps: ids });
    }));
    nodes.limit = el('input');
    nodes.limit.type = 'number'; nodes.limit.min = '0.5'; nodes.limit.max = '100000'; nodes.limit.step = 'any';
    nodes.limit.placeholder = t('Hours');
    nodes.limit.setAttribute('aria-label', t('Hours'));
    bulkBar.appendChild(nodes.limit);
    const limitValue = () => {
      const h = Number(nodes.limit.value);
      if (!(h >= 0.5 && h <= 100000)) { nodes.msg.textContent = t('Enter the hours first (0.5 or more).'); nodes.msg.className = 'msg bad'; return null; }
      return h;
    };
    bulkBar.appendChild(toolButton(t('Stop accounts after these hours'), () => { const h = limitValue(); if (h !== null) runBulk({ stopAfterHours: h }); }));
    bulkBar.appendChild(toolButton(t('Stop the games above after these hours'), () => {
      const h = limitValue();
      const text = nodes.ids.value.trim();
      const ids = /^\d{1,10}([\s,;]+\d{1,10})*$/.test(text) ? [...new Set(text.split(/[\s,;]+/).map(Number))].filter((n) => n > 0) : [];
      if (h === null) return;
      if (ids.length === 0 || ids.length > 200) { nodes.msg.textContent = t('Enter app IDs separated by commas.'); nodes.msg.className = 'msg bad'; return; }
      runBulk({ goalsFor: ids, hours: h });
    }));
    bulkBar.appendChild(toolButton(t('Remove the limits'), () => runBulk({ stopAfterHours: null, goals: null }), 'quiet'));
    bulkBar.appendChild(toolButton(t('Clear selection'), () => { app.tools.selected.clear(); renderOverview(); }, 'quiet'));
    box.appendChild(bulkBar);
    bulkBar.appendChild(el('p', 'note', t('Accounts that do not own a chosen game idle nothing until you change it again.')));

    nodes.msg = el('p', 'msg');
    nodes.msg.setAttribute('role', 'status');
    box.appendChild(nodes.msg);

    app.tools.nodes = nodes;
    app.tools.builtFor = ui.language;
    renderToolsState();
  }

  function renderToolsState() {
    const n = app.tools.nodes;
    if (!n) return;
    // forget accounts that are gone
    const known = new Set(app.accounts.map((a) => a.account));
    [...app.tools.selected].forEach((label) => { if (!known.has(label)) app.tools.selected.delete(label); });
    n.bulk.hidden = app.tools.selected.size === 0;
    n.selected.textContent = t('{n} selected', { n: app.tools.selected.size });
    const shown = visibleAccounts().length;
    n.count.textContent = shown === app.accounts.length ? t('{n} accounts', { n: shown }) : t('Showing {a} of {b}', { a: shown, b: app.accounts.length });
  }

  async function runBulk(action) {
    const n = app.tools.nodes;
    const targets = app.accounts.filter((a) => app.tools.selected.has(a.account));
    let done = 0;
    const failed = [];
    n.msg.textContent = '';
    for (const a of targets) {
      try {
        if (action === 'pause') {
          if (a.status === 'paused' || a.status === 'needs-login' || a.status === 'stopped') continue;
          await post('/api/accounts/' + a.id + '/pause');
        } else if (action === 'resume') {
          if (a.status !== 'paused') continue;
          await post('/api/accounts/' + a.id + '/resume');
        } else if (action.goalsFor) {
          // add to the goals the account already has, do not replace them
          const current = (await api('/api/account-settings')).accounts.find((x) => x.id === a.id);
          const goals = Object.assign({}, current && current.override ? current.override.goals : {});
          action.goalsFor.forEach((appid) => { goals[String(appid)] = action.hours; });
          await post('/api/account-settings', { id: a.id, patch: { goals } });
        } else {
          await post('/api/account-settings', { id: a.id, patch: action });
        }
        done++;
      } catch (e) {
        if (e.signedOut) return;
        failed.push(profileName(a) + ': ' + e.message);
      }
    }
    n.msg.textContent = failed.length ? t('Done for {n} accounts. Failed: {list}', { n: done, list: failed.slice(0, 3).join('; ') }) : t('Done for {n} accounts.', { n: done });
    n.msg.className = 'msg ' + (failed.length ? 'bad' : 'ok');
    app.signature = '';
    refresh();
  }

  // Two clicks: the first one asks, the second one removes the saved login from this machine.
  function removeButton(a) {
    const btn = el('button', 'quiet', t('Remove'));
    btn.type = 'button';
    btn.title = t('Stops this account and deletes its saved login from this machine');
    let armed = null;
    btn.addEventListener('click', async () => {
      if (!armed) {
        btn.textContent = t('Really remove?');
        btn.classList.add('danger');
        armed = setTimeout(() => { armed = null; btn.textContent = t('Remove'); btn.classList.remove('danger'); }, 5000);
        return;
      }
      clearTimeout(armed);
      btn.disabled = true;
      try {
        await post('/api/accounts/remove', { id: a.id, label: a.account });
        app.tools.selected.delete(a.account);
      } catch (e) {
        if (!e.signedOut) showBanner(e.message);
      }
      app.signature = '';
      refresh();
    });
    return btn;
  }

  function intervalFor(a) {
    if (a.mode === 'farming') return app.farm ? app.farm.recheckMinutes * 60000 : 0;
    return app.idle ? app.idle.rotateHours * 3600000 : 0;
  }

  // Runs every second: countdowns and progress bars, nothing else.
  function tick() {
    const now = Date.now();

    if (app.statNext) {
      const next = app.accounts
        .filter((a) => a.nextPlanAt && a.nextPlanAt > now && a.status !== 'paused')
        .map((a) => a.nextPlanAt)
        .sort((x, y) => x - y)[0];
      app.statNext.textContent = next ? duration(next - now) : '–';
    }

    app.lanes.forEach((ref) => {
      const a = ref.account;
      let text = '';

      if (a.status === 'paused') text = '';
      else if (a.status === 'needs-login' || a.status === 'stopped') text = '';
      else if (!a.playing || a.playing.length === 0) text = '';
      else if (!a.nextPlanAt || (a.mode === 'idling' && a.batch && a.batch.total <= 1)) {
        text = t('Games playing together: {n}. No rotation.', { n: a.playing.length });
      } else {
        const left = a.nextPlanAt - now;
        const interval = intervalFor(a);
        if (ref.fill && interval > 0) {
          const p = Math.min(1, Math.max(0, 1 - left / interval));
          ref.fill.style.transform = 'scaleX(' + p.toFixed(4) + ')';
        }
        ref.note.textContent = '';
        const when = left > 1500 ? strong(duration(left)) : t('any moment');
        if (a.mode === 'farming') {
          fill(ref.note, left > 1500 ? t('Checking the card drops again in {when}.') : t('Checking the card drops again {when}.'), { when });
        } else {
          fill(ref.note, left > 1500 ? t('Batch {batch}, next change in {when}.') : t('Batch {batch}, next change {when}.'), { batch: strong(a.batch.index + ' / ' + a.batch.total), when });
        }
        return;
      }
      ref.note.textContent = text;
    });

    $('meta').textContent = t('v{version} · up {time}', { version: app.version || '', time: duration(now - app.startedAt) });
    renderClock();
  }

  function greeting() {
    return t(I18N.greetingKey(I18N.hourIn(ui.timeZone, Date.now())));
  }

  // The time in the chosen time zone, in front of the greeting. Called every second.
  function renderClock() {
    const clock = $('clock');
    if (!clock) return;
    clock.textContent = I18N.formatClock(Date.now(), ui.timeZone, ui.language);
    clock.title = ui.timeZone || '';
    const g = $('greeting');
    const text = greeting();
    if (g.textContent !== text) g.textContent = text;
  }

  function icon(name) {
    const svg = $('icon-proto').cloneNode(true); // a hidden template icon in index.html
    svg.removeAttribute('id');
    svg.removeAttribute('hidden');
    svg.firstElementChild.setAttribute('href', '#i-' + name);
    return svg;
  }

  function statCard(iconName, value, caption, sub, flat) {
    const card = el('div', 'stat');
    const ico = el('span', 'ico');
    ico.appendChild(icon(iconName));
    card.appendChild(ico);
    const num = el('div', 'num', value);
    card.appendChild(num);
    card.appendChild(el('div', 'cap', caption));
    card.appendChild(el('div', 'sub' + (flat ? ' flat' : ''), sub));
    return { card, num };
  }

  // Four numbers at the top of the Overview. Only the countdown changes every second (see tick).
  function renderStats() {
    const box = $('stats');
    const accounts = app.accounts;
    const online = accounts.filter((a) => a.status === 'online').length;
    const playing = accounts.reduce((n, a) => n + (a.playing ? a.playing.length : 0), 0);
    const farming = accounts.filter((a) => a.mode === 'farming').length;
    const known = accounts.filter((a) => typeof a.dropsLeft === 'number');
    const drops = known.reduce((n, a) => n + a.dropsLeft, 0);

    const key = [online, accounts.length, playing, farming, drops, known.length, app.farm && app.farm.enabled, ui.language].join('|');
    if (key === app.statKey && box.children.length === 4) return; // unchanged: keep the cards (and their hover) as they are
    app.statKey = key;

    box.textContent = '';
    const cards = [
      statCard('users', String(online), t('Accounts online'), t('of {n} running', { n: accounts.length }), online === accounts.length && accounts.length > 0 ? false : true),
      statCard('play', String(playing), t('Games playing'), farming > 0 ? t('{n} farming cards', { n: farming }) : t('idling hours'), farming === 0),
      statCard('farm', known.length ? String(drops) : '–', t('Card drops left'), app.farm && app.farm.enabled ? t('farming is on') : t('farming is off'), !(app.farm && app.farm.enabled)),
      statCard('clock', '–', t('Next change'), t('rotation or drop check'), true)
    ];
    cards.forEach((c) => box.appendChild(c.card));
    app.statNext = cards[3].num;
  }

  function renderSummary() {
    $('greeting').textContent = greeting();
    const box = $('summary');
    box.textContent = '';
    const accounts = app.accounts;
    const online = accounts.filter((a) => a.status === 'online').length;
    const playing = accounts.reduce((n, a) => n + (a.playing ? a.playing.length : 0), 0);

    fill(box, t('Accounts online: {online} of {total}. Games playing: {playing}.'), { online: strong(online), total: strong(accounts.length), playing: strong(playing) });

    const drops = accounts.reduce((n, a) => n + (typeof a.dropsLeft === 'number' ? a.dropsLeft : 0), 0);
    if (drops > 0) {
      box.appendChild(document.createTextNode(' '));
      fill(box, t('Card drops left: {n}.'), { n: strong(drops) });
    }
  }

  // ---------- games and rotation ----------

  function currentMode() {
    const checked = document.querySelector('input[name="mode"]:checked');
    return checked ? checked.value : 'all';
  }

  function rotationHours() {
    const value = Number($('rotate-value').value);
    return $('rotate-unit').value === 'minutes' ? value / 60 : value;
  }

  function batchSize() {
    return Number($('batch-size').value);
  }

  function setRotation(hours) {
    if (hours >= 1 && Number.isInteger(hours)) {
      $('rotate-value').value = String(hours);
      $('rotate-unit').value = 'hours';
    } else {
      $('rotate-value').value = String(Math.round(hours * 60 * 100) / 100);
      $('rotate-unit').value = 'minutes';
    }
  }

  function fillForm(idle) {
    document.querySelector('input[name="mode"][value="' + idle.mode + '"]').checked = true;
    form.selected = idle.selectedApps.slice();
    $('batch-size').value = String(idle.batchSize);
    setRotation(idle.rotateHours);
    form.listSignature = '';
  }

  function sameList(a, b) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }

  function overrideOf(id) {
    return (id !== null && app.overrides.get(id)) || {};
  }

  function hasOwn(id) {
    const o = overrideOf(id);
    return OWN_KEYS.some((k) => o[k] !== undefined);
  }

  // The values the form shows when nothing is changed: the global ones, or the account's own on top of them.
  function savedIdle(id) {
    if (id === null || !hasOwn(id)) return app.idle;
    const o = overrideOf(id);
    const out = Object.assign({}, app.idle);
    OWN_KEYS.forEach((k) => { if (o[k] !== undefined) out[k] = o[k]; });
    return out;
  }

  function isDirty() {
    const s = savedIdle(form.scope);
    if (!s) return false;
    if (form.scope !== null && form.own !== hasOwn(form.scope)) return true;
    if (form.scope !== null && !form.own) return false;
    return currentMode() !== s.mode
      || batchSize() !== s.batchSize
      || Math.abs(rotationHours() - s.rotateHours) > 1e-9
      || (currentMode() === 'selected' && !sameList(form.selected, s.selectedApps));
  }

  function renderPresets() {
    const box = $('presets');
    const hours = rotationHours();
    box.textContent = '';
    PRESET_HOURS.forEach((h) => {
      const b = el('button', Math.abs(hours - h) < 1e-9 ? 'on' : '', hoursLabel(h));
      b.type = 'button';
      b.addEventListener('click', () => { setRotation(h); onFormChange(); });
      box.appendChild(b);
    });
  }

  function libraryCount() {
    const lib = libraryOf(form.libraryAccount);
    const excluded = new Set(app.idle ? app.idle.excludeApps : []);
    if (currentMode() === 'selected') {
      if (lib.games.length === 0) return form.selected.length;
      return form.selected.filter((id) => lib.names.has(id) && !excluded.has(id)).length;
    }
    return lib.games.filter((g) => !excluded.has(g.appid)).length;
  }

  function renderPlan() {
    const box = $('plan');
    box.textContent = '';
    const n = libraryCount();
    const size = batchSize();
    const hours = rotationHours();

    if (!Number.isFinite(size) || size < 1 || !Number.isFinite(hours) || hours <= 0) {
      box.textContent = t('Enter a rotation time and a number of games.');
      return;
    }
    if (n === 0) {
      box.appendChild(el('span', 'warn', currentMode() === 'selected' ? t('No games chosen yet.') : t('The library is empty or not loaded yet.')));
      return;
    }

    const batches = Math.ceil(n / Math.min(size, 32));
    if (batches <= 1) {
      fill(box, t('Games: {n}. No rotation, everything plays together.'), { n: strong(n) });
      return;
    }
    fill(box, t('Games: {n}. Batches: {b} of up to {s} games. One batch plays {time}, a full cycle takes {cycle}.'), {
      n: strong(n), b: strong(batches), s: strong(Math.min(size, 32)), time: strong(hoursLabel(hours)), cycle: strong(hoursLabel(hours * batches))
    });
  }

  function renderSelectedCount() {
    const n = form.selected.length;
    $('selected-count').textContent = n === 0 ? t('No games chosen') : t('Games chosen: {n}', { n });
    form.rows.forEach((row, appid) => {
      const idx = form.selected.indexOf(appid);
      row.order.textContent = idx === -1 ? '' : String(idx + 1);
      row.box.checked = idx !== -1;
    });
  }

  function renderLibraryPicker() {
    const selectedMode = currentMode() === 'selected';
    $('picker').hidden = !selectedMode;
    $('all-note').hidden = selectedMode;

    const lib = libraryOf(form.libraryAccount);
    if (!selectedMode) {
      $('all-note').textContent = lib.games.length === 0
        ? t('Every game in the library is played. The library has not arrived from Steam yet.')
        : t('Every game in the library is played (games: {n}). Switch to Chosen games to pick some.', { n: libraryCount() });
      return;
    }

    const filter = $('game-filter').value.trim().toLowerCase();
    const signature = [form.libraryAccount, filter, lib.games.length, form.selected.join(',')].join('|');
    // Rebuild only when the filter, library or the selection from the server changed,
    // so a row does not jump away from under the pointer while you tick it.
    if (signature === form.listSignature) return;
    form.listSignature = [form.libraryAccount, filter, lib.games.length, form.selected.join(',')].join('|');

    const chosen = new Set(form.selected);
    let games = lib.games.filter((g) => !filter || (g.name || '').toLowerCase().includes(filter) || String(g.appid).includes(filter));
    games = games.slice().sort((a, b) =>
      (chosen.has(b.appid) - chosen.has(a.appid)) || (a.name || '').localeCompare(b.name || '') || a.appid - b.appid);

    const list = $('game-list');
    list.textContent = '';
    form.rows = new Map();

    games.slice(0, LIST_LIMIT).forEach((g) => {
      const li = el('li');
      const label = el('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = chosen.has(g.appid);
      box.addEventListener('change', () => {
        if (box.checked) { if (!form.selected.includes(g.appid)) form.selected.push(g.appid); }
        else form.selected = form.selected.filter((id) => id !== g.appid);
        renderSelectedCount();
        onFormChange(true);
      });
      const order = el('span', 'order');
      label.appendChild(box);
      label.appendChild(art(g.appid, g.name, 'sm'));
      label.appendChild(el('span', 'name', g.name || ('App ' + g.appid)));
      label.appendChild(el('span', 'appid', String(g.appid)));
      label.appendChild(order);
      li.appendChild(label);
      list.appendChild(li);
      form.rows.set(g.appid, { box, order });
    });

    form.visible = games.slice(0, LIST_LIMIT).map((g) => g.appid);
    $('library-note').textContent = lib.games.length === 0
      ? t('The library has not arrived from Steam yet. This usually takes a few seconds after login.')
      : (games.length === 0 ? t('No game matches the search.')
        : (games.length > LIST_LIMIT ? t('Showing the first {a} of {b} matches. Type to narrow the list.', { a: LIST_LIMIT, b: games.length }) : ''));
    $('reload-library').hidden = lib.games.length > 0;
    renderSelectedCount();
  }

  function renderSavebar() {
    const dirty = isDirty();
    $('savebar').hidden = !dirty;
    if (dirty) setMessage('', true);
  }

  function onFormChange(keepList) {
    renderPresets();
    renderPlan();
    if (!keepList) renderLibraryPicker();
    renderSavebar();
  }

  function accountName(id) {
    const a = app.accounts.find((x) => x.id === id);
    return a ? profileName(a) : '';
  }

  // Shows the form for the chosen scope: everyone, or one account (locked until it gets its own settings).
  function applyScope(refill) {
    const id = form.scope;
    const split = $('games-split');
    $('own-wrap').hidden = id === null;
    $('own-toggle').checked = form.own;
    const locked = id !== null && !form.own;
    split.inert = locked;
    split.classList.toggle('locked', locked);

    const note = $('scope-note');
    if (id === null) {
      const n = app.accounts.filter((a) => hasOwn(a.id)).length;
      note.hidden = n === 0;
      note.textContent = n === 0 ? '' : t('{n} account(s) use their own games and rotation. Pick them above to change it.', { n });
    } else {
      note.hidden = !locked;
      note.textContent = locked ? t('This account follows the settings for everyone. Switch on "Own games and rotation" to change it for this account only.') : '';
    }

    form.libraryAccount = id !== null ? id : (app.accounts.length ? app.accounts[0].id : 0);
    if (refill) {
      fillForm(form.own || id === null ? savedIdle(id) : app.idle);
      setMessage('', true);
    }
    if (app.accounts.length) ensureLibrary(form.libraryAccount);
    form.listSignature = '';
  }

  function chooseScope(next) {
    form.scope = next;
    form.own = next !== null && hasOwn(next);
    applyScope(true);
    fillScopeSelect();
    onFormChange();
  }

  // One tile per choice: everyone, then every account with its picture and name.
  function fillScopeSelect() {
    const box = $('games-scope');
    if (form.scope !== null && !app.accounts.some((a) => a.id === form.scope)) { form.scope = null; form.own = false; applyScope(true); }

    const tiles = [{ id: null, name: t('Everyone (default)') }].concat(app.accounts.map((a) => ({ id: a.id, name: profileName(a), avatar: a.avatar, account: a.account })));
    box.textContent = '';
    tiles.forEach((tile) => {
      const on = tile.id === form.scope;
      const b = el('button', 'acct-tile' + (on ? ' on' : ''));
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
      if (tile.id === null) {
        const group = el('span', 'avatar everyone');
        group.style.setProperty('--size', '32px');
        group.appendChild(el('span', 'avatar-letter', '★'));
        b.appendChild(group);
      } else {
        b.appendChild(avatarNode(tile, 32));
      }
      b.appendChild(el('span', 'acct-tile-name', tile.name));
      b.addEventListener('click', () => chooseScope(tile.id));
      box.appendChild(b);
    });
  }

  async function loadOverrides() {
    try {
      const data = await api('/api/account-settings');
      app.overrides = new Map(data.accounts.map((a) => [a.id, a.override || {}]));
    } catch (e) { /* signed out or not available: keep what we have */ }
  }

  async function renderGames() {
    if (!app.idle) return;
    await loadOverrides();
    fillScopeSelect();
    applyScope(false);
    onFormChange();
  }

  function setMessage(text, ok) {
    const msg = $('settings-msg');
    msg.textContent = text;
    msg.className = 'msg ' + (ok ? 'ok' : 'bad');
  }

  async function loadSettings() {
    const data = await api('/api/settings');
    app.settingsAt = Date.now();
    const first = app.idle === null;
    app.idle = data.idle;
    app.farm = data.farm || null;
    app.artwork = Boolean(data.artwork);
    if (data.persona) { app.persona = data.persona; showPersona(); }
    if (data.ui && (first || data.ui.language !== ui.language || data.ui.timeZone !== ui.timeZone)) applyUi(data.ui);
    if (first) fillForm(app.idle);
  }

  async function saveSettings(event) {
    event.preventDefault();
    const hours = rotationHours();
    const size = batchSize();

    const accountScope = form.scope !== null;
    if (accountScope && !form.own) {
      try {
        const patch = {};
        OWN_KEYS.forEach((k) => { patch[k] = null; });
        await post('/api/account-settings', { id: form.scope, patch });
        await loadOverrides();
        applyScope(true);
        onFormChange();
        setMessage(t('Saved for this account.'), true);
        refresh();
      } catch (e) {
        if (!e.signedOut) setMessage(e.message, false);
      }
      return;
    }

    if (currentMode() === 'selected' && form.selected.length === 0) return setMessage(t('Choose at least one game, or switch to Whole library.'), false);
    if (!Number.isFinite(hours) || hours < MIN_ROTATION_H || hours > MAX_ROTATION_H) return setMessage(t('Rotation time must be between 30 minutes and 7 days.'), false);
    if (!Number.isInteger(size) || size < 1 || size > 32) return setMessage(t('Games at once must be a whole number from 1 to 32.'), false);

    try {
      if (accountScope) {
        await post('/api/account-settings', { id: form.scope, patch: { mode: currentMode(), selectedApps: currentMode() === 'selected' ? form.selected : [], batchSize: size, rotateHours: hours } });
        await loadOverrides();
        fillForm(savedIdle(form.scope));
        onFormChange();
        setMessage(t('Saved for this account. Its rotation restarted with the first batch.'), true);
        refresh();
        return;
      }
      const data = await post('/api/settings', { mode: currentMode(), selectedApps: form.selected, batchSize: size, rotateHours: hours });
      app.idle = data.settings;
      fillForm(app.idle);
      onFormChange();
      setMessage(t('Saved. The rotation restarted with the first batch.'), true);
      refresh();
    } catch (e) {
      if (!e.signedOut) setMessage(e.message, false);
    }
  }

  // ---------- card farming ----------

  let farmSig = '';
  let farmFormLoaded = false;

  function farmMessage(text, ok) {
    const msg = $('farm-msg');
    msg.textContent = text;
    msg.className = 'msg ' + (ok ? 'ok' : 'bad');
  }

  function fillFarmForm() {
    if (!app.farm) return;
    document.querySelectorAll('input[name="farm-enabled"]').forEach((r) => { r.checked = (r.value === 'on') === app.farm.enabled; });
    $('farm-simultaneous').value = String(app.farm.simultaneous);
    $('farm-recheck').value = String(app.farm.recheckMinutes);
    farmFormLoaded = true;
  }

  async function saveFarm(event) {
    event.preventDefault();
    const on = document.querySelector('input[name="farm-enabled"]:checked');
    const simultaneous = Number($('farm-simultaneous').value);
    const recheckMinutes = Number($('farm-recheck').value);

    if (!Number.isInteger(simultaneous) || simultaneous < 1 || simultaneous > 32) return farmMessage(t('Games at once must be a whole number from 1 to 32.'), false);
    if (!Number.isFinite(recheckMinutes) || recheckMinutes < 5 || recheckMinutes > 360) return farmMessage(t('Check drops every 5 to 360 minutes.'), false);

    try {
      const data = await post('/api/farm', { enabled: Boolean(on && on.value === 'on'), simultaneous, recheckMinutes });
      app.farm = data.farm;
      fillFarmForm();
      farmSig = '';
      farmMessage(app.farm.enabled ? t('Saved. Farming starts as soon as the drops are read.') : t('Saved. Farming is off.'), true);
      app.signature = '';
      refresh();
    } catch (e) {
      if (!e.signedOut) farmMessage(e.message, false);
    }
  }

  function renderFarming() {
    const checkNote = $('farm-check-note');
    if (!checkNote.firstChild) fill(checkNote, t('Reading the badge page has not been checked against live Steam yet. If a list stays empty for an account that has drops, run {cmd} and look at the result.'), { cmd: el('code', null, 'vsa-idle farm-check ACCOUNT --save-html badges.html') });
    if (app.farm && !farmFormLoaded) fillFarmForm();

    const sig = JSON.stringify(app.accounts.map((a) => [a.id, a.status, a.farm])) + '|' + JSON.stringify(app.farm);
    if (sig === farmSig) return;
    farmSig = sig;

    const box = $('farm-lists');
    box.textContent = '';

    if (!app.farm || !app.farm.enabled) {
      const empty = el('div', 'empty');
      bold(empty, t('Card farming is off.') + ' ');
      empty.appendChild(document.createTextNode(t('Turn it on above to start playing games that still have card drops.')));
      box.appendChild(empty);
      return;
    }

    app.accounts.forEach((a) => {
      const f = a.farm || { games: [] };
      const lane = el('article', 'lane tile');
      const head = el('header', 'lane-head');
      head.appendChild(avatarNode(a, 30));
      head.appendChild(el('span', 'lamp ' + a.status));
      head.appendChild(el('h3', null, profileName(a)));
      const total = f.games.reduce((sum, g) => sum + g.dropsRemaining, 0);
      let state;
      if (a.status === 'needs-login') state = t('Signed out.');
      else if (f.error) state = t('Could not read drops: {error}', { error: f.error });
      else if (!f.checkedAt) state = t('Waiting for the first reading of the badge page.');
      else if (f.games.length === 0) state = t('No card drops left. Checked {time} ago.', { time: duration(Date.now() - f.checkedAt) });
      else state = t('Games with drops: {n}, drops left: {m}. Checked {time} ago.', { n: f.games.length, m: total, time: duration(Date.now() - f.checkedAt) });
      lane.appendChild(head);
      lane.appendChild(el('p', 'state', state));

      if (f.games.length > 0) {
        const list = el('ul', 'farm-list');
        f.games.forEach((g) => {
          const name = nameOf(a.id, g.appid);
          const li = el('li');
          li.appendChild(art(g.appid, name, 'sm'));
          li.appendChild(el('span', 'name', name));
          li.appendChild(el('span', 'hours', g.hours === null ? '' : hoursLabel(g.hours)));
          li.appendChild(el('span', 'drops', t('Drops: {n}', { n: g.dropsRemaining })));
          li.appendChild(el('span', 'tag ' + (g.playing ? 'on' : ''), g.playing ? t('Playing') : t('Queued')));
          li.title = name + ' (' + g.appid + ')';
          list.appendChild(li);
        });
        lane.appendChild(list);
      }
      box.appendChild(lane);
    });
  }

  // ---------- add-on modules ----------
  // Folders the owner listed in config.json. Each one has a server part (runs in the vsa-idle
  // process) and a view script that is loaded from this panel's own address and registers itself here.

  const modules = new Map(); // id -> { title, container, def, rendered }

  window.vsaCore = {
    registerModule(def) {
      const m = def && modules.get(def.id);
      if (!m || typeof def.render !== 'function') return;
      m.def = def;
      m.translations = def.translations && typeof def.translations === 'object' ? def.translations : {};
      if (app.view === 'mod-' + def.id) showModule(def.id);
    }
  };

  function moduleApi(id) {
    return {
      get: (path) => api('/api/modules/' + id + '/' + path),
      post: (path, body) => post('/api/modules/' + id + '/' + path, body),
      el, bold, duration, art,
      // Language of the panel. t(english, vars) uses the module's own translations first, then the panel's.
      language: () => ui.language,
      timeZone: () => ui.timeZone,
      t: (key, vars) => {
        const own = modules.get(id).translations || {};
        const table = own[ui.language];
        if (table && Object.prototype.hasOwnProperty.call(table, key)) return I18N.interpolate(table[key], vars);
        return t(key, vars);
      },
      onLanguageChange: (callback) => { if (typeof callback === 'function') modules.get(id).listeners.push(callback); },
      visible: () => app.view === 'mod-' + id && !document.hidden
    };
  }

  function showModule(id) {
    const m = modules.get(id);
    if (!m || m.rendered || !m.def) return;
    m.rendered = true;
    try {
      m.def.render(m.container, moduleApi(id));
    } catch (e) {
      m.container.textContent = t('This module failed to start: {error}', { error: e.message });
    }
  }

  async function loadModules() {
    if (app.modulesLoaded) return;
    app.modulesLoaded = true;
    let list = [];
    try { list = (await api('/api/modules')).modules; } catch (e) { return; }

    $('module-group').hidden = list.length === 0;
    list.forEach((mod) => {
      const name = 'mod-' + mod.id;
      VIEWS.push(name);

      const link = el('a');
      link.href = '#' + name;
      link.dataset.view = name;
      link.appendChild(icon('modules'));
      link.appendChild(el('span', null, mod.title));
      $('module-nav').appendChild(link);

      const view = el('section', 'view');
      view.id = 'view-' + name;
      view.hidden = true;
      const head = el('header', 'view-head');
      head.appendChild(el('h2', null, mod.title));
      view.appendChild(head);
      const container = el('div', 'module-body');
      view.appendChild(container);
      $('module-views').appendChild(view);

      modules.set(mod.id, { title: mod.title, container, def: null, rendered: false, translations: {}, listeners: [] });
      const script = document.createElement('script');
      script.src = '/modules/' + mod.id + '/view.js';
      script.addEventListener('error', () => { container.textContent = t('The page of this module could not be loaded.'); });
      document.body.appendChild(script);
    });
  }


  // ---------- language, time zone, settings ----------

  function zoneNames() {
    try {
      if (typeof Intl.supportedValuesOf === 'function') {
        const list = Intl.supportedValuesOf('timeZone');
        if (list.length) return list.includes('UTC') ? list : ['UTC'].concat(list);
      }
    } catch (e) { /* older browser */ }
    return ['UTC', 'Europe/London', 'Europe/Warsaw', 'Europe/Berlin', 'Europe/Moscow', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo'];
  }

  function browserZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; }
  }

  function fillLanguageSelect(select, value) {
    select.textContent = '';
    I18N.LANGS.forEach((l) => {
      const option = el('option', null, l.name);
      option.value = l.code;
      select.appendChild(option);
    });
    select.value = value;
  }

  function fillZoneList() {
    const list = $('zone-list');
    if (list.children.length) return;
    zoneNames().forEach((name) => {
      const option = document.createElement('option');
      option.value = name;
      list.appendChild(option);
    });
  }

  // New language / time zone: translate everything that is on the page and redraw what is built by script.
  function applyUi(next) {
    ui.language = I18N.supported(next.language) ? next.language : 'en';
    ui.timeZone = next.timeZone || null;
    translateStatic();
    fillPasswordNote();
    applyTheme();
    loginTexts();
    showPersona();
    app.signature = '';
    app.statKey = '';
    farmSig = '';
    $('farm-check-note').textContent = '';
    renderClock();
    if (app.accounts.length || app.version) {
      renderSummary();
      renderStats();
      renderOverview();
    }
    if (app.idle) onFormChange();
    if (app.view === 'farming') renderFarming();
    if (app.view === 'log') renderLog();
    if (app.view === 'stats') renderStatsView();
    if (app.view === 'settings') renderSettings();
    modules.forEach((m) => m.listeners.forEach((callback) => { try { callback(); } catch (e) { /* a module's own redraw problem */ } }));
    if (ui.timeZone === null) showZoneDialog(); else $('zone-dialog').hidden = true;
  }

  async function saveUi(language, timeZone) {
    const data = await post('/api/ui', { language, timeZone });
    applyUi(data.ui);
    return data.ui;
  }

  function showZoneDialog() {
    fillZoneList();
    fillLanguageSelect($('zone-language'), ui.language);
    const input = $('zone-input');
    if (!input.value) input.value = ui.timeZone || browserZone();
    $('zone-msg').textContent = '';
    $('zone-dialog').hidden = false;
    input.focus();
    input.select();
  }

  $('zone-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const zone = $('zone-input').value.trim();
    if (!I18N.validZone(zone)) { $('zone-msg').textContent = t('Unknown time zone. Pick one from the list, for example Europe/Warsaw.'); return; }
    try {
      await saveUi($('zone-language').value, zone);
    } catch (e) {
      if (!e.signedOut) $('zone-msg').textContent = e.message;
    }
  });
  // Changing the language inside the dialog shows the dialog in that language at once.
  $('zone-language').addEventListener('change', () => {
    ui.language = $('zone-language').value;
    translateStatic();
  });

  function uiMessage(text, ok) {
    const msg = $('ui-msg');
    msg.textContent = text;
    msg.className = 'msg ' + (ok ? 'ok' : 'bad');
  }

  $('ui-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const zone = $('ui-zone').value.trim();
    if (!I18N.validZone(zone)) return uiMessage(t('Unknown time zone. Pick one from the list, for example Europe/Warsaw.'), false);
    try {
      await saveUi($('ui-language').value, zone);
      uiMessage(t('Saved.'), true);
    } catch (e) {
      if (!e.signedOut) uiMessage(e.message, false);
    }
  });

  // Active hours for everyone (config idle.activeHours). Both empty = around the clock.
  function hoursMessage(text, ok) {
    const m = $('hours-msg');
    m.textContent = text;
    m.className = 'msg ' + (ok ? 'ok' : 'bad');
  }

  function fillHours() {
    const w = app.idle && app.idle.activeHours;
    $('hours-from').value = w ? w.from : '';
    $('hours-to').value = w ? w.to : '';
  }

  $('hours-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const from = $('hours-from').value;
    const to = $('hours-to').value;
    if ((from === '') !== (to === '')) { hoursMessage(t('Fill in both times, or neither.'), false); return; }
    try {
      const data = await post('/api/settings', { activeHours: from ? { from, to } : null });
      app.idle = data.settings;
      hoursMessage(t('Saved.'), true);
      app.signature = '';
      refresh();
    } catch (err) {
      if (!err.signedOut) hoursMessage(err.message, false);
    }
  });

  const OVERRIDE_PERSONAS = ['online', 'away', 'invisible', 'offline'];
  const PERSONA_LABELS = { online: 'Online', away: 'Away', invisible: 'Invisible', offline: 'Offline' };

  function selectOf(options, value) {
    const select = el('select');
    options.forEach(([val, label]) => {
      const o = el('option', null, label);
      o.value = val;
      select.appendChild(o);
    });
    select.value = value;
    return select;
  }

  function labelled(text, control) {
    const label = el('label');
    label.appendChild(el('span', null, text));
    label.appendChild(control);
    return label;
  }

  async function renderAccountSettings() {
    const box = $('account-settings');
    let data;
    try { data = await api('/api/account-settings'); } catch (e) { return; }
    box.textContent = '';
    if (data.accounts.length === 0) {
      const empty = el('div', 'empty');
      bold(empty, t('No accounts are running.'));
      box.appendChild(empty);
      return;
    }
    const same = t('Same as everyone');
    data.accounts.forEach((acc) => {
      const o = acc.override || {};
      const lane = el('article', 'lane');
      const head = el('header', 'lane-head');
      head.appendChild(avatarNode(Object.assign({ id: acc.id }, acc), 30));
      head.appendChild(el('h3', null, profileName(acc)));
      lane.appendChild(head);

      const grid = el('div', 'acct-grid');
      const persona = selectOf([['', same]].concat(OVERRIDE_PERSONAS.map((p) => [p, t(PERSONA_LABELS[p])])), o.persona || '');
      const farm = selectOf([['', same], ['on', t('On')], ['off', t('Off')]], o.farmEnabled === undefined ? '' : (o.farmEnabled ? 'on' : 'off'));
      const rotate = el('input');
      rotate.type = 'number'; rotate.min = '0.5'; rotate.max = '168'; rotate.step = 'any';
      rotate.placeholder = same;
      rotate.value = o.rotateHours === undefined ? '' : String(o.rotateHours);
      const batch = el('input');
      batch.type = 'number'; batch.min = '1'; batch.max = '32'; batch.step = '1';
      batch.placeholder = same;
      batch.value = o.batchSize === undefined ? '' : String(o.batchSize);
      grid.appendChild(labelled(t('Steam status'), persona));
      grid.appendChild(labelled(t('Card farming'), farm));
      grid.appendChild(labelled(t('Change games every (hours)'), rotate));
      grid.appendChild(labelled(t('Games at once'), batch));
      const hoursFrom = el('input');
      hoursFrom.type = 'time';
      hoursFrom.value = o.activeHours ? o.activeHours.from : '';
      const hoursTo = el('input');
      hoursTo.type = 'time';
      hoursTo.value = o.activeHours ? o.activeHours.to : '';
      grid.appendChild(labelled(t('Active from'), hoursFrom));
      grid.appendChild(labelled(t('Active until'), hoursTo));
      const stopAfter = el('input');
      stopAfter.type = 'number'; stopAfter.min = '0.5'; stopAfter.max = '100000'; stopAfter.step = 'any';
      stopAfter.placeholder = t('No limit');
      stopAfter.value = o.stopAfterHours === undefined ? '' : String(o.stopAfterHours);
      grid.appendChild(labelled(t('Stop the account after (hours)'), stopAfter));
      const goalsInput = el('input');
      goalsInput.type = 'text';
      goalsInput.maxLength = 400;
      goalsInput.spellcheck = false;
      goalsInput.placeholder = t('App ID: hours, e.g. 730: 500, 440: 100');
      goalsInput.value = Object.keys(o.goals || {}).map((k) => k + ': ' + o.goals[k]).join(', ');
      const goalsLabel = labelled(t('Goal hours per game'), goalsInput);
      goalsLabel.classList.add('wide');
      grid.appendChild(goalsLabel);
      const groupInput = el('input');
      groupInput.type = 'text'; groupInput.maxLength = 24; groupInput.placeholder = t('Group name, e.g. farming');
      groupInput.value = o.group || '';
      grid.appendChild(labelled(t('Group'), groupInput));
      const noteInput = el('input');
      noteInput.type = 'text'; noteInput.maxLength = 200; noteInput.placeholder = t('A note only you see (up to 200 characters)');
      noteInput.value = o.note || '';
      const noteLabel = labelled(t('Note'), noteInput);
      noteLabel.classList.add('wide');
      grid.appendChild(noteLabel);
      lane.appendChild(grid);
      if (o.stopAfterHours !== undefined) {
        lane.appendChild(el('p', 'note', t('Account idled so far: {a} / {b} h', { a: acc.accountPlayedHours || 0, b: o.stopAfterHours })));
      }
      if (acc.progress && acc.progress.length) {
        lane.appendChild(el('p', 'note', t('Counted by this program: {list}', { list: acc.progress.map((p) => p.appid + ': ' + p.playedHours + ' / ' + p.hours + ' h').join(', ') })));
      }

      const foot = el('div', 'acct-foot');
      const save = el('button', 'primary', t('Save'));
      save.type = 'button';
      const msg = el('span', 'msg');
      msg.setAttribute('role', 'status');
      save.addEventListener('click', async () => {
        const num = (input) => (input.value.trim() === '' ? null : Number(input.value));
        if ((hoursFrom.value === '') !== (hoursTo.value === '')) { msg.textContent = t('Fill in both times, or neither.'); msg.className = 'msg bad'; return; }
        let goals = null;
        const goalText = goalsInput.value.trim();
        if (goalText) {
          goals = {};
          for (const part of goalText.split(/[,;]+/).map((x) => x.trim()).filter(Boolean)) {
            const m = /^(\d{1,10})\s*[:=]\s*(\d+(?:[.,]\d+)?)$/.exec(part);
            if (!m) { msg.textContent = t('Goals look like 730: 500, 440: 100 (app ID: hours).'); msg.className = 'msg bad'; return; }
            goals[m[1]] = Number(m[2].replace(',', '.'));
          }
        }
        const patch = {
          persona: persona.value || null,
          farmEnabled: farm.value === '' ? null : farm.value === 'on',
          rotateHours: num(rotate),
          batchSize: num(batch),
          activeHours: hoursFrom.value ? { from: hoursFrom.value, to: hoursTo.value } : null,
          stopAfterHours: num(stopAfter),
          goals,
          group: groupInput.value.trim() || null,
          note: noteInput.value.trim() || null
        };
        save.disabled = true;
        try {
          await post('/api/account-settings', { id: acc.id, patch });
          msg.textContent = t('Saved.');
          msg.className = 'msg ok';
          app.signature = '';
          refresh();
        } catch (e) {
          if (!e.signedOut) { msg.textContent = e.message; msg.className = 'msg bad'; }
        }
        save.disabled = false;
      });
      foot.appendChild(save);
      foot.appendChild(msg);
      lane.appendChild(foot);
      box.appendChild(lane);
    });
  }

  function renderSettings() {
    fillZoneList();
    fillLanguageSelect($('ui-language'), ui.language);
    $('ui-zone').value = ui.timeZone || browserZone();
    fillHours();
    renderAccountSettings();
  }

  // ---------- statistics ----------

  let statsData = null;

  let statsDays = 14;

  async function loadStats() {
    fillStatsRange();
    try { statsData = await api('/api/stats?days=' + statsDays); } catch (e) { return; }
    renderStatsView();
  }

  // Only an https link is opened; the address itself comes from the server, never from this page's code.
  function safeLink(value) {
    try { return typeof value === 'string' && new URL(value).protocol === 'https:'; } catch (e) { return false; }
  }

  function stampText(ms) {
    return new Date(ms).toLocaleString(ui.language, { timeZone: ui.timeZone || undefined, dateStyle: 'short', timeStyle: 'short' });
  }

  async function loadSystem() {
    let data;
    try { data = await api('/api/system'); } catch (e) { return; }
    const gb = (bytes) => (Math.round(bytes / 1073741824 * 10) / 10).toLocaleString(ui.language);

    const list = $('system-list');
    list.textContent = '';
    // One tile per fact: "Label: value" is split into a small label and the value.
    const row = (text, bad) => {
      const tile = el('div', 'mini-tile' + (bad ? ' bad' : ''));
      const i = text.indexOf(': ');
      if (i > 0 && i < 24) {
        tile.appendChild(el('span', 'mini-label', text.slice(0, i)));
        tile.appendChild(el('strong', 'mini-value', text.slice(i + 2)));
      } else tile.appendChild(el('strong', 'mini-value', text));
      list.appendChild(tile);
    };
    const sys = data.system;
    if (sys) {
      if (sys.disk) row(t('Disk: {a} GB free of {b} GB ({p}%)', { a: gb(sys.disk.freeBytes), b: gb(sys.disk.totalBytes), p: sys.disk.freePercent.toLocaleString(ui.language) }), sys.disk.freePercent < 10);
      row(t('Memory: {a} GB free of {b} GB (without cache)', { a: gb(sys.memory.freeBytes), b: gb(sys.memory.totalBytes) }));
      // "Running for {time}" becomes a small label ("Running for") over the value, like the other tiles.
      const up = Math.floor(sys.uptimeSeconds / 86400) + ' d ' + Math.floor((sys.uptimeSeconds % 86400) / 3600) + ' h';
      const upParts = t('Running for {time}', { time: '\u0001' }).split('\u0001');
      if (upParts.length === 2 && !upParts[1].trim() && upParts[0].trim()) row(upParts[0].trim().replace(/:$/, '') + ': ' + up);
      else row(t('Running for {time}', { time: up }));
      row(t('Load: {a} / {b} / {c} on {n} CPU(s)', { a: sys.load[0], b: sys.load[1], c: sys.load[2], n: sys.cpus }));
    }
    const bk = data.backup;
    const tgb = bk && bk.telegram;
    if (tgb && tgb.enabled) {
      // The backup goes to your Telegram conversation once a day and is deleted from this machine right after.
      if (tgb.error) row(t('Backup problem: {error}', { error: tgb.error }), true);
      else if (tgb.lastAt) row(t('Backup: sent to Telegram {time}. Next at {at}.', { time: stampText(tgb.lastAt), at: tgb.at }));
      else row(t('Backup: not sent yet. Next at {at}.', { at: tgb.at }));
    } else if (bk) {
      if (!bk.enabled) row(t('Automatic backup is off. Turn it on in config.json (see the README).'));
      else if (bk.error) row(t('Backup problem: {error}', { error: bk.error }), true);
      else if (bk.lastAt === null) row(t('Backup: no file yet, the first one is made within a minute.'));
      else row(t('Backup: last {time}, {n} kept. Next after {next}.', { time: stampText(bk.lastAt), n: bk.count, next: stampText(bk.nextDueAt) }));
    }
    if (tgb) {
      const tile = el('div', 'mini-tile');
      const button = el('button', 'primary', t('Send backup to Telegram now'));
      button.type = 'button';
      const msg = el('span', 'mini-label');
      msg.setAttribute('role', 'status');
      button.addEventListener('click', async () => {
        button.disabled = true;
        msg.textContent = t('Making the backup and sending it.');
        try {
          await post('/api/backup/send', {});
          msg.textContent = t('Sent. The file is deleted from this machine.');
        } catch (e) {
          if (!e.signedOut) msg.textContent = e.message;
        }
        button.disabled = false;
        loadSystem();
      });
      tile.appendChild(button);
      tile.appendChild(msg);
      list.appendChild(tile);
    }

    const box = $('free-box');
    const free = data.freeGames;
    const fl = $('free-list');
    fl.textContent = '';
    box.hidden = false;
    const frow = (text, bad) => { const li = el('li'); li.appendChild(el('span', 'name' + (bad ? ' bad' : ''), text)); fl.appendChild(li); };
    if (!free || !free.enabled) {
      frow(t('Free offers are off. Turn them on with "freeGames.enabled" in config.json (see the README).'));
    } else {
      if (free.error) frow(t('Could not read the offers: {error}', { error: free.error }), true);
      else if (!free.checkedAt) frow(t('Not checked yet.'));
      else if (free.games.length === 0) frow(t('No game is 100% off right now.') + ' ' + t('Checked {time}.', { time: stampText(free.checkedAt) }));
      free.games.forEach((g) => {
        const li = el('li');
        if (safeLink(g.url)) {
          const a = el('a', 'name', g.name);
          a.href = g.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
          li.appendChild(a);
        } else li.appendChild(el('span', 'name', g.name));
        if (g.expiresAt) li.appendChild(el('span', 'hours', t('until {time}', { time: stampText(g.expiresAt * 1000) })));
        fl.appendChild(li);
      });
    }
  }

  function fillStatsRange() {
    const select = $('stats-range');
    if (!select) return;
    select.textContent = '';
    [7, 14, 30, 90].forEach((n) => { const o = el('option', null, t('{n} days', { n })); o.value = String(n); select.appendChild(o); });
    select.value = String(statsDays);
  }

  const rangeSelect = $('stats-range');
  if (rangeSelect) {
    rangeSelect.addEventListener('change', () => {
      statsDays = Number(rangeSelect.value);
      loadStats();
    });
  }

  function gameHours(minutes) {
    return (Math.round(minutes / 6) / 10).toLocaleString(ui.language) + ' h';
  }

  function renderStatsView() {
    if (!statsData) return;
    const days = statsData.days;
    const today = days[days.length - 1] || { gameMinutes: 0, onlineMinutes: 0 };
    const sum = (key) => days.reduce((n, d) => n + d[key], 0);

    const cards = $('stats-cards');
    cards.textContent = '';
    [
      statCard('play', gameHours(today.gameMinutes), t('Game hours today'), t('online {time}', { time: gameHours(today.onlineMinutes) }), false),
      statCard('play', gameHours(sum('gameMinutes')), t('Game hours, last {n} days', { n: days.length }), t('online {time}', { time: gameHours(sum('onlineMinutes')) }), true)
    ].forEach((c) => cards.appendChild(c.card));

    const bars = $('stats-bars');
    bars.textContent = '';
    const max = Math.max(1, ...days.map((d) => d.gameMinutes));
    days.forEach((d, i) => {
      const bar = el('div', 'bar' + (i === days.length - 1 ? ' today' : ''));
      const col = el('div', 'col' + (d.gameMinutes === 0 ? ' zero' : ''));
      col.style.height = Math.max(2, Math.round((d.gameMinutes / max) * 100)) + '%';
      bar.title = d.day + ': ' + gameHours(d.gameMinutes);
      bar.appendChild(col);
      bar.appendChild(el('span', 'lbl', d.day.slice(8)));
      bars.appendChild(bar);
    });

    const list = $('stats-accounts');
    list.textContent = '';
    if (statsData.accounts.length === 0) list.appendChild(el('p', 'note', t('Nothing counted yet. Numbers appear after the first minute of playing.')));
    statsData.accounts.forEach((a) => {
      const tile = el('div', 'mini-tile');
      tile.appendChild(el('strong', 'mini-name', profileName(a)));
      tile.appendChild(el('span', 'mini-value', t('Game hours: {n}', { n: gameHours(a.gameMinutes) })));
      tile.appendChild(el('span', 'mini-label', t('online {time}', { time: gameHours(a.onlineMinutes) })));
      list.appendChild(tile);
    });
  }

  // ---------- Steam status ----------

  const PERSONA_NOTES = {
    online: 'Friends see you online, and in-game while games are being played.',
    away: 'Friends see you as away.',
    invisible: 'Friends see you offline.',
    offline: 'Friends see you offline.'
  }; // English keys, translated when shown

  function showPersona(message, bad) {
    const radio = document.querySelector('input[name="persona"][value="' + app.persona + '"]');
    if (radio) radio.checked = true;
    const note = $('persona-note');
    note.textContent = message || (PERSONA_NOTES[app.persona] ? t(PERSONA_NOTES[app.persona]) : '');
    note.classList.toggle('bad', Boolean(bad));
  }

  async function changePersona(value) {
    try {
      const data = await post('/api/persona', { persona: value });
      app.persona = data.persona;
      showPersona();
    } catch (e) {
      if (!e.signedOut) showPersona(e.message, true);
    }
  }

  // ---------- log ----------

  function levelOf(line) {
    const m = /^\[(INFO|WARN|ERROR)\]\s?/.exec(line);
    return m ? [m[1].toLowerCase(), line.slice(m[0].length)] : ['info', line];
  }

  function visibleLog() {
    const level = (document.querySelector('input[name="level"]:checked') || {}).value || 'all';
    const text = $('log-filter').value.trim().toLowerCase();
    return app.logLines
      .map(levelOf)
      .filter(([lv, msg]) => (level === 'all' || (level === 'warn' && lv !== 'info') || (level === 'error' && lv === 'error'))
        && (!text || msg.toLowerCase().includes(text)))
      .slice(-LOG_LIMIT);
  }

  function renderLog() {
    const box = $('log');
    const lines = visibleLog();
    box.textContent = '';
    if (lines.length === 0) {
      box.appendChild(el('p', 'none', app.logLines.length === 0 ? t('Nothing logged yet.') : t('No lines match the filter.')));
      return;
    }
    lines.forEach(([lv, msg]) => {
      const row = el('div', 'ln ' + lv);
      row.appendChild(el('span', 'lv', lv));
      row.appendChild(el('span', 'tx', msg));
      box.appendChild(row);
    });
    if ($('log-follow').checked) box.scrollTop = box.scrollHeight;
  }

  async function refreshLogs() {
    try {
      const data = await api('/api/logs');
      const changed = data.lines.length !== app.logLines.length || data.lines[data.lines.length - 1] !== app.logLines[app.logLines.length - 1];
      app.logLines = data.lines;
      if (changed || app.view === 'log') renderLog();
    } catch (e) { /* the main refresh reports connection problems */ }
  }

  // ---------- polling ----------

  function showBanner(text) {
    const b = $('banner');
    b.textContent = text || '';
    b.hidden = !text;
  }

  async function refresh() {
    try {
      const state = await api('/api/state');
      if (app.idle === null) await loadSettings();
      else if (app.view !== 'games' && Date.now() - (app.settingsAt || 0) > SETTINGS_REFRESH_MS) loadSettings().catch(() => {});

      showApp();
      showBanner('');
      setLive(true, t('Live'));
      app.version = state.version;
      app.startedAt = state.startedAt;
      app.accounts = state.accounts;

      renderSummary();
      renderStats();
      if (app.view === 'farming') renderFarming();
      const sig = signatureOf();
      if (sig !== app.signature) {
        app.signature = sig;
        renderOverview();
        if (app.view === 'games') fillScopeSelect();
      }
      app.accounts.forEach((a) => ensureLibrary(a.id));
      if (app.view === 'log') refreshLogs();
      if (app.view === 'stats') loadStats();

      if (!app.pollTimer) app.pollTimer = setInterval(() => { if (!document.hidden) refresh(); }, POLL_MS);
      if (!app.tickTimer) app.tickTimer = setInterval(tick, 1000);
      if (!app.shown) { app.shown = true; await loadModules(); showView(viewFromHash()); }
    } catch (e) {
      if (e.signedOut) return;
      setLive(false, t('No connection'));
      showBanner(t('Lost the connection to vsa-idle ({error}). Trying again every few seconds.', { error: e.message }));
    }
  }

  function viewFromHash() {
    const name = location.hash.replace('#', '');
    return VIEWS.includes(name) ? name : 'overview';
  }


  // ---------- add account: sign in by QR code ----------
  // The server asks Steam for a code and sends this page the picture as rows of "0" and "1" (dark squares),
  // the progress and a masked name. The login token stays on the server.

  const qr = { timer: null, sig: '', last: '' };

  function qrDraw(rows) {
    const sig = rows.join('');
    if (qr.sig === sig) return;
    qr.sig = sig;
    const n = rows.length;
    const pad = 4; // the quiet zone a scanner needs around the code
    const size = n + pad * 2;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + size + ' ' + size);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('aria-hidden', 'true');
    const bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('width', String(size));
    bg.setAttribute('height', String(size));
    bg.setAttribute('fill', '#fff');
    svg.appendChild(bg);
    let d = '';
    rows.forEach((row, y) => {
      let x = 0;
      while (x < n) {
        if (row[x] !== '1') { x++; continue; }
        let w = 1;
        while (x + w < n && row[x + w] === '1') w++;
        d += 'M' + (x + pad) + ' ' + (y + pad) + 'h' + w + 'v1h-' + w + 'z';
        x += w;
      }
    });
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', '#000');
    svg.appendChild(path);
    const box = $('qr-box');
    box.textContent = '';
    box.appendChild(svg);
  }

  function qrClock(seconds) {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  function qrRender(s) {
    const state = s && s.state ? s.state : 'idle';
    const running = state === 'starting' || state === 'waiting' || state === 'scanned';
    $('qr-start').hidden = running;
    $('qr-cancel').hidden = !running;

    const box = $('qr-box');
    const showCode = (state === 'waiting' || state === 'scanned') && Array.isArray(s.rows) && s.rows.length > 20 && s.rows.length < 178 && s.rows.every((r) => /^[01]+$/.test(r));
    box.hidden = !showCode;
    box.classList.toggle('scanned', state === 'scanned');
    if (showCode) qrDraw(s.rows); else qr.sig = '';

    let text = '';
    if (state === 'idle') text = t('Press the button to get a QR code.');
    else if (state === 'starting') text = t('Asking Steam for a QR code...');
    else if (state === 'waiting') text = t('Waiting for the scan. The code is valid for {time} more.', { time: qrClock(Number(s.secondsLeft) || 0) });
    else if (state === 'scanned') text = t('Scanned. Approve the sign-in in the Steam app.');
    else if (state === 'done') text = t('Signed in. It is idling now.');
    else if (state === 'failed') text = t('Sign-in failed: {error}', { error: String(s.error || '') });
    else if (state === 'cancelled') text = t('Cancelled.');
    $('qr-status').textContent = text;

    let note = '';
    if (state === 'done' && s.note === 'renewed') note = t('This account was already running; its login was renewed.');
    else if (state === 'done' && s.note === 'not-listed') note = t('The account runs now, but "accounts" in config.json does not list it, so it will not start after a restart. Add it there to keep it.');
    $('qr-note').textContent = note;
    $('qr-note').hidden = !note;

    if (state === 'done' && qr.last !== 'done') refresh(); // show the new account at once
    qr.last = state;
  }

  async function qrRefresh() {
    if (document.hidden) return;
    try { qrRender(await api('/api/qr')); } catch (e) { qrFailed(e); }
  }

  function qrFailed(e) {
    if (e.signedOut) return;
    $('qr-box').hidden = true;
    $('qr-status').textContent = e.message === 'QR sign-in is not available here.' ? t('QR sign-in is not available here.') : t('Sign-in failed: {error}', { error: e.message });
  }

  function qrPoll(on) {
    if (on && !qr.timer) {
      qr.timer = setInterval(qrRefresh, 1500);
      qrRefresh();
    } else if (!on && qr.timer) {
      clearInterval(qr.timer);
      qr.timer = null;
    }
  }

  function fillPasswordNote() {
    const note = $('qr-password-note');
    note.textContent = '';
    fill(note, t('This page never asks for a password or a Steam Guard code. Accounts that are not in the Steam app on your phone are signed in from a terminal on the server with {login} or {all}.'), {
      login: el('code', null, 'vsa-idle login'),
      all: el('code', null, 'vsa-idle login-all')
    });
  }

  $('qr-start').addEventListener('click', async () => {
    try { qrRender(await post('/api/qr/start')); } catch (e) { qrFailed(e); }
  });
  $('qr-cancel').addEventListener('click', async () => {
    try { qrRender(await post('/api/qr/cancel')); } catch (e) { qrFailed(e); }
  });

  // ---------- wiring ----------

  window.addEventListener('hashchange', () => showView(viewFromHash()));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('app').hidden) refresh(); });

  $('farm-form').addEventListener('submit', saveFarm);
  document.querySelectorAll('input[name="persona"]').forEach((r) => r.addEventListener('change', () => changePersona(r.value)));
  document.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener('change', () => onFormChange()));
  $('rotate-value').addEventListener('input', () => onFormChange(true));
  $('rotate-unit').addEventListener('change', () => onFormChange(true));
  $('batch-size').addEventListener('input', () => onFormChange(true));
  $('batch-minus').addEventListener('click', () => { $('batch-size').value = String(Math.max(1, (batchSize() || 1) - 1)); onFormChange(true); });
  $('batch-plus').addEventListener('click', () => { $('batch-size').value = String(Math.min(32, (batchSize() || 0) + 1)); onFormChange(true); });
  $('batch-max').addEventListener('click', () => { $('batch-size').value = '32'; onFormChange(true); });

  $('game-filter').addEventListener('input', () => renderLibraryPicker());
  $('games-scope').addEventListener('keydown', (e) => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const ids = [null].concat(app.accounts.map((a) => a.id));
    const at = ids.indexOf(form.scope);
    const step = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 1 : -1;
    e.preventDefault();
    chooseScope(ids[(at + step + ids.length) % ids.length]);
    const focus = $('games-scope').querySelector('[aria-checked="true"]');
    if (focus) focus.focus();
  });
  $('own-toggle').addEventListener('change', (e) => {
    form.own = e.target.checked;
    // Switching on starts from what the account plays now (the settings for everyone), switching off shows them again.
    if (!form.own) fillForm(app.idle);
    applyScope(false);
    onFormChange();
  });
  $('select-visible').addEventListener('click', () => {
    (form.visible || []).forEach((id) => { if (!form.selected.includes(id)) form.selected.push(id); });
    renderSelectedCount();
    onFormChange(true);
  });
  $('clear-selection').addEventListener('click', () => {
    form.selected = [];
    form.listSignature = '';
    onFormChange();
  });
  $('reload-library').addEventListener('click', () => ensureLibrary(form.libraryAccount, true));
  $('revert').addEventListener('click', () => { form.own = form.scope !== null && hasOwn(form.scope); applyScope(true); onFormChange(); });
  $('settings-form').addEventListener('submit', saveSettings);

  document.querySelectorAll('input[name="level"]').forEach((r) => r.addEventListener('change', renderLog));
  $('log-filter').addEventListener('input', renderLog);
  $('log-follow').addEventListener('change', renderLog);
  $('log-copy').addEventListener('click', async () => {
    const text = visibleLog().map(([lv, msg]) => '[' + lv.toUpperCase() + '] ' + msg).join('\n');
    const button = $('log-copy');
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = t('Copied');
    } catch (e) {
      button.textContent = t('Copy failed');
    }
    setTimeout(() => { button.textContent = t('Copy shown'); }, 1500);
  });

  $('theme').addEventListener('click', () => {
    const order = ['system', 'light', 'dark'];
    app.theme = order[(order.indexOf(app.theme) + 1) % order.length];
    applyTheme();
  });

  $('token-toggle').addEventListener('click', () => {
    const input = $('token');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    $('token-toggle').textContent = show ? t('Hide') : t('Show');
    $('token-toggle').setAttribute('aria-pressed', String(show));
  });

  $('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('login-error').textContent = '';
    try {
      await post('/api/login', app.authMode === 'password'
        ? { username: $('username').value.trim(), password: $('token').value }
        : { token: $('token').value.trim() });
      $('token').value = '';
      app.idle = null;
      app.shown = false;
      refresh();
    } catch (e) {
      $('login-error').textContent = e.message;
    }
  });

  $('logout').addEventListener('click', async () => {
    try { await post('/api/logout'); } catch (e) { /* already signed out */ }
    showLogin();
  });

  function loginTexts() {
    const password = app.authMode === 'password';
    $('token-label').textContent = password ? t('Password') : t('Access token');
    $('login-hint').textContent = password
      ? t('Use the user name and password you set with vsa-idle web-password. Forgot them? On the machine that runs vsa-idle, run: vsa-idle web-password --remove')
      : t('The token is shown in the terminal where vsa-idle runs (a new one at each start), or print it with: vsa-idle web-token. To sign in with a user name and password instead, run: vsa-idle web-password');
  }

  applyTheme();
  translateStatic();
  // Which sign-in form to show: user name + password if the owner set them, otherwise the access token.
  async function setupLogin() {
    try {
      const data = await api('/api/auth');
      app.authMode = data.mode;
    } catch (e) { app.authMode = 'token'; }
    const password = app.authMode === 'password';
    $('user-row').hidden = !password;
    loginTexts();
    // Lets a password manager fill the form, and puts the cursor in the first field.
    $('token').setAttribute('autocomplete', password ? 'current-password' : 'off');
    $('login-form').setAttribute('autocomplete', password ? 'on' : 'off');
    if (!$('login').hidden) $(password ? 'username' : 'token').focus();
  }

  refresh().then(() => { if ($('app').hidden) $('login').hidden = false; }).then(setupLogin);
})();
