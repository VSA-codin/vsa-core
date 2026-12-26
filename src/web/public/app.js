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
  const VIEWS = ['overview', 'games', 'farming', 'rep4rep', 'stats', 'machine', 'free', 'group', 'add', 'modules', 'api', 'oversight', 'settings', 'log']; // add-on modules append 'mod-<id>'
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
    if (res.status === 423) {
      const n = $('role-note');
      if (n) { n.hidden = false; n.textContent = t('Emergency Lockdown is on. Unlock it on the machine: vsa-idle lockdown release'); }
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
    setMore(false);
    syncNav();
    if (name === 'log') refreshLogs();
    if (name === 'games') renderGames();
    if (name === 'farming') { farmSig = ''; renderFarming(); }
    if (name === 'rep4rep') loadRep4rep();
    if (name === 'group') loadGroup();
    if (name === 'modules') loadModuleCenter();
    if (name === 'api') loadApiTokens();
    if (name === 'stats') loadStats();
    if (name === 'oversight') loadOversight();
    if (name === 'machine' || name === 'free') loadSystem();
    qrPoll(name === 'add');
    if (name === 'settings') renderSettings();
    if (name.startsWith('mod-')) showModule(name.slice(4));
    syncModuleVisibility();
  }

  // ---------- the "More" menu of the phone layout ----------
  // On a phone the bottom bar holds four pages; the rest (and every add-on page) sit in a sheet above it.

  function setMore(open) {
    $('more-sheet').hidden = !open;
    $('more-scrim').hidden = !open;
    $('more').setAttribute('aria-expanded', open ? 'true' : 'false');
    placeBubble();
  }

  // The round marker of the phone bar sits under the open page; "More" has the last place (also while its sheet is open).
  function placeBubble() {
    const side = document.querySelector('.side');
    const cur = document.querySelector('nav a[aria-current="page"]');
    const primary = Array.from(document.querySelectorAll('nav a[data-primary]'));
    const open = $('more').getAttribute('aria-expanded') === 'true';
    const slot = !open && cur && cur.hasAttribute('data-primary') ? primary.indexOf(cur) : 4;
    side.dataset.slot = String(slot < 0 ? 4 : slot);
  }

  function buildMore() {
    const sheet = $('more-sheet');
    sheet.textContent = '';
    document.querySelectorAll('nav a:not([data-primary])').forEach((a) => {
      const link = el('a');
      link.href = a.getAttribute('href');
      link.dataset.view = a.dataset.view;
      const ico = a.querySelector('svg');
      if (ico) link.appendChild(ico.cloneNode(true));
      link.appendChild(el('span', null, a.textContent.trim()));
      if (a.dataset.view === app.view) link.setAttribute('aria-current', 'page');
      link.addEventListener('click', () => setMore(false));
      sheet.appendChild(link);
    });
  }

  // names as tooltips (the menu is icons only on a tablet) and a marked "More" when the open page is inside it
  function syncNav() {
    document.querySelectorAll('nav a').forEach((a) => { a.title = a.textContent.trim(); });
    const cur = document.querySelector('nav a[aria-current="page"]');
    $('more').classList.toggle('has-current', Boolean(cur && !cur.hasAttribute('data-primary')));
    placeBubble();
  }

  function applyTheme() {
    const root = document.documentElement;
    if (app.theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', app.theme);
    modules.forEach((m) => pushFrameState(m, 'lang'));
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

  // The pages each role can use (the server decides what is allowed; this only hides what would answer 403). Who is signed in comes from /api/me.
  const ROLE_VIEWS = {
    owner: null,
    administrator: ['overview', 'games', 'farming', 'rep4rep', 'stats', 'machine', 'free', 'group', 'add', 'modules', 'settings', 'log'],
    operator: ['overview', 'games', 'stats'],
    viewer: ['overview', 'games', 'stats'],
    auditor: ['log']
  };
  async function applyRole() {
    let me;
    try { me = await api('/api/me'); } catch (e) { return; }
    document.body.dataset.role = me.role;
    const allowed = ROLE_VIEWS[me.role] === undefined ? [] : ROLE_VIEWS[me.role];
    document.querySelectorAll('nav a[data-view]').forEach((a) => {
      const view = a.getAttribute('data-view');
      const ok = allowed === null || (allowed.includes(view) && !(view === 'stats' && !me.allAccounts));
      a.hidden = !ok;
    });
    const lbox = $('lockdown-box');
    if (lbox) {
      lbox.hidden = me.role !== 'owner';
      const lb = $('lockdown-btn');
      if (lb && !lb.dataset.bound) {
        lb.dataset.bound = '1';
        lb.addEventListener('click', async () => {
          if (!window.confirm(t('Close the panel, the API, every module and every API token now? Only the command "vsa-idle lockdown release" on the machine opens it again.'))) return;
          try { await post('/api/lockdown'); } catch (e) { /* the next request shows the state */ }
          location.reload();
        });
      }
    }
    if (me.role !== 'owner') { const g = $('module-group'); if (g) g.hidden = true; const n = $('module-nav'); if (n) n.hidden = true; }
    const note = $('role-note');
    note.hidden = false;
    note.textContent = t('Signed in as {name} ({role})', { name: me.name, role: me.role });
    if (allowed !== null && !allowed.includes((location.hash || '').replace('#', '') || 'overview')) location.hash = '#' + (allowed[0] || 'overview');
  }

  function showApp() {
    $('login').hidden = true;
    $('app').hidden = false;
    applyRole();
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
        if (a.pausedBy === 'quarantine') return [t('In quarantine'), ' ' + t('Nothing runs for this account and modules cannot see it. Release it when you checked it; it then stays paused until you resume it.')];
        if (a.pausedBy === 'limit') return [t('Hour limit reached'), ' ' + t('Still signed in. Raise or remove the limit in Settings to continue.')];
        if (a.pausedBy === 'schedule') return [t('Outside active hours'), ' ' + t('Still signed in. Playing starts again with the active hours.')];
        return [t('Paused'), ' ' + t('Still signed in. Resume to start playing again.')];
      case 'blocked': return [t('Waiting'), ' ' + t('Steam reports this account playing somewhere else, so nothing is started here.')];
      case 'needs-login': return [t('Signed out'), ' ' + t('Steam no longer accepts the saved login. Run vsa-idle login for this account.')];
      case 'stopped': return [t('Stopped'), ''];
      case 'queued': return [t('Waiting for its turn'), ' ' + t('Accounts sign in one after another, so each library is fully loaded before the next account starts.')];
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

  // "Needs attention" (spec 13.7): only what the engine itself reports as a problem; an empty list says so instead of hiding the box.
  function attentionItems() {
    const items = [];
    for (const a of app.accounts) {
      const name = profileName(a);
      const state = a.health && a.health.state;
      if (a.quarantined || state === 'quarantined') items.push(t('{name}: in quarantine', { name }));
      else if (a.status === 'needs-login' || state === 'auth-required') items.push(t('{name}: sign-in needed', { name }));
      else if (a.status === 'blocked') items.push(t('{name}: playing somewhere else', { name }));
      else if (state === 'reconnecting' || state === 'rate-limited') items.push(t('{name}: connection problems', { name }));
      else if (a.health && a.health.severity === 'bad') items.push(t('{name}: needs a look', { name }));
      if (typeof a.loginDaysLeft === 'number' && a.loginDaysLeft >= 0 && a.loginDaysLeft < 14 && a.status !== 'needs-login') items.push(t('{name}: login expires in {n} days', { name, n: a.loginDaysLeft }));
      if (a.farm && a.farm.enabled && a.farm.error) items.push(t('{name}: card drops could not be read', { name }));
    }
    return items;
  }

  function renderAttention() {
    const box = $('attention');
    if (!box) return;
    box.hidden = app.accounts.length === 0;
    box.textContent = '';
    if (app.accounts.length === 0) return;
    const items = attentionItems();
    box.appendChild(el('h3', null, t('Needs attention')));
    if (!items.length) { box.appendChild(el('p', 'note', t('Everything looks fine.'))); return; }
    const list = el('ul');
    for (const text of items.slice(0, 20)) list.appendChild(el('li', null, text));
    box.appendChild(list);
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

    renderAttention();
    renderTools();
    const shown = visibleAccounts();
    if (app.accounts.length > 0 && shown.length === 0) box.appendChild(el('div', 'empty', t('No account matches the search or filter.')));

    shown.forEach((a) => {
      const lane = el('article', 'lane tile');
      lane.dataset.status = a.status;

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

      if (a.status !== 'needs-login' && a.status !== 'stopped' && !a.quarantined) {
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
      if (a.status !== 'stopped' && document.body.dataset.role !== 'viewer' && document.body.dataset.role !== 'auditor' && document.body.dataset.role !== 'operator') {
        const qbtn = el('button', null, a.quarantined ? t('Release') : t('Quarantine'));
        qbtn.type = 'button';
        qbtn.addEventListener('click', async () => {
          if (!a.quarantined && !window.confirm(t('Put this account in quarantine? Its work stops, modules stop seeing it, and it stays stopped until you release it.'))) return;
          qbtn.disabled = true;
          try { await post('/api/accounts/' + a.id + '/quarantine', { on: !a.quarantined }); } catch (e) { showBanner(e.message); }
          refresh();
        });
        actions.appendChild(qbtn);
      }

      const meta = el('div', 'lane-meta');
      if (typeof a.loginDaysLeft === 'number') {
        meta.appendChild(el('span', a.loginDaysLeft < 14 ? 'soon' : null, a.loginDaysLeft <= 0 ? t('The login expires today.') : t('Login valid for {n} more days.', { n: a.loginDaysLeft })));
      }
      if (a.group) meta.appendChild(el('span', 'group-tag', a.group));
      if (a.note) meta.appendChild(el('span', 'acct-note', a.note));
      actions.appendChild(forgetButton(a));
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

  const STATUS_ORDER = ['needs-login', 'reconnecting', 'connecting', 'queued', 'blocked', 'paused', 'online', 'stopped'];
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

  // Forget account: the program lists what it holds for this account; nothing is deleted until FORGET is typed and the button is pressed.
  function forgetButton(a) {
    const btn = el('button', 'quiet', t('Forget data'));
    btn.type = 'button';
    btn.title = t('Shows everything this machine holds for this account and deletes it on your confirmation');
    btn.addEventListener('click', () => openForget(a));
    return btn;
  }

  async function openForget(a) {
    const box = $('forget-list'); const msg = $('forget-msg');
    box.textContent = ''; msg.textContent = ''; msg.className = 'msg'; $('forget-confirm').value = ''; $('forget-external').textContent = '';
    $('forget-account').textContent = a.account;
    let plan;
    try { plan = await post('/api/accounts/forget/preview', { id: a.id, label: a.account }); } catch (e) { if (!e.signedOut) showBanner(e.message); return; }
    const checks = [];
    plan.categories.forEach((c) => {
      const row = el('label', 'forget-row');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.value = c.id; cb.checked = c.present; cb.disabled = !c.present;
      row.appendChild(cb);
      const text = el('span', null, c.title + (c.present ? ': ' + c.detail : (c.blocked ? ': ' + c.blocked : ': -')));
      row.appendChild(text);
      if (c.risk) row.appendChild(el('span', 'msg bad', c.risk));
      box.appendChild(row);
      checks.push(cb);
    });
    plan.external.forEach((x) => $('forget-external').appendChild(el('li', null, x)));
    $('forget-go').onclick = async () => {
      const only = checks.filter((cb) => cb.checked).map((cb) => cb.value);
      if (!only.length) { msg.textContent = t('Nothing is selected.'); msg.className = 'msg bad'; return; }
      if ($('forget-confirm').value !== 'FORGET') { msg.textContent = t('Type FORGET to confirm'); msg.className = 'msg bad'; return; }
      $('forget-go').disabled = true;
      try {
        const out = await post('/api/accounts/forget', { id: a.id, label: a.account, only, confirm: 'FORGET' });
        box.textContent = '';
        out.done.forEach((d) => box.appendChild(el('p', d.ok ? 'note' : 'msg bad', d.title + ': ' + d.detail)));
        msg.textContent = t('Done. Copies outside this program are not removed (see the list).'); msg.className = 'msg';
        app.signature = '';
        refresh();
      } catch (e) { msg.textContent = e.message; msg.className = 'msg bad'; }
      $('forget-go').disabled = false;
    };
    $('forget-dialog').hidden = false;
  }
  $('forget-close').addEventListener('click', () => { $('forget-dialog').hidden = true; $('forget-confirm').value = ''; });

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
    const artworkBefore = app.artwork;
    app.artwork = Boolean(data.artwork);
    if (artworkBefore !== app.artwork) modules.forEach((m) => pushFrameState(m, 'lang'));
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


  // ---------- Rep4Rep (built-in comment bot) ----------

  let r4rState = null;

  async function loadRep4rep() {
    let state;
    try { state = await api('/api/rep4rep'); } catch (e) { return; }
    r4rState = state;
    renderRep4rep();
  }

  function renderRep4rep() {
    const s = r4rState;
    if (!s) return;
    document.querySelectorAll('input[name="r4r-enabled"]').forEach((r) => { r.checked = r.value === (s.enabled ? 'on' : 'off'); });
    const keyNote = $('r4r-key-note');
    keyNote.textContent = '';
    if (s.hasKey) keyNote.textContent = t('The Rep4Rep API key is set.');
    else fill(keyNote, t('No Rep4Rep API key yet. Set it on the machine with {cmd}; the panel never asks for it.'), { cmd: el('code', null, 'vsa-idle r4r key') });

    const box = $('r4r-accounts');
    box.textContent = '';
    s.accounts.forEach((a) => {
      const lane = el('article', 'lane tile');
      const head = el('header', 'lane-head');
      head.appendChild(el('h3', null, a.name));
      lane.appendChild(head);
      let state;
      if (!a.signedIn) state = t('Signed out.');
      else if (!a.enabled) state = t('Rep4Rep is off for this account.');
      else if (a.lastComment) state = t('Last comment {time} ago.', { time: duration(Date.now() - a.lastComment) });
      else state = t('No comment posted yet.');
      lane.appendChild(el('p', 'state', state));
      const button = el('button', a.enabled ? '' : 'primary', a.enabled ? t('Switch off') : t('Switch on'));
      button.type = 'button';
      button.disabled = !a.signedIn;
      button.addEventListener('click', async () => {
        $('r4r-msg').textContent = '';
        try { r4rState = (await post('/api/rep4rep', { id: a.id, enabled: !a.enabled })).state; renderRep4rep(); } catch (e) { $('r4r-msg').textContent = e.message; }
      });
      lane.appendChild(button);
      box.appendChild(lane);
    });
    if (s.accounts.length === 0) box.appendChild(el('div', 'empty', t('No account yet. Add one with a QR code on the Add account page.')));

    const status = $('r4r-status');
    if (s.running) status.textContent = t('A pass is running.');
    else if (s.lastError) status.textContent = t('Last pass failed: {error}', { error: s.lastError });
    else if (s.lastRunAt) status.textContent = t('Last pass {time} ago, comments posted: {n}.', { time: duration(Date.now() - s.lastRunAt), n: s.lastPosted });
    else status.textContent = t('No pass yet. The bot checks every 30 minutes and each account at most once a day.');
  }

  document.querySelectorAll('input[name="r4r-enabled"]').forEach((radio) => {
    radio.addEventListener('change', async () => {
      $('r4r-msg').textContent = '';
      try { r4rState = (await post('/api/rep4rep', { enabled: radio.value === 'on' })).state; renderRep4rep(); } catch (e) { $('r4r-msg').textContent = e.message; }
    });
  });
  $('r4r-run').addEventListener('click', async () => {
    $('r4r-msg').textContent = '';
    try { r4rState = (await post('/api/rep4rep', { run: true })).state; renderRep4rep(); setTimeout(loadRep4rep, 5000); } catch (e) { $('r4r-msg').textContent = e.message; }
  });

  // ---------- the Steam group of the project ----------
  // The link is set on the machine (vsa-idle group set). Here the owner picks accounts and presses Join; nothing joins on its own.

  let groupState = null;
  let groupSig = '';
  const groupPick = new Set(); // ids of the accounts ticked in the list
  const GROUP_READY = ['online', 'paused', 'blocked']; // signed in, so there is a web session to use

  async function loadGroup() {
    try { groupState = await api('/api/group'); } catch (e) { return; }
    groupSig = '';
    renderGroup();
  }

  function groupResultText(r) {
    switch (r.status) {
      case 'joined': return t('In the group.');
      case 'requested': return t('Steam accepted the request, but this cannot be confirmed from here. Look at the group page later.');
      case 'no-session': return t('No web session right now. Try again in a minute.');
      default: return t('Could not join: {error}', { error: r.message || '' });
    }
  }

  function renderGroupButtons() {
    const ready = groupState && groupState.configured;
    $('group-join').disabled = !ready || groupPick.size === 0 || Boolean(groupState && groupState.busy);
    $('group-all').disabled = !ready;
    $('group-none').disabled = groupPick.size === 0;
  }

  function renderGroup() {
    const s = groupState;
    if (!s) return;
    const sig = JSON.stringify([s.configured, s.url, s.busy, s.results, app.accounts.map((a) => [a.id, a.account, a.name, a.status]), Array.from(groupPick)]);
    if (sig === groupSig) { renderGroupButtons(); return; }
    groupSig = sig;

    const link = $('group-link');
    link.textContent = '';
    const note = $('group-note');
    note.textContent = '';
    if (s.configured && safeLink(s.url)) {
      const a = el('a', null, s.url);
      a.href = s.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      link.appendChild(a);
      note.textContent = t('Joining uses the Steam web session of the account for one request. Nothing is stored.');
    } else {
      link.textContent = t('The project group is not set yet.');
      note.textContent = '';
      fill(note, t('Set it once on the machine with {cmd}; the panel never takes the link.'), { cmd: el('code', null, 'vsa-idle group set LINK') });
    }

    const byId = new Map(((s.results) || []).map((r) => [r.id, r]));
    const box = $('group-accounts');
    box.textContent = '';
    app.accounts.forEach((a) => {
      const ready = GROUP_READY.includes(a.status);
      const row = el('label', 'acct-check');
      const box1 = document.createElement('input');
      box1.type = 'checkbox';
      box1.checked = groupPick.has(a.id) && ready;
      box1.disabled = !ready || !s.configured;
      box1.addEventListener('change', () => {
        if (box1.checked) groupPick.add(a.id); else groupPick.delete(a.id);
        renderGroupButtons();
      });
      row.appendChild(box1);
      row.appendChild(avatarNode(a, 32));
      const text = el('span', 'acct-check-text');
      text.appendChild(el('b', null, profileName(a)));
      const r = byId.get(a.id);
      const line = r ? groupResultText(r) : (ready ? '' : statusLine(a)[0]);
      text.appendChild(el('small', r && r.status === 'failed' ? 'bad' : '', line));
      row.appendChild(text);
      box.appendChild(row);
    });
    if (app.accounts.length === 0) box.appendChild(el('div', 'empty', t('No account yet. Add one with a QR code on the Add account page.')));
    renderGroupButtons();
  }

  $('group-all').addEventListener('click', () => {
    app.accounts.forEach((a) => { if (GROUP_READY.includes(a.status)) groupPick.add(a.id); });
    groupSig = '';
    renderGroup();
  });
  $('group-none').addEventListener('click', () => { groupPick.clear(); groupSig = ''; renderGroup(); });
  $('group-join').addEventListener('click', async () => {
    const msg = $('group-msg');
    msg.className = 'msg';
    const picks = app.accounts.filter((a) => groupPick.has(a.id) && GROUP_READY.includes(a.status)).map((a) => ({ id: a.id, label: a.account }));
    if (picks.length === 0) { msg.className = 'msg bad'; msg.textContent = t('Pick at least one account.'); return; }
    $('group-join').disabled = true;
    msg.textContent = t('Joining. This takes a few seconds for each account.');
    try {
      const out = await post('/api/group', { accounts: picks });
      groupState = out.state;
      groupState.results = out.results;
      const inGroup = out.results.filter((r) => r.status === 'joined').length;
      msg.className = 'msg ok';
      msg.textContent = t('Finished. In the group: {n} of {total}.', { n: inGroup, total: out.results.length });
    } catch (e) {
      if (!e.signedOut) { msg.className = 'msg bad'; msg.textContent = e.message; }
    }
    groupSig = '';
    renderGroup();
  });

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
      // how far the numbers can be trusted (src/farm-history.js) and "check now" (cooldown and hourly cap are enforced by the server)
      const rd = f.readings;
      if (rd && rd.known) {
        if (rd.structureChangeSuspected) lane.appendChild(el('p', 'state bad', t('The badge page may have changed: no row can be read. Last good reading: {time} ago.', { time: duration(Date.now() - rd.lastGoodAt) })));
        else if (rd.consecutiveFailures > 0 || rd.successRate < 100) lane.appendChild(el('p', 'state', t('Readings understood: {rate} %. Failed in a row: {n}.', { rate: rd.successRate, n: rd.consecutiveFailures })));
      }
      if (a.status !== 'needs-login' && a.status !== 'stopped' && !a.quarantined) {
        const check = el('button', null, t('Check now'));
        check.type = 'button';
        check.addEventListener('click', async () => {
          check.disabled = true;
          try { await post('/api/accounts/' + a.id + '/farm-check'); } catch (e) { showBanner(e.message); }
          refresh();
        });
        lane.appendChild(check);
      }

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
          const why = (f.queue || []).find((q) => q.appid === g.appid);
          li.title = name + ' (' + g.appid + ')' + (why && why.reason ? ' - ' + why.reason : '');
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

  // Each module's page runs in its own SANDBOXED FRAME (sandbox="allow-scripts", no allow-same-origin): it cannot read this page, its
  // cookies or storage, cannot call this panel's API itself and cannot move this page. It talks to the panel only through one
  // MessageChannel with a handful of fixed messages (protocol 1, see src/web/public/module-kit.js). Every message is checked here.
  const modules = new Map(); // id -> { title, container, frame, nonce, ready, shown, ... }
  const FRAME = { maxChars: 300000, perSecond: 100, flood: 1500, inFlight: 8, helloMs: 15000, maxHeight: 30000, maxDownloadChars: 2000000, maxArtChars: 600000 };


  // ---------- helpers offered to add-on modules (api.copy, api.download, api.lineChart, api.barChart) ----------

  async function copyToClipboard(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
    } catch (e) { /* fall through to the old way */ }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'offscreen';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(area);
    return ok;
  }

  // Hands a text file to the browser. Only called from a click of the owner; nothing is uploaded anywhere.
  function downloadText(name, text, type) {
    const safe = String(name).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'export.txt';
    const url = URL.createObjectURL(new Blob([text], { type: type || 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = safe;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs, text) {
    const node = document.createElementNS(SVG_NS, tag);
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

  function setModuleBadge(id, n) {
    const link = document.querySelector('nav a[data-view="mod-' + id + '"]');
    if (!link) return;
    let badge = link.querySelector('.nav-badge');
    const count = Number.isFinite(n) ? Math.max(0, Math.min(99, Math.floor(n))) : 0;
    if (count === 0) { if (badge) badge.remove(); return; }
    if (!badge) { badge = el('span', 'nav-badge'); link.appendChild(badge); }
    badge.textContent = String(count);
  }

  function frameTheme() { return app.theme === 'dark' || app.theme === 'light' ? app.theme : null; }

  function pushFrameState(m, kind) {
    if (m && m.ready && m.channel) m.channel.port1.postMessage({ t: kind, language: ui.language, timeZone: ui.timeZone, theme: frameTheme(), artwork: app.artwork });
  }

  function syncModuleVisibility() {
    modules.forEach((m, id) => { if (m.ready && m.channel) m.channel.port1.postMessage({ t: 'visible', value: app.view === 'mod-' + id && !document.hidden }); });
  }

  function failFrame(m, text) {
    if (m.dead) return;
    m.dead = true;
    clearTimeout(m.helloTimer);
    try { if (m.channel) m.channel.port1.close(); } catch (e) { /* closed */ }
    if (m.frame) m.frame.remove();
    m.container.textContent = text;
  }

  const FRAME_PATH_RE = /^[A-Za-z0-9_\-./?=&%:,+]{0,200}$/;

  async function frameRequest(id, m, d) {
    const reply = (extra) => { if (!m.dead) m.channel.port1.postMessage(Object.assign({ t: 'res', id: d.id }, extra)); };
    try {
      if (d.method === 'ART') {
        const appid = Number(d.path);
        if (!Number.isInteger(appid) || appid <= 0 || String(appid) !== d.path) throw new Error('Bad request.');
        const res = await fetch('/api/art/' + appid, { credentials: 'same-origin', cache: 'no-store' });
        if (!res.ok) throw new Error('No picture.');
        const blob = await res.blob();
        if (!/^image\/(png|jpeg|webp|x-icon)$/.test(blob.type) || blob.size > 400000) throw new Error('No picture.');
        const url = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(blob); });
        if (typeof url !== 'string' || url.length > FRAME.maxArtChars) throw new Error('No picture.');
        return reply({ ok: true, body: url });
      }
      if (typeof d.path !== 'string' || !FRAME_PATH_RE.test(d.path) || d.path.includes('..') || d.path.startsWith('/')) throw new Error('Bad request.');
      let data;
      if (d.method === 'GET') data = await api('/api/modules/' + id + '/' + d.path);
      else if (d.method === 'POST') {
        const body = d.body && typeof d.body === 'object' && !Array.isArray(d.body) ? d.body : {};
        if (JSON.stringify(body).length > 60000) throw new Error('The request is too large.');
        data = await post('/api/modules/' + id + '/' + d.path, body);
      } else throw new Error('Bad request.');
      if (JSON.stringify(data === undefined ? null : data).length > 2000000) throw new Error('The answer is too large.');
      reply({ ok: true, body: data === undefined ? null : data });
    } catch (e) {
      reply({ ok: false, error: String(e && e.message ? e.message : 'Request failed.').slice(0, 300) });
    }
  }

  const DOWNLOAD_TYPES = /^(text\/plain|text\/csv|application\/json)(;\s*charset=[A-Za-z0-9-]+)?$/i;

  function onFrameMessage(id, m, ev) {
    if (m.dead) return;
    const d = ev.data;
    if (!d || typeof d !== 'object' || Array.isArray(d) || typeof d.t !== 'string') return;
    if (!m.ready) {
      // the first message must be the handshake with this frame's one-time nonce and this module's id
      if (d.t !== 'hello' || d.v !== 1 || d.id !== id || typeof d.nonce !== 'string' || d.nonce !== m.nonce) return;
      m.ready = true;
      m.nonce = null;
      clearTimeout(m.helloTimer);
      pushFrameState(m, 'init');
      if (m.shown) m.channel.port1.postMessage({ t: 'show' });
      syncModuleVisibility();
      return;
    }
    // limits: a frame that floods the channel is closed (only this module stops, not the panel)
    const now = Date.now();
    m.times = (m.times || []).filter((x) => now - x < 10000);
    m.times.push(now);
    if (m.times.length > FRAME.flood) { failFrame(m, t('This module was stopped because it sent too many messages.')); return; }
    if (m.times.filter((x) => now - x < 1000).length > FRAME.perSecond) return;
    let size = 0;
    try { size = JSON.stringify(d).length; } catch (e) { return; }
    if (size > FRAME.maxChars) return;
    switch (d.t) {
      case 'req':
        if (!Number.isInteger(d.id) || d.id < 1 || (d.method !== 'GET' && d.method !== 'POST' && d.method !== 'ART')) return;
        if ((m.inFlight || 0) >= FRAME.inFlight) { m.channel.port1.postMessage({ t: 'res', id: d.id, ok: false, error: 'Too many requests at once.', status: 429 }); return; }
        m.inFlight = (m.inFlight || 0) + 1;
        frameRequest(id, m, d).finally(() => { m.inFlight -= 1; });
        return;
      case 'badge':
        if (Number.isFinite(d.n)) setModuleBadge(id, d.n);
        return;
      case 'height':
        if (Number.isFinite(d.px) && m.frame) m.frame.style.height = Math.max(40, Math.min(FRAME.maxHeight, Math.ceil(d.px))) + 'px';
        return;
      case 'download':
        if (typeof d.name === 'string' && typeof d.text === 'string' && typeof d.type === 'string' && d.text.length <= FRAME.maxDownloadChars && DOWNLOAD_TYPES.test(d.type) && now - (m.lastDownload || 0) > 1000) {
          m.lastDownload = now;
          downloadText(d.name, d.text, d.type);
        }
        return;
      default:
        return; // 'registered' and anything unknown: nothing to do
    }
  }

  function mountFrame(id, m) {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    m.nonce = btoa(String.fromCharCode.apply(null, bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const frame = document.createElement('iframe');
    frame.className = 'module-frame';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('allow', 'clipboard-write'); // only so the 2FA page can copy a code; nothing else is delegated to the frame
    frame.setAttribute('title', m.title);
    frame.src = '/modules/' + id + '/frame?n=' + m.nonce;
    frame.addEventListener('load', () => {
      if (m.channel || m.dead) return; // only the first document gets the channel; a frame that moves itself elsewhere gets nothing
      m.channel = new MessageChannel();
      m.channel.port1.onmessage = (ev) => onFrameMessage(id, m, ev);
      frame.contentWindow.postMessage({ t: 'vsa-init', v: 1 }, '*', [m.channel.port2]);
    });
    m.frame = frame;
    m.helloTimer = setTimeout(() => { if (!m.ready) failFrame(m, t('The page of this module could not be loaded.')); }, FRAME.helloMs);
    m.container.appendChild(frame);
  }

  function showModule(id) {
    const m = modules.get(id);
    if (!m) return;
    m.shown = true;
    if (m.ready && !m.shownSent) { m.shownSent = true; m.channel.port1.postMessage({ t: 'show' }); }
    syncModuleVisibility();
  }

  async function loadModules() {
    if (app.modulesLoaded) return;
    app.modulesLoaded = true;
    let list = [];
    try { list = (await api('/api/modules')).modules; } catch (e) { return; }

    $('module-group').hidden = list.filter((mod) => !mod.builtin).length === 0;
    list.forEach((mod) => {
      const name = 'mod-' + mod.id;
      VIEWS.push(name);

      const link = el('a');
      link.href = '#' + name;
      link.dataset.view = name;
      link.appendChild(icon('modules'));
      link.appendChild(el('span', null, mod.title));
      if (mod.builtin) $('module-group').before(link); // part of the program: in the main list, not under "Modules"
      else $('module-nav').appendChild(link);

      const view = el('section', 'view');
      view.id = 'view-' + name;
      view.hidden = true;
      const head = el('header', 'view-head');
      head.appendChild(el('h2', null, mod.title));
      view.appendChild(head);
      const container = el('div', 'module-body');
      view.appendChild(container);
      $('module-views').appendChild(view);

      const entry = { title: mod.title, container, frame: null, channel: null, nonce: null, ready: false, shown: false, dead: false };
      modules.set(mod.id, entry);
      mountFrame(mod.id, entry);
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

  // A drop-down, grouped by region (Africa, America, Europe, ...), not a field to type in. A zone stored earlier that is not in the browser's list
  // is kept as the first entry, so opening the settings never silently changes it.
  function fillZoneSelect(select, value) {
    select.textContent = '';
    const names = zoneNames();
    const groups = new Map();
    names.forEach((name) => {
      const slash = name.indexOf('/');
      const region = slash > 0 ? name.slice(0, slash) : t('General');
      if (!groups.has(region)) groups.set(region, []);
      groups.get(region).push(name);
    });
    if (value && !names.includes(value)) {
      const first = document.createElement('option');
      first.value = value; first.textContent = value;
      select.appendChild(first);
    }
    Array.from(groups.keys()).sort((x, y) => (x === t('General') ? -1 : y === t('General') ? 1 : x.localeCompare(y))).forEach((region) => {
      const group = document.createElement('optgroup');
      group.label = region;
      groups.get(region).forEach((name) => {
        const option = document.createElement('option');
        option.value = name;
        option.textContent = name; // the full name, as written in the list of time zones: the closed list then shows Europe/Warsaw, not just Warsaw
        group.appendChild(option);
      });
      select.appendChild(group);
    });
    select.value = value || names[0];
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
    modules.forEach((m) => pushFrameState(m, 'lang'));
    if (ui.timeZone === null) showZoneDialog(); else $('zone-dialog').hidden = true;
  }

  async function saveUi(language, timeZone) {
    const data = await post('/api/ui', { language, timeZone });
    applyUi(data.ui);
    return data.ui;
  }

  function showZoneDialog() {
    fillLanguageSelect($('zone-language'), ui.language);
    const input = $('zone-input');
    fillZoneSelect(input, ui.timeZone || browserZone());
    $('zone-msg').textContent = '';
    $('zone-dialog').hidden = false;
    input.focus();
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
    fillLanguageSelect($('ui-language'), ui.language);
    fillZoneSelect($('ui-zone'), ui.timeZone || browserZone());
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

  // The warnings of the account security view are fixed English sentences made by the program; they are translated here by exact match (anything else is shown as it is).
  function secText(w) {
    const days = /^The saved login runs out in about (\d+) days\.$/.exec(w);
    if (days) return t('The saved login runs out in about {n} days.', { n: days[1] });
    const known = {
      'The saved login is no longer accepted: sign in again.': t('The saved login is no longer accepted: sign in again.'),
      'The saved login has expired.': t('The saved login has expired.'),
      'A local 2FA set-up was started and not finished.': t('A local 2FA set-up was started and not finished.'),
      'The account is in quarantine.': t('The account is in quarantine.'),
      'No key recovery copy was made: if the key folder is lost, sealed secrets cannot be read.': t('No key recovery copy was made: if the key folder is lost, sealed secrets cannot be read.'),
      'The key recovery copy does not cover the current keys: make a new one.': t('The key recovery copy does not cover the current keys: make a new one.')
    };
    return Object.prototype.hasOwnProperty.call(known, w) ? known[w] : w;
  }

  async function loadOversight() {
    const msg = $('ov-msg'); msg.className = 'msg'; msg.textContent = '';
    let d;
    try { d = await api('/api/oversight'); } catch (e) { if (!e.signedOut) { msg.className = 'msg bad'; msg.textContent = e.message; } return; }
    const inbox = $('ov-inbox'); inbox.textContent = '';
    if (!d.inbox) $('ov-inbox-count').textContent = '';
    else {
      $('ov-inbox-count').textContent = t('{unread} unread of {total}.', { unread: d.inbox.status.unread, total: d.inbox.status.entries });
      if (!d.inbox.entries.length) inbox.appendChild(el('p', 'note', t('The inbox is empty.')));
      d.inbox.entries.forEach((e) => {
        const card = el('div', 'mod-card');
        const head = el('div', 'mod-head');
        head.appendChild(el('strong', null, e.text));
        const pills = el('div', 'mod-pills');
        pills.appendChild(el('span', 'pill' + (e.priority === 'high' ? ' bad' : ''), e.priority));
        pills.appendChild(el('span', 'pill', e.source + (e.count > 1 ? ' ×' + e.count : '')));
        head.appendChild(pills); card.appendChild(head);
        card.appendChild(el('p', 'mod-line', new Date(e.lastAt).toLocaleString(ui.language)));
        const row = el('div', 'mtools');
        if (!e.read) { const b = el('button', null, t('Mark read')); b.type = 'button'; b.addEventListener('click', () => inboxOp({ op: 'read', id: e.id })); row.appendChild(b); }
        const r = el('button', null, t('Remove')); r.type = 'button'; r.addEventListener('click', () => inboxOp({ op: 'remove', id: e.id })); row.appendChild(r);
        card.appendChild(row); inbox.appendChild(card);
      });
    }
    const mods = $('ov-modules'); mods.textContent = '';
    d.observatory.modules.forEach((m) => {
      const card = el('div', 'mod-card');
      card.appendChild(el('p', 'mod-line', t('{title}: {crashes} crash(es), {withdrawn} permission(s) withdrawn.', { title: m.title, crashes: m.sinceStart.crashes, withdrawn: m.sinceStart.permissionsWithdrawn.length })));
      card.appendChild(el('p', 'note', !m.running ? t('Not running.') : m.memory && m.cpu
        ? t('Memory {mb} MB (heap cap {cap} MB), CPU {s} s since start.', { mb: Math.round(m.memory.rssBytes / 1048576), cap: m.memory.limitMb, s: m.cpu.seconds })
        : t('CPU and memory: not measured here.')));
      mods.appendChild(card);
    });
    const sec = $('ov-security'); sec.textContent = '';
    d.security.accounts.forEach((a) => {
      const card = el('div', 'mod-card');
      card.appendChild(el('p', 'mod-line', t('{label}: session {session}, 2FA {twofa}', { label: a.label, session: a.session + (a.loginDaysLeft !== null ? ' (' + a.loginDaysLeft + ')' : ''), twofa: a.twofa })));
      a.warnings.forEach((w) => card.appendChild(el('p', 'note bad', secText(w))));
      sec.appendChild(card);
    });
    d.security.warnings.forEach((w) => sec.appendChild(el('p', 'note bad', secText(w))));
  }
  async function inboxOp(body) {
    try { await post('/api/inbox', body); } catch (e) { const msg = $('ov-msg'); msg.className = 'msg bad'; msg.textContent = e.message; return; }
    loadOversight();
  }
  $('ov-readall').addEventListener('click', () => inboxOp({ op: 'readall' }));
  $('ov-clear').addEventListener('click', () => { if (window.confirm(t('Empty the inbox'))) inboxOp({ op: 'clear', confirm: true }); });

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
    // A label under every bar only while they fit; with more days, one label every few bars, counted back from today, as day.month.
    const step = days.length > 45 ? 7 : days.length > 20 ? 4 : days.length > 12 ? 2 : 1;
    days.forEach((d, i) => {
      const bar = el('div', 'bar' + (i === days.length - 1 ? ' today' : ''));
      const col = el('div', 'col' + (d.gameMinutes === 0 ? ' zero' : ''));
      col.style.height = Math.max(2, Math.round((d.gameMinutes / max) * 100)) + '%';
      bar.title = d.day + ': ' + gameHours(d.gameMinutes);
      bar.appendChild(col);
      const labelled = (days.length - 1 - i) % step === 0;
      bar.appendChild(el('span', 'lbl' + (labelled ? '' : ' skip'), labelled ? (step > 1 ? d.day.slice(8) + '.' + d.day.slice(5, 7) : d.day.slice(8)) : ''));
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

  // ---------- module manager ----------
  // What is installed and what the safety check found (src/module-scan.js). Switch on or off here; code is added only on the machine.

  let modCenter = null;
  const VERDICT_TEXT = (v) => (v === 'warnings' ? t('Passed with warnings') : v === 'clear' ? t('No known violation found') : t('Blocked'));
  const SOURCE_TEXT = (v) => (v === 'built-in' ? t('Built in') : v === 'bundled' ? t('Ships with the program') : t('Added by you'));

  async function loadModuleCenter() {
    try { modCenter = await api('/api/module-center'); } catch (e) { if (!e.signedOut) { $('mods-msg').className = 'msg bad'; $('mods-msg').textContent = e.message; } return; }
    renderModuleCenter();
  }

  function renderModuleCenter() {
    const s = modCenter;
    if (!s) return;
    $('mods-count').textContent = t('{n} of {max} modules switched on.', { n: s.enabledCount, max: s.limit });
    $('mods-add').textContent = ''; // fill() appends: without this the sentence was added again on every refresh
    fill($('mods-add'), t('To add a module of your own, run this on the machine: {cmd}. The panel never takes module code.'), { cmd: el('code', null, 'vsa-idle module add FOLDER') });
    const list = $('mods-list');
    list.textContent = '';
    s.modules.forEach((m) => {
      const card = el('article', 'mod-card');
      const head = el('div', 'mod-head');
      head.appendChild(el('h3', null, m.title + (m.version ? ' ' + m.version : '')));
      const pills = el('div', 'mod-pills');
      pills.appendChild(el('span', 'pill', SOURCE_TEXT(m.source)));
      pills.appendChild(el('span', 'pill' + (m.running ? ' ok' : ''), m.running ? t('Running') : t('Off')));
      if (m.restartNeeded) pills.appendChild(el('span', 'pill warn', t('Restart needed')));
      pills.appendChild(el('span', 'pill ' + (m.verdict === 'blocked' ? 'bad' : m.verdict === 'warnings' ? 'warn' : 'ok'), VERDICT_TEXT(m.verdict)));
      head.appendChild(pills);
      card.appendChild(head);
      const none = t('nothing');
      card.appendChild(el('p', 'mod-line', t('Asks for: {list}', { list: m.needs.length ? m.needs.join(', ') : none })));
      card.appendChild(el('p', 'mod-line', t('Given: {list}', { list: m.granted.length ? m.granted.join(', ') : none })));
      card.appendChild(el('p', 'mod-line', m.network.length ? t('Network: {hosts}', { hosts: m.network.join(', ') }) : t('Network: none declared')));
      if (m.source === 'added' && !m.approved) card.appendChild(el('p', 'mod-line bad', t('Not approved with its current files')));
      if (m.findings.length) {
        const more = el('details', 'mod-found');
        more.appendChild(el('summary', null, t('What the check found')));
        const ul = el('ul');
        m.findings.forEach((f) => ul.appendChild(el('li', f.level, (f.file ? f.file + (f.line ? ':' + f.line : '') + '  ' : '') + f.message)));
        more.appendChild(ul);
        card.appendChild(more);
      }
      if (m.source !== 'built-in') {
        const btn = el('button', m.enabled ? 'quiet' : 'primary', m.enabled ? t('Switch off') : t('Switch on'));
        btn.type = 'button';
        btn.disabled = !m.enabled && (m.verdict === 'blocked' || (m.source === 'added' && !m.approved));
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          const msg = $('mods-msg');
          try {
            modCenter = await post('/api/module-center', { action: m.enabled ? 'disable' : 'enable', id: m.key });
            msg.className = 'msg ok';
            msg.textContent = t('Saved. It starts or stops at the next restart.');
            renderModuleCenter();
          } catch (e) {
            if (e.signedOut) return;
            msg.className = 'msg bad';
            msg.textContent = t('Could not do that: {error}', { error: e.message });
            btn.disabled = false;
          }
        });
        const actions = el('div', 'mod-actions');
        actions.appendChild(btn);
        card.appendChild(actions);
      }
      if (m.running && m.granted.length) {
        const wd = el('button', 'quiet', t('Withdraw permissions'));
        wd.type = 'button';
        wd.addEventListener('click', async () => {
          if (!window.confirm(t('Withdraw every permission of this module now? The module stops at once and starts again only after the program is restarted.'))) return;
          wd.disabled = true;
          const msg = $('mods-msg');
          try {
            const r = await post('/api/modules/' + encodeURIComponent(m.id) + '/revoke', { stop: true });
            msg.className = r.noActiveAccess ? 'msg ok' : 'msg bad';
            msg.textContent = t('Withdrawn: {list}. Next calls refused: {blocked}. Single-use consents cancelled: {n}. Process: {process}. No access left, confirmed: {none}.', {
              list: r.withdrawn.join(', ') || t('nothing'), blocked: r.nextCallsBlocked ? t('confirmed') : t('not confirmed'), n: r.consentsCancelled,
              process: r.processEnded === true ? t('ended') : r.processEnded === null ? t('was not running') : t('did not end'), none: r.noActiveAccess ? t('confirmed') : t('not confirmed')
            });
            loadModuleCenter();
          } catch (e) {
            if (e.signedOut) return;
            msg.className = 'msg bad';
            msg.textContent = t('Could not do that: {error}', { error: e.message });
            wd.disabled = false;
          }
        });
        let actions2 = card.querySelector('.mod-actions');
        if (!actions2) { actions2 = el('div', 'mod-actions'); card.appendChild(actions2); }
        actions2.appendChild(wd);
      }
      list.appendChild(card);
    });
  }

  // ---------- API tokens ----------

  let apiState = null;

  async function loadApiTokens() {
    try { apiState = await api('/api/tokens'); } catch (e) { if (!e.signedOut) { $('api-msg').className = 'msg bad'; $('api-msg').textContent = e.message; } return; }
    renderApiTokens();
  }

  function renderApiTokens() {
    const s = apiState;
    if (!s) return;
    $('api-help').textContent = '';
    fill($('api-help'), t('The description of the API for tools: {cmd}'), { cmd: el('code', null, 'vsa-idle api openapi') });
    $('api-form').querySelector('button').disabled = s.tokens.length >= s.max;
    const list = $('api-list');
    list.textContent = '';
    if (s.tokens.length === 0) list.appendChild(el('div', 'empty', t('No tokens yet.')));
    s.tokens.forEach((k) => {
      const row = el('div', 'tok-row');
      const text = el('div', 'tok-text');
      text.appendChild(el('b', null, k.label));
      text.appendChild(el('small', null, 'id ' + k.id + ' · ' + (k.expired ? t('expired') : t('until {date}', { date: new Date(k.expiresAt).toLocaleDateString(ui.language, { timeZone: ui.timeZone || undefined }) })) + ' · ' + (k.lastUsedAt ? t('last used {time}', { time: stampText(k.lastUsedAt) }) : t('not used since the start'))));
      row.appendChild(text);
      const revoke = el('button', 'quiet', t('Revoke'));
      revoke.type = 'button';
      revoke.addEventListener('click', async () => {
        revoke.disabled = true;
        try { apiState = Object.assign({}, apiState, await post('/api/tokens', { revoke: k.id })); renderApiTokens(); } catch (e) { if (!e.signedOut) { $('api-msg').className = 'msg bad'; $('api-msg').textContent = t('Could not do that: {error}', { error: e.message }); revoke.disabled = false; } }
      });
      row.appendChild(revoke);
      list.appendChild(row);
    });
  }

  $('api-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('api-msg');
    msg.className = 'msg';
    msg.textContent = '';
    try {
      const out = await post('/api/tokens', { label: $('api-label').value, days: Number($('api-days').value) });
      apiState = Object.assign({}, apiState, { tokens: out.tokens });
      $('api-new-value').textContent = out.created.token;
      $('api-new').hidden = false;
      $('api-label').value = '';
      renderApiTokens();
    } catch (err) {
      if (!err.signedOut) { msg.className = 'msg bad'; msg.textContent = t('Could not do that: {error}', { error: err.message }); }
    }
  });
  $('api-copy').addEventListener('click', async () => {
    const msg = $('api-msg');
    msg.className = (await copyToClipboard($('api-new-value').textContent)) ? 'msg ok' : 'msg bad';
    msg.textContent = msg.className === 'msg ok' ? t('Copied.') : t('Could not copy. Select the token and copy it by hand.');
  });
  // the token is shown once: leaving the page removes it from the screen
  window.addEventListener('hashchange', () => { $('api-new').hidden = true; $('api-new-value').textContent = ''; });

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
      if (app.view === 'group') renderGroup();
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
    // which service the code belongs to, so a substituted address cannot pass unnoticed
    const hostLine = (state === 'waiting' || state === 'scanned') && typeof s.host === 'string' && /^[a-z0-9.-]{1,60}$/.test(s.host) ? t('This code belongs to Steam ({host}). Scan it only with the official Steam mobile app.', { host: s.host }) : '';

    let note = hostLine;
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
  $('more').addEventListener('click', () => { const open = $('more-sheet').hidden; if (open) buildMore(); setMore(open); });
  $('more-scrim').addEventListener('click', () => setMore(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('more-sheet').hidden) { setMore(false); $('more').focus(); } });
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
  // The anonymized report: fetched from the program (already redacted there), shown for reading, copied only when Copy report is pressed.
  $('log-report').addEventListener('click', async () => {
    try {
      const data = await api('/api/report');
      $('report-text').value = typeof data.text === 'string' ? data.text : '';
      $('report-dialog').hidden = false;
      $('report-text').focus();
    } catch (e) { showBanner(e.message); }
  });
  $('report-close').addEventListener('click', () => { $('report-dialog').hidden = true; $('report-text').value = ''; });
  $('report-copy').addEventListener('click', async () => {
    const button = $('report-copy');
    try { await navigator.clipboard.writeText($('report-text').value); button.textContent = t('Copied'); } catch (e) { button.textContent = t('Copy failed'); }
    setTimeout(() => { button.textContent = t('Copy report'); }, 1500);
  });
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
      // the welcome moment covers the screen first; the panel loads behind it
      if (window.vsaWelcome) window.vsaWelcome.play(t('Welcome back to VSA Core'), { onCovered: refresh });
      else refresh();
    } catch (e) {
      $('login-error').textContent = e.message;
    }
  });

  $('logout').addEventListener('click', async () => {
    try { await post('/api/logout'); } catch (e) { /* already signed out */ }
    showLogin();
  });

  $('logout-all').addEventListener('click', async () => {
    try { await post('/api/logout', { all: true }); } catch (e) { /* already signed out */ }
    showLogin();
  });

  function loginTexts() {
    const password = app.authMode === 'password';
    $('token-label').textContent = password ? t('Password') : t('Access token');
    $('login-hint').textContent = password
      ? t('Use the username and password you set with vsa-idle web-password. Forgot them? On the machine that runs vsa-idle, run: vsa-idle web-password --remove')
      : t('The token is shown in the terminal where vsa-idle runs (a new one at each start), or print it with: vsa-idle web-token. To sign in with a username and password instead, run: vsa-idle web-password');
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
