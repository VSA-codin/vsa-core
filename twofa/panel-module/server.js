/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Server part of the "2FA" page of the VSA Core panel (opt-in: `vsa-idle module enable twofa`).
//
// What it does:
//  - lists the accounts that have an authenticator stored on this machine, by their public Steam profile name (never the
//    login), and hands out the current Steam Guard code of one account only when its Copy button is pressed: the code is
//    never part of a list and never drawn on the page;
//  - sets up Steam Guard Mobile on an account that has none: it signs the account in with the saved login token (never
//    a password), asks Steam to add an authenticator, saves the secret in a pending file at once, and finishes when the
//    activation code that Steam sends by SMS or e-mail is typed in the panel.
//
// Where the secrets live: in the R4R secrets file (~/.config/r4r/steam-2fa.json, mode 600) of the machine this program
// runs on, so the VPS when the VPS hosts it and your own computer when it runs there. The page never receives a secret,
// a login name or a token: only profile names, yes/no flags and, on request, one code. Whoever is signed in to the panel sees the codes.
// Not checked against a live Steam account by the author.

const crypto = require('crypto');
const path = require('path');
const { createStore } = require('../../src/store');
const { maskLogin } = require('../../src/privacy');

const ROOT = path.resolve(__dirname, '..', '..');
const LOGON_TIMEOUT_MS = 30000;
const BEGIN_GAP_MS = 30000;
const FINISH_GAP_MS = 5000;
const NAMES_CACHE_MS = 60000;

function httpError(status, message) {
    return Object.assign(new Error(message), { status });
}

const validSecret = (value) => typeof value === 'string' && Buffer.from(value, 'base64').length === 20;

// Public profile names saved by the R4R bot (table profile_names), by login. Best effort: an empty map when the bot
// database is missing or has no such table.
function readNames(dbFile) {
    return new Promise((resolve) => {
        try {
            const sqlite3 = require('sqlite3');
            const db = new sqlite3.Database(dbFile, sqlite3.OPEN_READONLY, (openErr) => {
                if (openErr) { resolve(new Map()); return; }
                db.all('SELECT p.username AS username, n.name AS name FROM steamprofiles p JOIN profile_names n ON n.steamId = p.steamId', (err, rows) => {
                    db.close(() => resolve(new Map(err ? [] : rows.filter((r) => r.username && r.name).map((r) => [r.username, String(r.name).slice(0, 64)]))));
                });
            });
        } catch (err) {
            resolve(new Map());
        }
    });
}

