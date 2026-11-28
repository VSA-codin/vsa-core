/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const fs = require('fs');

const PERSONAS = ['online', 'away', 'invisible', 'offline'];
const IDLE_MODES = ['all', 'selected'];
const MAX_SELECTED_APPS = 5000;

// Languages of the web panel (the texts live in src/web/public/i18n.js). English is the main language.
const LANGUAGES = Object.freeze(['en', 'pl', 'de', 'ru', 'es', 'fr']);

// Per-account overrides: only these keys, each one optional (missing = use the global value).
const ACCOUNT_KEYS = Object.freeze(['persona', 'farmEnabled', 'rotateHours', 'batchSize', 'mode', 'selectedApps', 'goals', 'activeHours', 'stopAfterHours', 'note', 'group']);
const MAX_GOALS = 200;

function validTimeZone(zone) {
    if (typeof zone !== 'string' || zone.length === 0 || zone.length > 64 || !/^[A-Za-z0-9_+\-\/]+$/.test(zone)) return false;
    try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; } catch (err) { return false; }
}

const DEFAULTS = Object.freeze({
    // Steam shows idling as "In-game" to friends unless the profile is invisible.
    persona: 'invisible',
    // null = every account that has a saved login token
    accounts: null,
    idle: Object.freeze({
        // "all": every owned game. "selected": only the games in selectedApps.
        mode: 'all',
        selectedApps: [],
        batchSize: 32,
        rotateHours: 6,
        excludeApps: [],
        // Idle only between these times (24 h clock, in the panel's time zone), e.g. { from: "22:00", to: "07:00" }. null = always.
        activeHours: null
    }),
    // Card farming is off by default: it needs a web session and has not been
    // verified against live Steam by the author yet.
    farm: Object.freeze({
        enabled: false,
        simultaneous: 32,
        recheckMinutes: 15
    }),
    // Panel language and time zone. The time zone has no default on purpose: the panel asks for it once.
    ui: Object.freeze({ language: 'en', timeZone: null }),
    // Overrides per login name, see ACCOUNT_KEYS.
    accountSettings: Object.freeze({}),
    // Optional messages to your own Telegram bot (problems and a daily summary). Off by default; the only
    // thing in this program that talks to anything besides Steam. See the README.
    notify: Object.freeze({
        telegram: Object.freeze({
            enabled: false,
            botToken: '',
            chatId: '',
            problems: true,
            startup: true,
            farmDone: true,
            rep4rep: true,
            profileNames: true,
            panelUrl: null,
            dailySummary: '22:00',
            offlineMinutes: 30,
            tokenExpiry: true,
            goals: true,
            system: true,
            freeGames: true,
            rep4repStaleHours: 48,
            sendBackup: false,
            backupAt: '22:00',
            backupWithPassphrase: true
        })
    }),
    // Encrypted backup file written to this machine by itself. Off by default: it needs a password in this file.
    backup: Object.freeze({ auto: false, password: '', everyDays: 1, keepDays: 7, keep: null, dir: null }),
    // Free-to-keep offers from the public Steam store page. Off by default: it is one more internet address (store.steampowered.com).
    freeGames: Object.freeze({ enabled: false, country: 'us' }),
    // Panel add-ons (folders you list yourself, loaded from disk, never downloaded). See docs in the README.
    modules: Object.freeze([]),
    // Web panel: off by default and loopback only. See the README before changing "host".
    web: Object.freeze({
        enabled: false,
        host: '127.0.0.1',
        port: 8787,
        allowedHosts: [],
        // Game images in the panel, downloaded by this program (not the browser) and cached in the data folder.
        artwork: true,
        // Adds "Secure" to the panel's session cookie. Turn it on only when you always open the panel
        // through https:// (a TLS proxy or "tailscale serve"): a browser then refuses to send the cookie
        // over plain http. Safari also refuses it on http://127.0.0.1, so leave it off for an SSH tunnel.
        secureCookie: false,
        // A new access token for every start of vsa-idle (ignored when a panel user name and password are set).
        rotateToken: true
    })
});

function fail(message) {
    throw new Error('Invalid config: ' + message);
}

// { from: "22:00", to: "07:00" }: the window may cross midnight. from and to must differ.
function validateActiveHours(value, label) {
    const ok = value !== null && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).every((k) => k === 'from' || k === 'to') &&
        typeof value.from === 'string' && typeof value.to === 'string' &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(value.from) && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.to) && value.from !== value.to;
    if (!ok) fail(label + ' must look like { "from": "22:00", "to": "07:00" } (24 hours, the two times must differ).');
    return { from: value.from, to: value.to };
}

