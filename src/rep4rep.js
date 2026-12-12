/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Rep4Rep comment bot, built into VSA Core.
//
// There is one way to add an account: sign it in by QR (the same login that idles and farms). The owner then switches "Rep4Rep" on
// for that account. Nothing else is stored for it: no password, no cookie, no database. The web session is read from the running
// account (in memory) for each pass and is never written to disk.
//
// On disk (sealed with the "sessions" key, see src/vault.js):
//   rep4rep-key   the Rep4Rep API key (set only with "vsa-idle r4r key"; the panel never shows or accepts it)
//   rep4rep.json  { enabled, accounts: { STEAMID64: { enabled, lastComment } } }  (no logins, no names, no cookies)
//
// Privacy: the API key travels only in an Authorization header and is never logged; logins are masked in every line; comments are
// posted only from accounts the owner switched on.

const fs = require('fs');
const path = require('path');
const { getVault } = require('./vault');
const { createApiClient, apiMessage } = require('../r4r/lib/api');
const { createCommentFilter } = require('../r4r/lib/comment-filter');
const { maskLogin } = require('../r4r/lib/privacy');

const KEY_FILE = 'rep4rep-key';
const STATE_FILE = 'rep4rep.json';
const AAD_KEY = 'sessions|vsa/rep4rep-key';
const AAD_STATE = 'sessions|vsa/rep4rep.json';

const COMMENT_PAUSE_MS = 15000;
const MAX_ROUNDS = 4;
const MAX_FAILURES = 2;
const TASKS_PER_ROUND = 10;
const COOLDOWN_MS = 24 * 3600000;
const CHECK_EVERY_MS = 30 * 60000;
const FIRST_CHECK_MS = 3 * 60000;
const MAX_ACCOUNTS = 200;
const KEY_PATTERN = /^[\x21-\x7e]{8,200}$/; // printable ASCII, no spaces

const validSteamId = (value) => typeof value === 'string' && /^7656119\d{10}$/.test(value);

class RepError extends Error {}

function newEntry(label, name) {
    return {
        label, name: name || null, posted: 0, submitted: 0, refused: 0, failed: 0, skipped: [],
        sessionLost: false, tasksError: null, limitReached: false, limitToday: 0, limitDaily: null, registered: false
    };
}

function promisify(method, target, ...args) {
    return new Promise((resolve, reject) => {
        target[method](...args, (err, value) => (err ? reject(err) : resolve(value)));
    });
}

