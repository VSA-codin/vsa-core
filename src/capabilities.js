/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// What the main process offers to panel modules (see src/module-host.js). Each capability answers one kind of question and keeps the
// secret on this side: a module gets "the current Guard code", never the Guard secret, and never a cookie.
// Which module may use which one is the owner's grant (config.json, modules[].grant).

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_ACCOUNTS = 64;
const MAX_GAMES = 400;
const SALT_FILE = 'module-id.salt';
// The only capabilities a module from outside can ever hold (read-only views).
// Event types a module may publish, and those it may read (public ones only).
const MODULE_EVENTS = Object.freeze(['steam.game.metadata.updated', 'steam.news.item.detected', 'market.price.threshold.crossed']);
const MODULE_READ_TYPES = MODULE_EVENTS;
const MODULE_EVENTS_PER_MINUTE = 30;
const COMMUNITY_CAPABILITIES = Object.freeze(['farmRead', 'statsRead', 'accountStatusRead']);

const num = (v) => (Number.isFinite(v) ? v : null);
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

// The secret that turns a login into an opaque account id. It is kept next to the other data files (mode 600), where a sandboxed module
// cannot read it, so a module cannot work backwards from an id to a login. When it cannot be saved the ids only last until the next start.
function loadSalt(dir, env = {}) {
    if (env.salt) return env.salt;
    if (dir) {
        const file = path.join(dir, SALT_FILE);
        try {
            const text = fs.readFileSync(file, 'utf8').trim();
            if (/^[0-9a-f]{64}$/.test(text)) return text;
        } catch (err) { /* first use */ }
        const fresh = crypto.randomBytes(32).toString('hex');
        try {
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
            fs.writeFileSync(file, fresh + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
            return fresh;
        } catch (err) {
            if (err && err.code === 'EEXIST') {
                try { const again = fs.readFileSync(file, 'utf8').trim(); if (/^[0-9a-f]{64}$/.test(again)) return again; } catch (e) { /* fall through */ }
            }
            return fresh;
        }
    }
    return crypto.randomBytes(32).toString('hex');
}

// login -> opaque account id (per module for a module id; the old shared id when none). Also used by "forget account" to find the
// ids that modules saved their history under (src/forget.js).
function accountIdFactory(dir, salt = null) {
    let key = null;
    return (login, moduleId = null) => {
        if (!key) key = loadSalt(dir, { salt });
        const k = moduleId ? crypto.createHmac('sha256', key).update('vsa-module-key\n' + moduleId).digest() : key;
        return crypto.createHmac('sha256', k).update('vsa-module-account\n' + String(login)).digest('hex').slice(0, 16);
    };
}

// idlers: the running Idler objects. store: the data store (login tokens). stats: the local counters (src/stats.js) or null.
// the Shared Intelligence view is given as an object or as a function (the program builds it after the capabilities); a bad argument is a 400, not a crash
function metaCallFactory(intelligence) {
    const metaOf = () => { const i = typeof intelligence === 'function' ? intelligence() : intelligence; if (!i) throw Object.assign(new Error('The shared metadata is not available.'), { status: 503 }); return i; };
    const metaCall = (fn) => { try { return fn(); } catch (err) { if (err && err.status) throw err; throw Object.assign(new Error(String(err && err.message || 'bad request').slice(0, 200)), { status: err instanceof RangeError ? 400 : 500 }); } };
    return { metaOf, metaCall };
}

function buildCapabilities({ idlers: allIdlers, store, stats = null, env = process.env, now = Date.now, salt = null, broker = null, ops = null, log = null, fileBroker = null, events = null, sender = null, intelligence = null }) {
    // An account in quarantine (src/quarantine.js) is invisible to every module: no status, no farm data, no counters, no session, no 2FA.
    const resources = require('./resource-broker').createResourceBroker({ dir: store && store.dir ? store.dir : null });
    const { metaOf, metaCall } = metaCallFactory(intelligence);
    const visible = () => allIdlers.filter((idler) => !idler.quarantined);
    const hiddenLabels = () => new Set(allIdlers.filter((idler) => idler.quarantined).map((idler) => idler.label));
    const infos = () => visible().map((idler) => idler.webSessionInfo());
    let twofa = null;
    // one service for the whole program: its busy flag and its rate limits are shared by every caller
    const twofaApi = () => {
        if (!twofa) {
            twofa = require('./twofa-service').createTwofaService({
                log, dataDir: store && store.dir, now,
                ops,
                isBlocked: (login) => allIdlers.some((idler) => idler.account === login && idler.quarantined),
                profileNames: async () => new Map(visible().filter((idler) => idler.personaName).map((idler) => [idler.account, idler.personaName])),
                tokens: store
            }).api;
        }
        return twofa;
    };
    // Opaque and stable: the same login gives the same id on this machine, and nobody without the salt file can compute it.
    // Modules that ship with this program keep the one id they always had (their saved history is keyed by it). A module from outside
    // gets its own id per module, derived from the same secret with the module's id, so two such modules cannot match their data.
    const accountId = accountIdFactory(store && store.dir, salt);
    const scope = store && store.dir ? require('./account-scope').createScope({ dir: store.dir }) : null;
    // The public Steam profile name, or a neutral name. Never the login, not even masked.
    // A profile name can identify a person: it is shared only when asked for (bundled modules: yes, as before; a module from outside:
    // only with "sharePersonaNames": true in its config.json entry, which is the owner's explicit consent).
    const labelOf = (idler, id, share = true) => (share && typeof idler.personaName === 'string' && idler.personaName.trim() ? idler.personaName.trim().slice(0, 64) : 'Account ' + id.slice(0, 4));

    // id / community: who is asking. A module from outside (community) gets ONLY the three read-only views, with its own account ids and
    // neutral labels: no login, no SteamID, no token, no cookie, no Guard, no way to renew a session. The other capabilities do not exist for it.
    return function capabilitiesFor({ options = {}, id: moduleId = null, community = false, sharePersonaNames = null, endpoints = [] } = {}) {
        let eventMinute = [];
        const idOf = (login) => accountId(login, community ? moduleId || 'unknown' : null);
        // Only the accounts this module may see (src/account-scope.js). The id used for the check is the module's own opaque id, so the list holds no login.
        const scopeId = (login) => accountId(login, moduleId || 'unknown');
        const mayUse = (idler) => !scope || !moduleId || scope.allows(moduleId, scopeId(idler.account), { community });
        const visible = () => allIdlers.filter((idler) => !idler.quarantined && mayUse(idler));
        const infos = () => visible().map((idler) => idler.webSessionInfo());
        const scoped = Boolean(scope && moduleId && scope.restricted(moduleId, { community }));
        const allowedLabels = () => new Set(visible().map((idler) => idler.label));
        const share = community ? sharePersonaNames === true : sharePersonaNames !== false;
        const all = {
            // login -> public Steam profile name, as pairs (a Map does not travel between processes)
            profileNames: () => visible().filter((idler) => idler.personaName).map((idler) => [idler.account, idler.personaName]),

            sessions: {
                list: () => infos().filter((info) => info.steamId).map((info) => ({ steamId: info.steamId, name: info.name })),
                renew: (steamId) => { const idler = visible().find((i) => i.webSessionInfo().steamId === steamId); return idler ? idler.renewWebSession() : false; }
            },

            // Read-only views for modules that watch (Farm Insights, Stats Studio, Account Diary). Plain data only: no login, no token, no
            // cookie, no client object, and no method that changes a setting or an account.
            farmRead: {
                list: () => visible().slice(0, MAX_ACCOUNTS).map((idler) => {
                    const snap = idler.snapshot();
                    const id = idOf(idler.account);
                    return {
                        accountId: id,
                        label: labelOf(idler, id, share),
                        enabled: Boolean(snap.farm && snap.farm.enabled),
                        mode: typeof snap.mode === 'string' ? snap.mode : null,
                        checkedAt: num(snap.farm && snap.farm.checkedAt),
                        error: snap.farm && typeof snap.farm.error === 'string' ? snap.farm.error.slice(0, 200) : null,
                        dropsLeft: count(snap.dropsLeft),
                        // how far to trust the numbers (src/data-confidence.js, src/farm-history.js): plain, small, no text from Steam
                        confidence: snap.farm && snap.farm.confidence ? { status: String(snap.farm.confidence.status).slice(0, 12), validation: String(snap.farm.confidence.validation).slice(0, 12), parserVersion: count(snap.farm.confidence.parserVersion), ageSeconds: count(snap.farm.confidence.ageSeconds) } : null,
                        readings: snap.farm && snap.farm.readings && snap.farm.readings.known ? { lastGoodAt: num(snap.farm.readings.lastGoodAt), consecutiveFailures: count(snap.farm.readings.consecutiveFailures), successRate: count(snap.farm.readings.successRate), structureChangeSuspected: snap.farm.readings.structureChangeSuspected === true } : null,
                        games: ((snap.farm && snap.farm.games) || []).slice(0, MAX_GAMES)
                            .filter((g) => g && Number.isInteger(g.appid) && g.appid > 0)
                            .map((g) => ({ appid: g.appid, dropsRemaining: count(g.dropsRemaining), hours: num(g.hours), playing: Boolean(g.playing) }))
                    };
                })
            },

            statsRead: {
                // days: 1 to 90. The labels are the masked ones the Stats page shows; "measured" is false for a day with no counters at all.
                summary: ({ days = 14 } = {}) => {
                    const n = Number(days);
                    if (!Number.isInteger(n) || n < 1 || n > 90) throw Object.assign(new Error('"days" must be a whole number from 1 to 90.'), { status: 400 });
                    const out = stats ? stats.summary(n) : { days: [], accounts: [] };
                    if (scoped) out.accounts = out.accounts.filter((a) => allowedLabels().has(String(a.account)));
                    return {
                        days: out.days.map((d) => ({ day: d.day, onlineMinutes: d.onlineMinutes, gameMinutes: d.gameMinutes, measured: d.measured !== false })),
                        accounts: out.accounts.filter((a) => !hiddenLabels().has(String(a.account))).slice(0, MAX_ACCOUNTS).map((a, i) => ({ account: community ? 'Account ' + (i + 1) : String(a.account), onlineMinutes: a.onlineMinutes, gameMinutes: a.gameMinutes }))
                    };
                }
            },

            accountStatusRead: {
                list: () => visible().slice(0, MAX_ACCOUNTS).map((idler) => {
                    const id = idOf(idler.account);
                    return { accountId: id, label: labelOf(idler, id, share), status: String(idler.status || 'unknown').slice(0, 24), observedAt: new Date(now()).toISOString() };
                })
            },

            // Host and program figures (src/resource-broker.js): numbers only, no path, process list or environment. Not for a module from outside.
            resourceRead: {
                profile: () => resources.profile(),
                snapshot: () => resources.snapshot()
            },

            // Shared Intelligence (spec 24.2, src/shared-intelligence.js): public game names and a count of how many accounts own an app. Read only.
            // No account is named, no login, library size or private data. Not available to a module from outside.
            gameMetadata: {
                get: (appId) => metaCall(() => metaOf().games.getByAppId(appId)),
                search: (query, limit) => metaCall(() => metaOf().games.search(query, { limit })),
                status: (appId) => metaCall(() => metaOf().games.getMetadataStatus(appId))
            },

            // File Access Broker (spec 24.4, src/file-broker.js): read-only, only the folders the OWNER chose (vsa-idle file-root add), by root name and
            // a relative path. A piece of a file comes back as base64 (at most 256 KB a call). No write, no rename, no delete, no other folder.
            // Not available to a module from outside.
            fileRead: {
                roots: () => { const b = fileBroker && fileBroker(); return b ? b.roots() : []; },
                list: (root, rel = '') => { const b = fileBroker && fileBroker(); if (!b) throw Object.assign(new Error('No folder was chosen (vsa-idle file-root add NAME FOLDER).'), { status: 503 }); return b.list(String(root), String(rel)); },
                read: (root, rel, offset = 0, length = 262144) => { const b = fileBroker && fileBroker(); if (!b) throw Object.assign(new Error('No folder was chosen (vsa-idle file-root add NAME FOLDER).'), { status: 503 }); const r = b.readRange(String(root), String(rel), Number(offset), Number(length)); return { size: r.size, offset: r.offset, length: r.data.length, base64: r.data.toString('base64') }; }
            },

            // Event Bus (spec 24.1/24.2, src/event-bus.js). A module may PUBLISH only the three public, global event types below (never a local one, never
            // free text: the bus keeps the declared fields only) under its own id as the source, at most 30 a minute, and READ only recent public events.
            // It cannot subscribe (nothing is pushed into a module). Not available to a module from outside.
            events: {
                publish: (type, data) => {
                    if (!events) throw Object.assign(new Error('The event bus is not available.'), { status: 503 });
                    if (!MODULE_EVENTS.includes(type)) throw Object.assign(new Error('A module may publish only: ' + MODULE_EVENTS.join(', ') + '.'), { status: 403 });
                    const sid = String(moduleId || '');
                    if (!/^[a-z][a-z0-9-]{1,31}$/.test(sid)) throw Object.assign(new Error('This module id cannot be used as an event source.'), { status: 403 });
                    const t = now(); eventMinute = eventMinute.filter((x) => t - x < 60000);
                    if (eventMinute.length >= MODULE_EVENTS_PER_MINUTE) throw Object.assign(new Error('Too many events from this module (at most ' + MODULE_EVENTS_PER_MINUTE + ' a minute).'), { status: 429 });
                    eventMinute.push(t);
                    const e = events.publish(type, { source: sid, data: data && typeof data === 'object' ? data : {} });
                    return e ? { eventId: e.eventId } : { eventId: null };
                },
                recent: ({ type = null, limit = 20 } = {}) => {
                    if (!events) throw Object.assign(new Error('The event bus is not available.'), { status: 503 });
                    if (type !== null && !MODULE_READ_TYPES.includes(type)) throw Object.assign(new Error('Only public event types can be read.'), { status: 403 });
                    const n = Number.isInteger(limit) && limit >= 1 && limit <= 50 ? limit : 20;
                    return events.recent({ type, limit: 200 }).filter((e) => e.privacy === 'public').slice(-n).map((e) => ({ eventId: e.eventId, type: e.type, occurredAt: e.occurredAt, source: e.source, data: e.data }));
                }
            },

            // The Destination Broker (src/destination-broker.js): a module names a destination the OWNER added (vsa-idle destination add) and hands over a
            // message it built and signed. It gets back the HTTP status only. Not available to a module from outside.
            deliver: {
                list: () => (sender ? sender.names() : []),
                send: (name, envelope) => {
                    if (!sender) return Promise.reject(Object.assign(new Error('The destination broker is not available.'), { status: 503 }));
                    return sender.send({ moduleId: moduleId || 'unknown', name, envelope }).catch((err) => { throw Object.assign(new Error(String(err && err.message ? err.message : 'send failed').slice(0, 300)), { status: Number.isInteger(err && err.status) ? err.status : 502 }); });
                }
            },

            // The Network Broker (src/network-broker.js): a module names an endpoint from the catalog that its manifest declares and gets the
            // text of the answer. It never gives an address, a header or a port. Not available to a module from outside (network: deny).
            network: {
                request: (endpoint, params) => {
                    if (!broker) return Promise.reject(Object.assign(new Error('The network broker is not available.'), { status: 503 }));
                    return broker.request({ moduleId: moduleId || 'unknown', endpoint, params, allowed: endpoints });
                },
                blockedUntil: (endpoint) => (broker ? broker.blockedUntil(moduleId || 'unknown', endpoint) : 0)
            },

            // 2FA (spec 4.5): the sign-in tokens and the Guard secrets stay in the program (src/twofa-service.js). The 2FA page may ask for the
            // list of accounts, the state of a set-up, ONE code for one account when its Copy button is pressed, and to begin, finish or cancel a
            // set-up. It never receives a token or a secret. A module from outside cannot have this capability.
            twofa: twofaApi()
        };
        if (!community) return all;
        const only = Object.create(null);
        for (const name of COMMUNITY_CAPABILITIES) only[name] = all[name];
        return Object.freeze(only);
    };
}

module.exports = { buildCapabilities, accountIdFactory, loadSalt, COMMUNITY_CAPABILITIES };