// { "730": 500 }: stop idling a game after this many hours (counted from the minutes this program played it).
function validateGoals(value, label) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(label + ' must be an object like { "730": 500 } (app ID: hours).');
    const keys = Object.keys(value);
    if (keys.length > MAX_GOALS) fail(label + ' has too many games (at most ' + MAX_GOALS + ').');
    const out = {};
    for (const key of keys) {
        const hours = value[key];
        if (!/^[1-9]\d{0,9}$/.test(key) || typeof hours !== 'number' || !Number.isFinite(hours) || hours < 1 || hours > 100000) {
            fail(label + ' needs positive app IDs with hours from 1 to 100000.');
        }
        out[key] = hours;
    }
    return out;
}

// One account's overrides: { persona, farmEnabled, rotateHours, batchSize, mode, selectedApps }, every key optional.
function validateAccountOverride(value, label) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(label + ' must be an object.');
    const unknown = Object.keys(value).filter((k) => !ACCOUNT_KEYS.includes(k));
    if (unknown.length) fail(label + ' has unknown settings: ' + unknown.join(', ') + '.');
    const out = {};
    if (value.persona !== undefined) {
        if (!PERSONAS.includes(value.persona)) fail(label + ' "persona" must be one of ' + PERSONAS.join(', ') + '.');
        out.persona = value.persona;
    }
    if (value.farmEnabled !== undefined) {
        if (typeof value.farmEnabled !== 'boolean') fail(label + ' "farmEnabled" must be true or false.');
        out.farmEnabled = value.farmEnabled;
    }
    if (value.rotateHours !== undefined) {
        if (typeof value.rotateHours !== 'number' || !Number.isFinite(value.rotateHours) || value.rotateHours < 0.5 || value.rotateHours > 168) fail(label + ' "rotateHours" must be a number from 0.5 to 168.');
        out.rotateHours = value.rotateHours;
    }
    if (value.batchSize !== undefined) {
        if (!Number.isInteger(value.batchSize) || value.batchSize < 1 || value.batchSize > 32) fail(label + ' "batchSize" must be a whole number from 1 to 32.');
        out.batchSize = value.batchSize;
    }
    if (value.mode !== undefined) {
        if (!IDLE_MODES.includes(value.mode)) fail(label + ' "mode" must be "all" (whole library) or "selected" (only the games you choose).');
        out.mode = value.mode;
    }
    if (value.selectedApps !== undefined) {
        const list = value.selectedApps;
        if (!Array.isArray(list) || list.length > MAX_SELECTED_APPS || list.some((id) => !Number.isInteger(id) || id <= 0)) {
            fail(label + ' "selectedApps" must be a list of positive app IDs (at most ' + MAX_SELECTED_APPS + ').');
        }
        out.selectedApps = [...new Set(list)];
    }
    if (value.goals !== undefined) out.goals = validateGoals(value.goals, label + ' "goals"');
    if (value.stopAfterHours !== undefined) {
        const h = value.stopAfterHours;
        if (typeof h !== 'number' || !Number.isFinite(h) || h < 0.5 || h > 100000) fail(label + ' "stopAfterHours" must be a number from 0.5 to 100000.');
        out.stopAfterHours = h;
    }
    if (value.activeHours !== undefined) out.activeHours = validateActiveHours(value.activeHours, label + ' "activeHours"');
    if (value.note !== undefined) {
        if (typeof value.note !== 'string' || !value.note.trim() || value.note.length > 200 || /[\u0000-\u001f]/.test(value.note)) fail(label + ' "note" must be text of up to 200 characters.');
        out.note = value.note.trim();
    }
    if (value.group !== undefined) {
        if (typeof value.group !== 'string' || !value.group.trim() || value.group.length > 24 || /[\u0000-\u001f]/.test(value.group)) fail(label + ' "group" must be a name of up to 24 characters.');
        out.group = value.group.trim();
    }
    if (out.mode === 'selected' && (!out.selectedApps || out.selectedApps.length === 0)) {
        fail(label + ' has "mode": "selected" but no "selectedApps". Choose at least one game, or use "all".');
    }
    return out;
}