// idlers: the running Idler objects (webSessionInfo(), renewWebSession(), account, personaName).
// deps (tests): createCommunity, api, pause, now. onReport(report): the optional message about a pass.
function createRep4rep({ dir, idlers, config = {}, log = { info() {}, warn() {} }, onReport = null, deps = {}, vault = null, insights = null }) {
    const vlt = () => vault || getVault();
    const keyFile = path.join(dir, KEY_FILE);
    const stateFile = path.join(dir, STATE_FILE);
    const now = deps.now || Date.now;
    const pause = deps.pause || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const createCommunity = deps.createCommunity || (() => new (require('steamcommunity'))());

    let timer = null;
    let running = false;
    const lastRun = { at: null, error: null, posted: 0 };
    const say = (message) => log.info(String(message));

    // ---- state (sealed) ----
    function readState() {
        const fallback = { version: 1, enabled: false, accounts: {} };
        let data;
        try { data = vlt().readJsonFile(stateFile, 'sessions', AAD_STATE, fallback, { warn() {} }); } catch (err) {
            log.warn('Rep4Rep: the saved settings cannot be read (' + (err.code || 'error') + '); check "vsa-idle vault status".');
            return fallback;
        }
        const accounts = {};
        if (data && data.accounts && typeof data.accounts === 'object') {
            for (const [id, value] of Object.entries(data.accounts).slice(0, MAX_ACCOUNTS)) {
                if (!validSteamId(id) || !value || typeof value !== 'object') continue;
                accounts[id] = { enabled: value.enabled === true, lastComment: Number.isFinite(value.lastComment) ? value.lastComment : null };
            }
        }
        return { version: 1, enabled: !!(data && data.enabled === true), accounts };
    }

    function writeState(state) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        vlt().writeJsonFile(stateFile, 'sessions', AAD_STATE, state);
    }

    // "Forget account": the switch and last-comment time of one account (by Steam ID), and the safety copy that could still hold it.
    function hasAccount(id) { return Object.prototype.hasOwnProperty.call(readState().accounts, id); }
    function removeAccount(id) {
        const state = readState();
        if (!Object.prototype.hasOwnProperty.call(state.accounts, id)) return false;
        delete state.accounts[id];
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        vlt().writeJsonFile(stateFile, 'sessions', AAD_STATE, state, { keepPrevious: false });
        try { fs.unlinkSync(stateFile + '.prev'); } catch (err) { /* none */ }
        return true;
    }

    // ---- API key (sealed, CLI only) ----
    function readKey() {
        let text;
        try { text = vlt().readFileText(keyFile, 'sessions', AAD_KEY).text.trim(); } catch (err) {
            if (err.code === 'ENOENT') return null;
            throw err;
        }
        return text || null;
    }

    function setKey(key) {
        const value = String(key || '').trim();
        if (!KEY_PATTERN.test(value)) throw new RepError('The API key looks wrong (8 to 200 visible characters, no spaces).');
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        vlt().writeFileSealed(keyFile, 'sessions', AAD_KEY, value);
    }

    function clearKey() {
        try { fs.unlinkSync(keyFile); return true; } catch (err) { if (err.code === 'ENOENT') return false; throw err; }
    }

    // ---- accounts: only running (QR-signed) accounts exist for this feature ----
    const infoOf = (idler) => idler.webSessionInfo();
    const live = () => idlers.map((idler, id) => ({ idler, id, info: infoOf(idler) }));

    function setEnabled(value) {
        const state = readState();
        state.enabled = value === true;
        writeState(state);
        return state.enabled;
    }

    // id: index of the account in the panel. The account must be signed in (its SteamID is known only then).
    function setAccount(id, value) {
        const entry = live().find((a) => a.id === id);
        if (!entry) throw new RepError('Unknown account.');
        const steamId = entry.info.steamId;
        if (!steamId) throw new RepError('Sign the account in first (it has to be signed in once so its Steam ID is known).');
        const state = readState();
        if (value) {
            if (Object.keys(state.accounts).length >= MAX_ACCOUNTS && !state.accounts[steamId]) throw new RepError('Too many accounts.');
            state.accounts[steamId] = Object.assign({ lastComment: null }, state.accounts[steamId], { enabled: true });
        } else if (state.accounts[steamId]) {
            state.accounts[steamId].enabled = false;
        }
        writeState(state);
        return value === true;
    }

    // Switch on accounts by Steam ID without a running service (used once by "vsa-idle r4r import-old"). Returns how many were added.
    function importAccounts(steamIds) {
        const state = readState();
        let added = 0;
        for (const id of steamIds) {
            if (!validSteamId(id) || Object.keys(state.accounts).length >= MAX_ACCOUNTS) continue;
            if (!state.accounts[id]) { state.accounts[id] = { enabled: true, lastComment: null }; added++; }
        }
        if (added) writeState(state);
        return added;
    }

    // What the panel and "r4r status" show: no logins, no cookies, no key.
    function snapshot() {
        const state = readState();
        let hasKey = false;
        try { hasKey = !!readKey(); } catch (err) { hasKey = false; }
        return {
            enabled: state.enabled,
            hasKey,
            running,
            lastRunAt: lastRun.at,
            lastError: lastRun.error,
            lastPosted: lastRun.posted,
            accountsOn: Object.values(state.accounts).filter((a) => a.enabled).length,
            accounts: live().map(({ idler, id, info }) => {
                const own = info.steamId ? state.accounts[info.steamId] : null;
                return {
                    id,
                    name: idler.personaName || idler.label || ('#' + id),
                    signedIn: !!info.steamId,
                    enabled: !!(own && own.enabled),
                    lastComment: own ? own.lastComment : null,
                    sessionReady: !!(info.cookies && info.cookies.length)
                };
            })
        };
    }

    // ---- one pass ----
    async function processAccount(account, steamId, rep, ctx, entry, state) {
        const { api, accepts, dryRun } = ctx;
        const label = entry.label;
        const own = state.accounts[steamId];

        if (own.lastComment && now() - own.lastComment < COOLDOWN_MS) {
            say(label + ': not ready, next run possible in ' + Math.ceil((COOLDOWN_MS - (now() - own.lastComment)) / 3600000) + ' h.');
            return;
        }

        let remaining = (rep.dailyCommentLimit ?? 10) - (rep.commentsToday ?? 0);
        entry.limitToday = rep.commentsToday ?? 0;
        entry.limitDaily = rep.dailyCommentLimit ?? 10;
        if (remaining <= 0) {
            entry.limitReached = true;
            say(label + ': daily comment limit on Rep4Rep reached.');
            return;
        }

        let community = null;
        if (!dryRun) {
            const info = infoOf(account.idler);
            if (!info.cookies || !info.cookies.length) {
                account.idler.renewWebSession();
                entry.sessionLost = true;
                say('[R4R] ' + label + ': no web session right now (the account renews it); trying again next time.');
                return;
            }
            community = createCommunity();
            try {
                community.setCookies(info.cookies);
                if (!(await promisify('loggedIn', community))) throw new Error('Steam rejected the session');
            } catch (err) {
                account.idler.renewWebSession();
                entry.sessionLost = true;
                say('[R4R] ' + label + ': the web session is not accepted (' + err.message + '); the account renews it.');
                return;
            }
        }

        say('[R4R] ' + label + ': starting, up to ' + remaining + ' comment(s), ' + COMMENT_PAUSE_MS / 1000 + ' s pause between them.');

        let failures = 0;
        const seen = new Set();

        for (let round = 0; round < MAX_ROUNDS && remaining > 0 && failures < MAX_FAILURES; round++) {
            const batch = Math.min(remaining, TASKS_PER_ROUND);
            const reply = await api.request('GET', '/steam-profiles/' + steamId + '/tasks?limit=' + batch);

            if (reply.status === 401) throw new RepError('Rep4Rep rejected the API key (401).');
            if (!reply.ok) {
                entry.tasksError = String(apiMessage(reply)).slice(0, 120);
                say('[R4R] ' + label + ': could not fetch tasks (' + apiMessage(reply) + ').');
                break;
            }

            const fresh = ((reply.body && reply.body.data) || []).filter((task) => !seen.has(task.requestId));
            if (fresh.length === 0) { say('[R4R] ' + label + ': no new tasks right now.'); break; }
            fresh.forEach((task) => seen.add(task.requestId));

            for (const task of fresh) {
                if (failures >= MAX_FAILURES) { say('[R4R] ' + label + ': two failures in a row, skipping this account.'); break; }
                if (remaining <= 0) break;

                const refusal = accepts(task.comment && task.comment.text);
                if (refusal) { entry.skipped.push(refusal); say('[FILTER] Task ' + task.requestId + ' skipped: ' + refusal); continue; }

                if (dryRun) { say('[DRY RUN] ' + label + ': would comment on and submit task ' + task.requestId + '.'); continue; }

                try {
                    await promisify('postUserComment', community, task.target.steamId, task.comment.text);
                    remaining--;
                    entry.posted++;
                    own.lastComment = now();
                    writeState(state);

                    const sent = await api.request('POST', '/tasks', { steamId, requestId: task.requestId, commentId: task.comment.id, ticket: task.ticket });
                    if (sent.ok) { entry.submitted++; say('[R4R] ' + label + ': comment posted and submitted.'); } else {
                        entry.refused++;
                        say('[R4R] ' + label + ': submission refused (' + sent.status + '): ' + apiMessage(sent));
                        failures++;
                    }
                } catch (err) {
                    entry.failed++;
                    say('[R4R] ' + label + ': the comment or its submission failed: ' + String(err.message).slice(0, 120));
                    failures++;
                }
                await pause(COMMENT_PAUSE_MS);
            }
            if (dryRun) break;
        }
    }

    // One pass over the accounts the owner switched on. Throws RepError for what ends the pass (no key, key rejected).
    async function runPass({ dryRun = false } = {}) {
        if (running) throw new RepError('A pass is already running.');
        running = true;
        const startedAt = now();
        const report = { error: null, accounts: [] };
        try {
            let key;
            try { key = readKey(); } catch (err) { throw new RepError('The Rep4Rep key cannot be opened (' + (err.code || 'error') + '): check "vsa-idle vault status".'); }
            if (!key) throw new RepError('No Rep4Rep API key. Set it with: vsa-idle r4r key');

            const state = readState();
            const api = deps.api || createApiClient(key, pause);
            const accepts = createCommentFilter(config.rep4rep || {});

            const listing = await api.request('GET', '/steam-profiles');
            if (listing.status === 401) throw new RepError('Rep4Rep rejected the API key (401).');
            if (!listing.ok) throw new RepError('Rep4Rep /steam-profiles: ' + apiMessage(listing));
            const known = {};
            ((listing.body && listing.body.data) || []).forEach((e) => { known[String(e.steamId)] = e; });

            const ctx = { api, accepts, dryRun };
            for (const account of live()) {
                const steamId = account.info.steamId;
                const own = steamId ? state.accounts[steamId] : null;
                if (!own || !own.enabled) continue;
                const entry = newEntry(maskLogin(account.idler.account), account.idler.personaName);
                report.accounts.push(entry);

                if (!known[steamId]) {
                    say('[R4R] ' + entry.label + ': not yet registered on Rep4Rep.');
                    if (dryRun) continue;
                    const added = await api.request('POST', '/steam-profiles', { profile: steamId });
                    if (!added.ok) { say('[R4R] ' + entry.label + ': could not register it on Rep4Rep (' + apiMessage(added) + ').'); entry.tasksError = String(apiMessage(added)).slice(0, 120); continue; }
                    known[steamId] = (added.body && added.body.data) || {};
                    entry.registered = true;
                }
                await processAccount(account, steamId, known[steamId], ctx, entry, state);
            }
            lastRun.error = null;
        } catch (err) {
            report.error = err && err.message ? String(err.message) : 'unknown error';
            lastRun.error = report.error;
            throw err;
        } finally {
            running = false;
            lastRun.at = now();
            lastRun.posted = report.accounts.reduce((n, a) => n + a.posted, 0);
            if (insights) { try { insights.record(report, { at: lastRun.at, durationMs: lastRun.at - startedAt, dryRun }); } catch (err) { /* the history never fails a pass */ } }
            if (typeof onReport === 'function' && !dryRun && (report.error || report.accounts.length)) {
                try { await onReport(report); } catch (err) { /* a failed message never fails the pass */ }
            }
        }
        return report;
    }

    async function tick() {
        const state = readState();
        if (!state.enabled || running) return;
        let hasKey = false;
        try { hasKey = !!readKey(); } catch (err) { /* reported by the pass */ }
        if (!hasKey) return;
        try { await runPass(); } catch (err) { log.warn('Rep4Rep: ' + String(err.message).slice(0, 160)); }
    }

    function start() {
        if (timer) return;
        const first = setTimeout(() => { tick(); timer = setInterval(tick, CHECK_EVERY_MS); if (timer.unref) timer.unref(); }, FIRST_CHECK_MS);
        if (first.unref) first.unref();
        timer = first;
    }

    function stop() {
        if (timer) { clearTimeout(timer); clearInterval(timer); timer = null; }
    }

    return { snapshot, importAccounts, setEnabled, setAccount, hasAccount, removeAccount, setKey, clearKey, hasKey: () => { try { return !!readKey(); } catch (err) { return false; } }, runPass, start, stop, insightsView: () => (insights ? insights.view(snapshot()) : null) };
}

module.exports = { createRep4rep, RepError, validSteamId, KEY_FILE, STATE_FILE, COOLDOWN_MS, COMMENT_PAUSE_MS, MAX_ROUNDS, MAX_FAILURES, TASKS_PER_ROUND, CHECK_EVERY_MS };
