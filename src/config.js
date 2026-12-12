/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const path = require('path');

const fs = require('fs');

const PERSONAS = ['online', 'away', 'invisible', 'offline'];
const IDLE_MODES = ['all', 'selected'];
const MAX_SELECTED_APPS = 5000;

// Languages of the web panel (the texts live in src/web/public/i18n.js). English is the main language.
const LANGUAGES = Object.freeze(['en', 'pl', 'de', 'ru', 'es', 'fr']);

// Per-account overrides: only these keys, each one optional (missing = use the global value).
const ACCOUNT_KEYS = Object.freeze(['farmExclude', 'farmPriority', 'persona', 'farmEnabled', 'rotateHours', 'batchSize', 'mode', 'selectedApps', 'goals', 'activeHours', 'stopAfterHours', 'note', 'group']);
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
        recheckMinutes: 15,
        mode: 'balanced', // 'balanced' or 'lowResource' (src/farm-scheduler.js)
        priority: Object.freeze([]) // app IDs played first, in this order
    }),
    // Panel language and time zone. The time zone has no default on purpose: the panel asks for it once.
    ui: Object.freeze({ language: 'en', timeZone: null }),
    // Overrides per login name, see ACCOUNT_KEYS.
    accountSettings: Object.freeze({}),
    // Account groups (spec 13.8): named sets of the same overrides an account can have; an account's own settings win over its group's.
    groups: Object.freeze({}),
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
            backupWithPassphrase: true // no longer used (0.40.0): the password is never sent; the key is still accepted so old files load
        })
    }),
    // Encrypted backup file written to this machine by itself. Off by default: it needs a password in this file.
    backup: Object.freeze({ auto: false, password: '', everyDays: 1, keepDays: 7, keep: null, dir: null }),
    // Free-to-keep offers from the public Steam store page. Off by default: it is one more internet address (store.steampowered.com).
    freeGames: Object.freeze({ enabled: false, country: 'us' }),
    // Panel add-ons (folders you list yourself, loaded from disk, never downloaded). See docs in the README.
    twofa: Object.freeze({ enabled: true }),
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
        // TLS for the panel itself: { cert: "/path/fullchain.pem", key: "/path/privkey.pem" } (absolute paths, read at start).
        // Needed (or behindTlsProxy) as soon as "host" is not a loopback address.
        tls: null,
        // The panel sits behind a TLS proxy on this computer that sets X-Forwarded-Proto: https.
        behindTlsProxy: false,
        // Explicit consent to plain HTTP on a reachable address (a container whose published port is limited to localhost, for example).
        insecureHttp: false,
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
    for (const key of ['farmExclude', 'farmPriority']) {
        if (value[key] === undefined) continue;
        const list = value[key];
        if (!Array.isArray(list) || list.length > 200 || list.some((id) => !Number.isInteger(id) || id <= 0)) fail(label + ' "' + key + '" must be a list of positive app IDs (at most 200).');
        out[key] = [...new Set(list)];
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

// "groups": { "<name>": { "kind": "main|farming|test|secondary|custom", "settings": { ...a subset of the account overrides } } }
const GROUP_KINDS = Object.freeze(['main', 'farming', 'test', 'secondary', 'custom']);
const GROUP_SETTING_KEYS = Object.freeze(['persona', 'farmEnabled', 'rotateHours', 'batchSize', 'mode', 'selectedApps', 'activeHours']);
function validateGroups(raw) {
    if (raw === undefined) return {};
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('"groups" must be an object.');
    const names = Object.keys(raw);
    if (names.length > 16) fail('"groups" has too many groups (at most 16).');
    const out = {};
    for (const name of names) {
        if (!name.trim() || name.length > 24 || /[\u0000-\u001f]/.test(name) || name.trim() in Object.prototype) fail('"groups" has an invalid group name (1 to 24 characters, not a reserved word like constructor).');
        const g = raw[name];
        const label = '"groups.' + name.slice(0, 24) + '"';
        if (g === null || typeof g !== 'object' || Array.isArray(g)) fail(label + ' must be an object.');
        const unknown = Object.keys(g).filter((k) => k !== 'kind' && k !== 'settings');
        if (unknown.length) fail(label + ' has unknown settings: ' + unknown.join(', ') + '.');
        if (!GROUP_KINDS.includes(g.kind)) fail(label + ' "kind" must be one of ' + GROUP_KINDS.join(', ') + '.');
        const settings = g.settings === undefined ? {} : g.settings;
        if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) fail(label + ' "settings" must be an object.');
        const extra = Object.keys(settings).filter((k) => !GROUP_SETTING_KEYS.includes(k));
        if (extra.length) fail(label + ' "settings" cannot hold: ' + extra.join(', ') + '. A group can set ' + GROUP_SETTING_KEYS.join(', ') + '.');
        out[name.trim()] = { kind: g.kind, settings: validateAccountOverride(settings, label + ' "settings"') };
    }
    return out;
}