function validateAccountSettings(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('"accountSettings" must be an object.');
    const names = Object.keys(raw);
    if (names.length > 64) fail('"accountSettings" has too many accounts.');
    const out = {};
    for (const name of names) {
        if (!name.trim() || name.length > 64) fail('"accountSettings" has an invalid login name.');
        const one = validateAccountOverride(raw[name], '"accountSettings.<login>"');
        if (Object.keys(one).length) out[name] = one;
    }
    return out;
}

const TELEGRAM_KEYS = ['enabled', 'botToken', 'chatId', 'problems', 'startup', 'farmDone', 'rep4rep', 'profileNames', 'panelUrl', 'dailySummary', 'offlineMinutes', 'tokenExpiry', 'goals', 'system', 'freeGames', 'rep4repStaleHours', 'sendBackup', 'backupAt', 'backupWithPassphrase'];

// "notify.telegram": the bot token comes from BotFather, the chat ID from your own conversation with the bot.
function validateNotify(raw) {
    const d = DEFAULTS.notify.telegram;
    if (raw === undefined) return { telegram: Object.assign({}, d) };
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('"notify" must be an object.');
    const unknownGroup = Object.keys(raw).filter((k) => k !== 'telegram');
    if (unknownGroup.length) fail('"notify" has unknown settings: ' + unknownGroup.join(', ') + '.');

    const tg = raw.telegram === undefined ? {} : raw.telegram;
    if (tg === null || typeof tg !== 'object' || Array.isArray(tg)) fail('"notify.telegram" must be an object.');
    const unknown = Object.keys(tg).filter((k) => !TELEGRAM_KEYS.includes(k));
    if (unknown.length) fail('"notify.telegram" has unknown settings: ' + unknown.join(', ') + '.');

    const bool = (name) => {
        const value = tg[name] === undefined ? d[name] : tg[name];
        if (typeof value !== 'boolean') fail('"notify.telegram.' + name + '" must be true or false.');
        return value;
    };
    const enabled = bool('enabled');
    const problems = bool('problems');
    const startup = bool('startup');
    const farmDone = bool('farmDone');
    const rep4rep = bool('rep4rep');
    const profileNames = bool('profileNames');
    const tokenExpiry = bool('tokenExpiry');
    const goals = bool('goals');
    const system = bool('system');
    const freeGames = bool('freeGames');
    const sendBackup = bool('sendBackup');
    const backupWithPassphrase = bool('backupWithPassphrase');
    const backupAt = tg.backupAt === undefined ? d.backupAt : tg.backupAt;
    if (typeof backupAt !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(backupAt)) {
        fail('"notify.telegram.backupAt" must be a time like "22:00" (24 hours, in the panel time zone).');
    }

    // The link added at the end of every message, normally the address you open the panel with.
    const panelUrl = tg.panelUrl === undefined ? d.panelUrl : tg.panelUrl;
    if (panelUrl !== null) {
        let parsed = null;
        try { parsed = typeof panelUrl === 'string' && panelUrl.length <= 200 ? new URL(panelUrl) : null; } catch (err) { parsed = null; }
        if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password) {
            fail('"notify.telegram.panelUrl" must be an https:// address (for example your Tailscale panel address), or null.');
        }
    }

    const botToken = tg.botToken === undefined ? d.botToken : tg.botToken;
    if (typeof botToken !== 'string' || (botToken !== '' && !/^\d{5,15}:[A-Za-z0-9_-]{20,64}$/.test(botToken))) {
        fail('"notify.telegram.botToken" must be the token from BotFather (looks like 123456789:AA...).');
    }

    const chatRaw = tg.chatId === undefined ? d.chatId : tg.chatId;
    const chatId = typeof chatRaw === 'number' && Number.isSafeInteger(chatRaw) ? String(chatRaw) : chatRaw;
    if (typeof chatId !== 'string' || (chatId !== '' && !/^-?\d{1,20}$/.test(chatId))) {
        fail('"notify.telegram.chatId" must be the numeric ID of your conversation with the bot.');
    }

    if (enabled && (!botToken || !chatId)) fail('"notify.telegram.enabled" is true but "botToken" or "chatId" is empty.');

    const dailySummary = tg.dailySummary === undefined ? d.dailySummary : tg.dailySummary;
    if (dailySummary !== null && (typeof dailySummary !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(dailySummary))) {
        fail('"notify.telegram.dailySummary" must be a time like "20:00" (24 hours), or null for no summary.');
    }

    const offlineMinutes = tg.offlineMinutes === undefined ? d.offlineMinutes : tg.offlineMinutes;
    if (typeof offlineMinutes !== 'number' || !Number.isFinite(offlineMinutes) || offlineMinutes < 5 || offlineMinutes > 1440) {
        fail('"notify.telegram.offlineMinutes" must be a number from 5 to 1440.');
    }

    const rep4repStaleHours = tg.rep4repStaleHours === undefined ? d.rep4repStaleHours : tg.rep4repStaleHours;
    if (typeof rep4repStaleHours !== 'number' || !Number.isFinite(rep4repStaleHours) || (rep4repStaleHours !== 0 && (rep4repStaleHours < 6 || rep4repStaleHours > 720))) {
        fail('"notify.telegram.rep4repStaleHours" must be 0 (off) or a number of hours from 6 to 720.');
    }

    return { telegram: { enabled, botToken, chatId, problems, startup, farmDone, rep4rep, profileNames, panelUrl, dailySummary, offlineMinutes, tokenExpiry, goals, system, freeGames, rep4repStaleHours, sendBackup, backupAt, backupWithPassphrase } };
}