function create({ options = {}, log = null, dataDir, profileNames = null, deps = {} } = {}) {
    const say = log || { info() {}, warn() {} };
    const now = deps.now || Date.now;
    const tokens = deps.tokens || createStore(dataDir);
    const secrets = deps.secrets || require('../../r4r/steam-2fa/src/store');
    const totp = deps.totp || require('../../r4r/steam-2fa/src/totp');
    const SteamUser = deps.SteamUser || null;
    const makeClient = deps.createClient || (() => new (SteamUser || require('steam-user'))({ enablePicsCache: false, dataDirectory: null, autoRelogin: false }));
    const r4rDb = path.join(options.r4rDir ? path.resolve(options.r4rDir) : (process.env.R4R_DATA_DIR || path.join(ROOT, 'r4r')), 'steamprofiles.db');

    const salt = crypto.randomBytes(16).toString('hex');            // page handles change when the program restarts
    const handleOf = (login) => crypto.createHash('sha256').update(salt + '\n' + login).digest('hex').slice(0, 12);
    let names = { at: 0, map: new Map() };
    let lastBegin = 0;
    let lastFinish = 0;
    let busy = false;

    async function nameMap() {
        if (!deps.names && now() - names.at > NAMES_CACHE_MS) names = { at: now(), map: await readNames(r4rDb) };
        const base = deps.names ? deps.names() : names.map;
        let live = null;
        try { live = typeof profileNames === 'function' ? profileNames() : null; } catch (err) { live = null; }
        if (!(live instanceof Map) || live.size === 0) return base;
        const merged = new Map(base);
        for (const [login, name] of live) if (typeof name === 'string' && name.trim()) merged.set(login, name.trim().slice(0, 64));
        return merged;
    }

    // Public profile name, or null (the page then shows a neutral "Steam profile N"). Never the login.
    const labelOf = (map, login) => map.get(login) || null;

    function accountNames() {
        const set = new Set(tokens.listAccounts());
        try { secrets.listAccounts().forEach((n) => set.add(n)); } catch (err) { /* unreadable secrets file: reported by state() */ }
        return [...set].sort();
    }

    function loginOf(id) {
        const login = accountNames().find((n) => handleOf(n) === id);
        if (!login) throw httpError(404, 'No such account.');
        return login;
    }

    // Position in the sorted list of accounts: the stable number of an account that has no profile name yet.
    const ordinalOf = (login) => accountNames().indexOf(login) + 1;

    const hasGuard = (login) => { try { return secrets.hasAccountSecrets(login); } catch (err) { return false; } };
    const hasPending = (login) => { try { return secrets.readPending(login) !== null; } catch (err) { return false; } };

    function storageError(err) {
        const code = err && err.code ? ' (' + err.code + ')' : '';
        if (err && (err.code === 'EROFS' || err.code === 'EACCES' || err.code === 'EPERM')) {
            return httpError(500, 'The secrets folder cannot be written' + code + '. With the hardened systemd service, add ReadWritePaths for ~/.config/r4r (see the README, "2FA page").');
        }
        return httpError(500, 'The secrets file could not be read or written' + code + '.');
    }

    // Signs one account in with its saved login token, runs fn(client), signs out again. The token never leaves here.
    async function withSteam(login, fn) {
        const token = tokens.getToken(login);
        if (!token) throw httpError(409, 'This account has no saved login token. Sign it in on the Add account page first.');
        const client = makeClient();
        client.on('error', () => { /* reported through the rejected promise below */ });
        const scrub = (text) => String(text || 'unknown error').split(token).join('***').replace(/[\u0000-\u001f]+/g, ' ').slice(0, 200);
        try {
            await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Steam did not answer within ' + LOGON_TIMEOUT_MS / 1000 + ' s')), LOGON_TIMEOUT_MS);
                client.once('loggedOn', () => { clearTimeout(timer); resolve(); });
                client.once('error', (err) => { clearTimeout(timer); reject(err); });
                client.logOn({ refreshToken: token });
            });
            return await fn(client);
        } catch (err) {
            if (err && err.status) throw err;
            throw httpError(502, 'Steam: ' + scrub(err && err.message));
        } finally {
            try { client.logOff(); } catch (err) { /* not connected */ }
        }
    }

    async function state() {
        const map = await nameMap();
        const accounts = accountNames().map((login) => {
            const guard = hasGuard(login);
            return {
                id: handleOf(login),
                label: labelOf(map, login),
                n: ordinalOf(login),
                guard,
                pending: !guard && hasPending(login),
                canSetup: !guard && Boolean(tokens.getToken(login))
            };
        });
        return { accounts };
    }

    // Accounts that have a usable secret. No code in this list.
    async function codes() {
        const map = await nameMap();
        const out = [];
        let list = [];
        try { list = secrets.listAccounts(); } catch (err) { throw storageError(err); }
        for (const login of list) {
            try {
                const entry = secrets.getAccountSecrets(login);
                if (!entry || !validSecret(entry.shared_secret)) continue;
                out.push({ id: handleOf(login), label: labelOf(map, login), n: ordinalOf(login) });
            } catch (err) { /* no usable secret for this account: not listed */ }
        }
        return { codes: out };
    }

    // The current code of one account, for the Copy button.
    function codeOf(id) {
        const login = loginOf(id);
        let entry;
        try { entry = secrets.getAccountSecrets(login); } catch (err) { throw storageError(err); }
        if (!entry || !validSecret(entry.shared_secret)) throw httpError(404, 'This account has no Steam Guard secret stored here.');
        const code = totp.generateCodeFromSecret(entry.shared_secret);
        if (!/^[0-9A-Z]{5}$/.test(code)) throw httpError(500, 'The code could not be generated.');
        return { code, secondsLeft: totp.secondsRemaining(now()) };
    }

    async function begin(id) {
        const login = loginOf(id);
        if (hasGuard(login)) throw httpError(409, 'This account already has a Steam Guard authenticator stored here.');
        if (hasPending(login)) return { ok: true, resumed: true };
        if (busy) throw httpError(429, 'Another set-up step is still running.');
        if (now() - lastBegin < BEGIN_GAP_MS) throw httpError(429, 'Wait a little before starting another set-up.');
        busy = true;
        lastBegin = now();
        try {
            const body = await withSteam(login, (client) => client.enableTwoFactor());
            if (!body || body.status !== 1) {
                const status = body && body.status;
                if (status === 29) throw httpError(409, 'Steam says this account already has an authenticator (status 29). Its secret cannot be read back from Steam: remove it in the Steam app first, or import its shared_secret file.');
                throw httpError(502, 'Steam refused to start the set-up (status ' + status + '). Adding an authenticator needs a phone number or confirmed e-mail on the account.');
            }
            if (!validSecret(body.shared_secret)) throw httpError(502, 'Steam did not return a usable secret.');
            try { secrets.writePending(login, body); } catch (err) { throw storageError(err); }   // before anything else: this secret exists on Steam now
            say.info('2fa: set-up started for ' + maskLogin(login) + '; waiting for the activation code.');
            return { ok: true, resumed: false, hint: body.phone_number_hint ? String(body.phone_number_hint).slice(0, 8) : null };
        } finally {
            busy = false;
        }
    }

    async function finish(id, code) {
        const login = loginOf(id);
        if (typeof code !== 'string' || !/^[0-9A-Za-z]{4,10}$/.test(code.trim())) throw httpError(400, 'Type the activation code that Steam sent (4 to 10 letters or digits).');
        if (busy) throw httpError(429, 'Another set-up step is still running.');
        if (now() - lastFinish < FINISH_GAP_MS) throw httpError(429, 'Wait a few seconds before trying again.');
        let pending;
        try { pending = secrets.readPending(login); } catch (err) { throw storageError(err); }
        if (!pending || !validSecret(pending.shared_secret)) throw httpError(409, 'There is no set-up waiting for a code. Start it again.');
        busy = true;
        lastFinish = now();
        try {
            try {
                await withSteam(login, (client) => client.finalizeTwoFactor(pending.shared_secret, code.trim()));
            } catch (err) {
                if (/Invalid activation code/i.test(err && err.message)) throw httpError(400, 'Steam says the activation code is wrong. Check it and try again; the set-up is kept.');
                throw err;
            }
            try {
                secrets.saveAccountSecrets(login, pending);
            } catch (err) {
                throw httpError(500, 'Steam Guard is now active on the account, but saving the secret failed. The secret is still in the pending file next to the secrets file; do not delete it.');
            }
            try { secrets.deletePending(login); } catch (err) { /* the saved secret is what matters */ }
            say.info('2fa: Steam Guard is set up for ' + maskLogin(login) + '.');
            return { ok: true };
        } finally {
            busy = false;
        }
    }

    function cancel(id) {
        const login = loginOf(id);
        try { secrets.deletePending(login); } catch (err) { throw storageError(err); }
        return { ok: true };
    }

    async function handle({ method, route, body }) {
        if (method === 'GET' && route === 'state') return state();
        if (method === 'GET' && route === 'codes') return codes();
        const b = body && typeof body === 'object' ? body : {};
        if (method === 'POST' && route === 'code') return codeOf(b.id);
        if (method === 'POST' && route === 'begin') return begin(b.id);
        if (method === 'POST' && route === 'finish') return finish(b.id, b.code);
        if (method === 'POST' && route === 'cancel') return cancel(b.id);
        throw httpError(404, 'Not found.');
    }

    return { handle };
}

module.exports = { create };