// "notify.telegram": the bot token comes from BotFather, the chat ID from your own conversation with the bot.
function validateNotify(raw) {
    const d = DEFAULTS.notify.telegram;
    if (raw === undefined) return { telegram: Object.assign({}, d) };
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('"notify" must be an object.');
    const unknownGroup = Object.keys(raw).filter((k) => k !== 'telegram' && k !== 'channels');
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
    // a sealed token (src/config-secrets.js) is opened when the file is loaded; here, in a validation of the raw file, it only has to look sealed
    const sealedText = (v) => typeof v === 'string' && v.startsWith('vsa-enc1.') && v.length < 800;
    if (typeof botToken !== 'string' || (botToken !== '' && !sealedText(botToken) && !/^\d{5,15}:[A-Za-z0-9_-]{20,64}$/.test(botToken))) {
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

    const channels = require('./notify-channels').validateChannels(raw.channels, fail);
    const extra = raw.channels === undefined ? {} : { channels };
    return Object.assign({ telegram: { enabled, botToken, chatId, problems, startup, farmDone, rep4rep, profileNames, panelUrl, dailySummary, offlineMinutes, tokenExpiry, goals, system, freeGames, rep4repStaleHours, sendBackup, backupAt, backupWithPassphrase } }, extra);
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
    if (typeof password !== 'string' || (password.length > 200 && !(password.startsWith('vsa-enc1.') && password.length < 800))) fail('"backup.password" must be text.');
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

    const farmMode = farm.mode === undefined ? DEFAULTS.farm.mode : farm.mode;
    if (farmMode !== 'balanced' && farmMode !== 'lowResource') fail('"farm.mode" must be "balanced" or "lowResource".');
    const farmPriority = farm.priority === undefined ? [] : farm.priority;
    if (!Array.isArray(farmPriority) || farmPriority.length > 200 || farmPriority.some((id) => !Number.isInteger(id) || id <= 0)) fail('"farm.priority" must be a list of positive app IDs (at most 200).');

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

    let tls = web.tls === undefined ? null : web.tls;
    if (tls !== null) {
        if (typeof tls !== 'object' || Array.isArray(tls) || typeof tls.cert !== 'string' || typeof tls.key !== 'string' || !path.isAbsolute(tls.cert) || !path.isAbsolute(tls.key)) {
            fail('"web.tls" must be null or { "cert": "/absolute/path/fullchain.pem", "key": "/absolute/path/privkey.pem" }.');
        }
        tls = { cert: tls.cert, key: tls.key };
    }
    const behindTlsProxy = web.behindTlsProxy === undefined ? false : web.behindTlsProxy;
    const insecureHttp = web.insecureHttp === undefined ? false : web.insecureHttp;
    if (typeof behindTlsProxy !== 'boolean' || typeof insecureHttp !== 'boolean') fail('"web.behindTlsProxy" and "web.insecureHttp" must be true or false.');
    if (tls && behindTlsProxy) fail('Use either "web.tls" or "web.behindTlsProxy", not both.');
    if (webEnabled) {
        try { require('./web/server').checkExposure({ host: webHost.trim(), tls, behindTlsProxy, insecureHttp }); } catch (err) { fail(err.message); }
    }

    const modules = raw.modules === undefined ? [] : raw.modules;
    if (!Array.isArray(modules) || modules.length > require('./module-limits').MAX_MODULES || modules.some((m) => m === null || typeof m !== 'object' || Array.isArray(m) || typeof m.path !== 'string' || !m.path.trim())) {
        fail('"modules" must be a list (at most ' + require('./module-limits').MAX_MODULES + ') of objects like { "path": "/absolute/folder" }.');
    }

    // What a module may ask the main process for. Without "grant" the modules that ship with this program get what they ask for
    // (their module.json "needs"), any other module gets nothing.
    // 'tokens' and 'guard' no longer exist (0.46.0, the 2FA service lives in the program); an old config that lists them still loads, they grant nothing.
    // 'network' is the Network Broker (src/network-broker.js): the bundled modules that ship with a catalog of public endpoints ask for it, and a module from outside can never have it (COMMUNITY_CAPABILITIES).
    const CAPABILITIES = ['profileNames', 'sessions', 'twofa', 'tokens', 'guard', 'farmRead', 'statsRead', 'accountStatusRead', 'resourceRead', 'fileRead', 'gameMetadata', 'events', 'network', 'deliver'];
    modules.forEach((m) => {
        if (m.sharePersonaNames !== undefined && typeof m.sharePersonaNames !== 'boolean') fail('"modules[].sharePersonaNames" must be true or false.');
        if (m.grant !== undefined && (!Array.isArray(m.grant) || m.grant.some((g) => !CAPABILITIES.includes(g)))) {
            fail('"modules[].grant" must be a list of: ' + CAPABILITIES.join(', ') + '.');
        }
    });
    // The 2FA page is part of the program (on by default); "twofa": { "enabled": false } removes it from the panel.
    const twofaRaw = raw.twofa === undefined ? {} : raw.twofa;
    if (twofaRaw === null || typeof twofaRaw !== 'object' || Array.isArray(twofaRaw) || Object.keys(twofaRaw).some((k) => k !== 'enabled') ||
        (twofaRaw.enabled !== undefined && typeof twofaRaw.enabled !== 'boolean')) {
        fail('"twofa" must look like { "enabled": true }.');
    }
    const twofa = { enabled: twofaRaw.enabled === undefined ? true : twofaRaw.enabled };
    const lazyModules = raw.lazyModules === undefined ? false : raw.lazyModules;
    if (typeof lazyModules !== 'boolean') fail('"lazyModules" must be true or false.');
    const isolateModules = raw.isolateModules === undefined ? true : raw.isolateModules;
    if (typeof isolateModules !== 'boolean') fail('"isolateModules" must be true or false.');
    // Since 0.37.0 modules always run isolated. An old "isolateModules": false is still read (so the file loads), but it switches the
    // modules OFF (see bin/vsa-idle.js) instead of running them without isolation.

    // Strict Offline (src/offline.js): no connection to anything outside this machine; nothing that needs Steam or Telegram runs.
    const strictOffline = raw.strictOffline === undefined ? false : raw.strictOffline;
    if (typeof strictOffline !== 'boolean') fail('"strictOffline" must be true or false.');

    const ui = raw.ui === undefined ? {} : raw.ui;
    if (ui === null || typeof ui !== 'object' || Array.isArray(ui)) fail('"ui" must be an object.');
    const language = ui.language === undefined ? DEFAULTS.ui.language : ui.language;
    if (!LANGUAGES.includes(language)) fail('"ui.language" must be one of ' + LANGUAGES.join(', ') + '.');
    const timeZone = ui.timeZone === undefined ? null : ui.timeZone;
    if (timeZone !== null && !validTimeZone(timeZone)) fail('"ui.timeZone" must be a time zone name such as "Europe/Warsaw", or null.');

    const accountSettings = validateAccountSettings(raw.accountSettings === undefined ? {} : raw.accountSettings);
    const groups = validateGroups(raw.groups);

    const rotateToken = web.rotateToken === undefined ? DEFAULTS.web.rotateToken : web.rotateToken;
    if (typeof rotateToken !== 'boolean') {
        fail('"web.rotateToken" must be true or false.');
    }

    const notify = validateNotify(raw.notify);
    const backupSettings = validateBackup(raw.backup);

    return {
        persona,
        accounts,
        idle: { mode, selectedApps: [...new Set(selectedApps)], batchSize, rotateHours, excludeApps: [...new Set(excludeApps)], activeHours },
        farm: { enabled: farmEnabled, simultaneous, recheckMinutes, mode: farmMode, priority: [...new Set(farmPriority)] },
        ui: { language, timeZone },
        accountSettings,
        groups,
        notify,
        backup: backupSettings,
        freeGames: validateFreeGames(raw.freeGames),
        isolateModules,
        lazyModules,
        strictOffline,
        twofa,
        modules: modules.map((m) => Object.assign({ path: m.path.trim(), options: m.options === undefined ? {} : m.options }, m.grant === undefined ? {} : { grant: [...new Set(m.grant)] }, m.sharePersonaNames === undefined ? {} : { sharePersonaNames: m.sharePersonaNames })),
        web: { enabled: webEnabled, host: webHost.trim(), port: webPort, allowedHosts: allowedHosts.map((h) => h.trim().toLowerCase()), artwork, secureCookie, tls, behindTlsProxy, insecureHttp, rotateToken }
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
    // A container's own network is not the outside: its published port decides who can reach the panel (see the Docker section).
    if (env.VSA_IDLE_WEB_INSECURE_HTTP === '1') web.insecureHttp = true;
    if (env.VSA_IDLE_WEB_HOST !== undefined && env.VSA_IDLE_WEB_HOST !== '') {
        const host = env.VSA_IDLE_WEB_HOST.trim();
        if (!host || /[\s/]/.test(host)) fail('VSA_IDLE_WEB_HOST must be an address such as "0.0.0.0".');
        web.host = host;
    }
    if (web.enabled) {
        try { require('./web/server').checkExposure(web); } catch (err) { fail(err.message); }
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

    // sealed secrets (the Telegram token, the backup password) are opened here, in memory; a missing key is an error, never a silent blank
    try {
        raw = require('./config-secrets').openSecrets(raw);
    } catch (err) {
        fail('a sealed secret in the file cannot be opened: ' + (err && err.message ? err.message : 'error'));
    }
    return validate(raw);
}

// True when the daily backup to the message bot is switched on (kept here so other files need not name the service).
function sendsBackupToChat(config) { return Boolean(config && config.notify && config.notify.telegram && config.notify.telegram.sendBackup); }

module.exports = { sendsBackupToChat, validateActiveHours, loadConfig, applyEnv, validate, validTimeZone, validateAccountOverride, DEFAULTS, PERSONAS, IDLE_MODES, LANGUAGES, ACCOUNT_KEYS, GROUP_KINDS, GROUP_SETTING_KEYS };