// "backup": an encrypted copy written by the program itself every few days (see src/autobackup.js).
function validateBackup(raw) {
    const d = DEFAULTS.backup;
    if (raw === undefined) return Object.assign({}, d);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('"backup" must be an object.');
    const unknown = Object.keys(raw).filter((k) => !Object.keys(d).includes(k));
    if (unknown.length) fail('"backup" has unknown settings: ' + unknown.join(', ') + '.');
    const auto = raw.auto === undefined ? d.auto : raw.auto;
    if (typeof auto !== 'boolean') fail('"backup.auto" must be true or false.');
    const password = raw.password === undefined ? d.password : raw.password;
    if (typeof password !== 'string' || password.length > 200) fail('"backup.password" must be text.');
    if (auto && password.length < 8) fail('"backup.auto" is true but "backup.password" is shorter than 8 characters.');
    const everyDays = raw.everyDays === undefined ? d.everyDays : raw.everyDays;
    if (!Number.isInteger(everyDays) || everyDays < 1 || everyDays > 90) fail('"backup.everyDays" must be a whole number from 1 to 90.');
    const keepDays = raw.keepDays === undefined ? d.keepDays : raw.keepDays;
    if (!Number.isInteger(keepDays) || keepDays < 1 || keepDays > 365) fail('"backup.keepDays" must be a whole number from 1 to 365.');
    const keep = raw.keep === undefined ? d.keep : raw.keep;
    if (keep !== null && (!Number.isInteger(keep) || keep < 1 || keep > 500)) fail('"backup.keep" must be null (no limit) or a whole number from 1 to 500.');
    const dir = raw.dir === undefined ? d.dir : raw.dir;
    if (dir !== null && (typeof dir !== 'string' || !dir.trim() || dir.length > 300 || /[\u0000-\u001f]/.test(dir))) fail('"backup.dir" must be a folder path or null.');
    return { auto, password, everyDays, keepDays, keep, dir: dir === null ? null : dir.trim() };
}

// "freeGames": look at the public "specials" list of the Steam store for games that are free to keep for a while.
function validateFreeGames(raw) {
    const d = DEFAULTS.freeGames;
    if (raw === undefined) return Object.assign({}, d);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('"freeGames" must be an object.');
    const unknown = Object.keys(raw).filter((k) => !Object.keys(d).includes(k));
    if (unknown.length) fail('"freeGames" has unknown settings: ' + unknown.join(', ') + '.');
    const enabled = raw.enabled === undefined ? d.enabled : raw.enabled;
    if (typeof enabled !== 'boolean') fail('"freeGames.enabled" must be true or false.');
    const country = raw.country === undefined ? d.country : raw.country;
    if (typeof country !== 'string' || !/^[a-z]{2}$/.test(country)) fail('"freeGames.country" must be a two-letter country code in lower case, for example "pl".');
    return { enabled, country };
}

function validate(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        fail('the file must contain a JSON object.');
    }

    const idle = raw.idle === undefined ? {} : raw.idle;
    if (idle === null || typeof idle !== 'object' || Array.isArray(idle)) {
        fail('"idle" must be an object.');
    }

    const persona = raw.persona === undefined ? DEFAULTS.persona : raw.persona;
    if (!PERSONAS.includes(persona)) {
        fail('"persona" must be one of ' + PERSONAS.join(', ') + '.');
    }

    let accounts = raw.accounts === undefined ? DEFAULTS.accounts : raw.accounts;
    if (accounts !== null) {
        if (!Array.isArray(accounts) || accounts.some((a) => typeof a !== 'string' || !a.trim())) {
            fail('"accounts" must be null or a list of login names.');
        }
        accounts = accounts.map((a) => a.trim());
    }

    const mode = idle.mode === undefined ? DEFAULTS.idle.mode : idle.mode;
    if (!IDLE_MODES.includes(mode)) {
        fail('"idle.mode" must be "all" (whole library) or "selected" (only the games you choose).');
    }

    const selectedApps = idle.selectedApps === undefined ? [] : idle.selectedApps;
    if (!Array.isArray(selectedApps) || selectedApps.length > MAX_SELECTED_APPS ||
        selectedApps.some((id) => !Number.isInteger(id) || id <= 0)) {
        fail('"idle.selectedApps" must be a list of positive app IDs (at most ' + MAX_SELECTED_APPS + ').');
    }
    if (mode === 'selected' && selectedApps.length === 0) {
        fail('"idle.mode" is "selected" but "idle.selectedApps" is empty. Choose at least one game, or use "all".');
    }

    const batchSize = idle.batchSize === undefined ? DEFAULTS.idle.batchSize : idle.batchSize;
    // Steam allows at most 32 games "played" at once.
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 32) {
        fail('"idle.batchSize" must be a whole number from 1 to 32.');
    }

    const rotateHours = idle.rotateHours === undefined ? DEFAULTS.idle.rotateHours : idle.rotateHours;
    if (typeof rotateHours !== 'number' || !Number.isFinite(rotateHours) || rotateHours < 0.5 || rotateHours > 168) {
        fail('"idle.rotateHours" must be a number from 0.5 to 168.');
    }

    const activeHours = idle.activeHours === undefined || idle.activeHours === null ? null : validateActiveHours(idle.activeHours, '"idle.activeHours"');
    const excludeApps = idle.excludeApps === undefined ? [] : idle.excludeApps;
    if (!Array.isArray(excludeApps) || excludeApps.some((id) => !Number.isInteger(id) || id <= 0)) {
        fail('"idle.excludeApps" must be a list of positive app IDs.');
    }

    const farm = raw.farm === undefined ? {} : raw.farm;
    if (farm === null || typeof farm !== 'object' || Array.isArray(farm)) {
        fail('"farm" must be an object.');
    }

    const farmEnabled = farm.enabled === undefined ? DEFAULTS.farm.enabled : farm.enabled;
    if (typeof farmEnabled !== 'boolean') {
        fail('"farm.enabled" must be true or false.');
    }

    const simultaneous = farm.simultaneous === undefined ? DEFAULTS.farm.simultaneous : farm.simultaneous;
    if (!Number.isInteger(simultaneous) || simultaneous < 1 || simultaneous > 32) {
        fail('"farm.simultaneous" must be a whole number from 1 to 32.');
    }

    const recheckMinutes = farm.recheckMinutes === undefined ? DEFAULTS.farm.recheckMinutes : farm.recheckMinutes;
    if (typeof recheckMinutes !== 'number' || !Number.isFinite(recheckMinutes) || recheckMinutes < 5 || recheckMinutes > 360) {
        fail('"farm.recheckMinutes" must be a number from 5 to 360.');
    }

    const web = raw.web === undefined ? {} : raw.web;
    if (web === null || typeof web !== 'object' || Array.isArray(web)) {
        fail('"web" must be an object.');
    }

    const webEnabled = web.enabled === undefined ? DEFAULTS.web.enabled : web.enabled;
    if (typeof webEnabled !== 'boolean') {
        fail('"web.enabled" must be true or false.');
    }

    const webHost = web.host === undefined ? DEFAULTS.web.host : web.host;
    if (typeof webHost !== 'string' || !webHost.trim() || /[\s/]/.test(webHost)) {
        fail('"web.host" must be an address such as "127.0.0.1".');
    }

    const webPort = web.port === undefined ? DEFAULTS.web.port : web.port;
    if (!Number.isInteger(webPort) || webPort < 1024 || webPort > 65535) {
        fail('"web.port" must be a whole number from 1024 to 65535.');
    }

    const allowedHosts = web.allowedHosts === undefined ? [] : web.allowedHosts;
    if (!Array.isArray(allowedHosts) || allowedHosts.some((h) => typeof h !== 'string' || !h.trim() || /[\s/:]/.test(h))) {
        fail('"web.allowedHosts" must be a list of host names (no port, no path).');
    }

    const artwork = web.artwork === undefined ? DEFAULTS.web.artwork : web.artwork;
    if (typeof artwork !== 'boolean') {
        fail('"web.artwork" must be true or false.');
    }

    const secureCookie = web.secureCookie === undefined ? DEFAULTS.web.secureCookie : web.secureCookie;
    if (typeof secureCookie !== 'boolean') {
        fail('"web.secureCookie" must be true or false.');
    }

    const modules = raw.modules === undefined ? [] : raw.modules;
    if (!Array.isArray(modules) || modules.length > 8 || modules.some((m) => m === null || typeof m !== 'object' || Array.isArray(m) || typeof m.path !== 'string' || !m.path.trim())) {
        fail('"modules" must be a list (at most 8) of objects like { "path": "/absolute/folder" }.');
    }

    const ui = raw.ui === undefined ? {} : raw.ui;
    if (ui === null || typeof ui !== 'object' || Array.isArray(ui)) fail('"ui" must be an object.');
    const language = ui.language === undefined ? DEFAULTS.ui.language : ui.language;
    if (!LANGUAGES.includes(language)) fail('"ui.language" must be one of ' + LANGUAGES.join(', ') + '.');
    const timeZone = ui.timeZone === undefined ? null : ui.timeZone;
    if (timeZone !== null && !validTimeZone(timeZone)) fail('"ui.timeZone" must be a time zone name such as "Europe/Warsaw", or null.');

    const accountSettings = validateAccountSettings(raw.accountSettings === undefined ? {} : raw.accountSettings);

    const rotateToken = web.rotateToken === undefined ? DEFAULTS.web.rotateToken : web.rotateToken;
    if (typeof rotateToken !== 'boolean') {
        fail('"web.rotateToken" must be true or false.');
    }

    const notify = validateNotify(raw.notify);
    const backupSettings = validateBackup(raw.backup);
    if (notify.telegram.sendBackup && !backupSettings.password) {
        fail('"notify.telegram.sendBackup" is true but "backup.password" is empty. The backup file is encrypted with that password.');
    }

    return {
        persona,
        accounts,
        idle: { mode, selectedApps: [...new Set(selectedApps)], batchSize, rotateHours, excludeApps: [...new Set(excludeApps)], activeHours },
        farm: { enabled: farmEnabled, simultaneous, recheckMinutes },
        ui: { language, timeZone },
        accountSettings,
        notify,
        backup: backupSettings,
        freeGames: validateFreeGames(raw.freeGames),
        modules: modules.map((m) => ({ path: m.path.trim(), options: m.options === undefined ? {} : m.options })),
        web: { enabled: webEnabled, host: webHost.trim(), port: webPort, allowedHosts: allowedHosts.map((h) => h.trim().toLowerCase()), artwork, secureCookie, rotateToken }
    };
}

// Settings that a container needs to change without editing config.json:
//   VSA_IDLE_WEB=1          turns the web panel on
//   VSA_IDLE_WEB_HOST=addr  the address the panel listens on (inside a container it must be 0.0.0.0;
//                           the container's published port decides who can reach it)
// Returns a new config object; the input is not changed.
function applyEnv(config, env = process.env) {
    const web = Object.assign({}, config.web);
    if (env.VSA_IDLE_WEB === '1') web.enabled = true;
    if (env.VSA_IDLE_WEB_HOST !== undefined && env.VSA_IDLE_WEB_HOST !== '') {
        const host = env.VSA_IDLE_WEB_HOST.trim();
        if (!host || /[\s/]/.test(host)) fail('VSA_IDLE_WEB_HOST must be an address such as "0.0.0.0".');
        web.host = host;
    }
    return Object.assign({}, config, { web });
}

// A missing file is fine: defaults apply. A broken file is an error.
function loadConfig(file) {
    let text;

    try {
        text = fs.readFileSync(file, 'utf8');
    } catch (err) {
        if (err.code === 'ENOENT') return validate({});
        throw err;
    }

    let raw;
    try {
        raw = JSON.parse(text);
    } catch (err) {
        fail('not valid JSON (' + err.message + ').');
    }

    return validate(raw);
}

module.exports = { validateActiveHours, loadConfig, applyEnv, validate, validTimeZone, validateAccountOverride, DEFAULTS, PERSONAS, IDLE_MODES, LANGUAGES, ACCOUNT_KEYS };
