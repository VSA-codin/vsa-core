/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// The 2FA service of VSA Core (since 0.46.0 it lives in the program itself, not in the page's module process).
// The 2FA page (twofa/panel-module) can only call the narrow `twofa` capability, which is built from this file in src/capabilities.js.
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
const { maskLogin } = require('./privacy');

const LOGON_TIMEOUT_MS = 30000;
const BEGIN_GAP_MS = 30000;
const FINISH_GAP_MS = 5000;
const CODES_PER_MINUTE = 20;

function httpError(status, message) {
    return Object.assign(new Error(message), { status });
}

const validSecret = (value) => typeof value === 'string' && Buffer.from(value, 'base64').length === 20;

function create({ options = {}, log = null, dataDir, profileNames = null, tokens: tokensCap = null, guard: guardCap = null, isBlocked = null, ops = null, deps = {} } = {}) {
    const say = log || { info() {}, warn() {} };
    const now = deps.now || Date.now;
    // Where the login tokens and the Guard secrets come from: the data store and the 2FA secrets file of this machine. They are read here,
    // in the main program, and never handed to a module (tests pass stand-ins in deps).
    const tokens = deps.tokens || tokensCap || require('./store').createStore(dataDir);
    const secrets = guardCap || require('../r4r/steam-2fa/src/guard-api').guardFrom(deps.secrets || require('../r4r/steam-2fa/src/store'), deps.totp || require('../r4r/steam-2fa/src/totp'), now);
    const SteamUser = deps.SteamUser || null;
    const makeClient = deps.createClient || (() => new (SteamUser || require('steam-user'))({ enablePicsCache: false, dataDirectory: null, autoRelogin: false }));

    const salt = crypto.randomBytes(16).toString('hex');            // page handles change when the program restarts
    const handleOf = (login) => crypto.createHash('sha256').update(salt + '\n' + login).digest('hex').slice(0, 12);
    let lastBegin = 0;
    let lastFinish = 0;
    let busy = false;
    const codeTimes = [];

    async function nameMap() {
        const base = deps.names ? deps.names() : new Map();
        let live = null;
        try { live = typeof profileNames === 'function' ? await profileNames() : null; } catch (err) { live = null; }
        if (!(live instanceof Map) || live.size === 0) return base;
        const merged = new Map(base);
        for (const [login, name] of live) if (typeof name === 'string' && name.trim()) merged.set(login, name.trim().slice(0, 64));
        return merged;
    }

    // Public profile name, or null (the page then shows a neutral "Steam profile N"). Never the login.
    const labelOf = (map, login) => map.get(login) || null;

    async function accountNames() {
        const set = new Set(await tokens.listAccounts());
        try { (await secrets.listAccounts()).forEach((n) => set.add(n)); } catch (err) { /* unreadable secrets file: reported by state() */ }
        // an account in quarantine (src/quarantine.js) does not exist for this page: not listed, no code, no set-up
        return [...set].filter((login) => !(typeof isBlocked === 'function' && isBlocked(login))).sort();
    }

    async function loginOf(id) {
        const login = (await accountNames()).find((n) => handleOf(n) === id);
        if (!login) throw httpError(404, 'No such account.');
        return login;
    }

    // Position in the sorted list of accounts: the stable number of an account that has no profile name yet.
    const ordinalOf = async (login) => (await accountNames()).indexOf(login) + 1;

    const hasGuard = async (login) => { try { return Boolean(await secrets.hasAccountSecrets(login)); } catch (err) { return false; } };
    const hasPending = async (login) => { try { return (await secrets.readPending(login)) !== null; } catch (err) { return false; } };

    function storageError(err) {
        const code = err && err.code ? ' (' + err.code + ')' : '';
        if (err && (err.code === 'EROFS' || err.code === 'EACCES' || err.code === 'EPERM')) {
            return httpError(500, 'The secrets folder cannot be written' + code + '. With the hardened systemd service, add ReadWritePaths for ~/.config/r4r (see the README, "2FA page").');
        }
        return httpError(500, 'The secrets file could not be read or written' + code + '.');
    }

    // Signs one account in with its saved login token, runs fn(client), signs out again. The token never leaves here.
    async function withSteam(login, fn) {
        const token = await tokens.getToken(login);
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
        const names = await accountNames();
        const accounts = [];
        for (const login of names) {
            const guard = await hasGuard(login);
            accounts.push({
                id: handleOf(login),
                label: labelOf(map, login),
                n: names.indexOf(login) + 1,
                guard,
                pending: !guard && await hasPending(login),
                canSetup: !guard && Boolean(await tokens.getToken(login))
            });
        }
        return { accounts };
    }

    // Accounts that have a usable secret. No code in this list.
    async function codes() {
        const map = await nameMap();
        const out = [];
        let list = [];
        try { list = await secrets.listAccounts(); } catch (err) { throw storageError(err); }
        const names = await accountNames();
        for (const login of list) {
            try {
                if (!(await secrets.hasValidSecret(login))) continue;
                out.push({ id: handleOf(login), label: labelOf(map, login), n: names.indexOf(login) + 1 });
            } catch (err) { /* no usable secret for this account: not listed */ }
        }
        return { codes: out };
    }

    // The current code of one account, for the Copy button.
    async function codeOf(id) {
        // each code is one click in the panel; more than 20 a minute is not a person
        const t = now();
        while (codeTimes.length && t - codeTimes[0] > 60000) codeTimes.shift();
        if (codeTimes.length >= CODES_PER_MINUTE) throw httpError(429, 'Too many codes asked for; wait a moment.');
        codeTimes.push(t);
        if (typeof id !== 'string') throw httpError(400, 'Bad request.');
        const login = await loginOf(id);
        let result;
        try { result = await secrets.code(login); } catch (err) { throw storageError(err); }
        if (!result) throw httpError(404, 'This account has no Steam Guard secret stored here.');
        return { code: result.code, secondsLeft: result.secondsLeft };
    }

    // The Steam calls that change the account go through the operation engine (src/account-ops.js): one at a time per account, with a record of the
    // result, and never repeated when the outcome is unknown (the activation may have happened on Steam's side).
    const viaOps = (login, kind, fn) => (ops
        ? ops.run({ account: maskLogin(login), kind, sideEffects: true, network: true, timeoutMs: 120000, fn })
        : fn());

    // a refusal by the engine means nothing was tried, so it must not use up the wait between two tries
    const refusedByEngine = (err) => Boolean(err && err.op && err.op.status === 'refused');

    async function begin(id) {
        const login = await loginOf(id);
        if (await hasGuard(login)) throw httpError(409, 'This account already has a Steam Guard authenticator stored here.');
        if (await hasPending(login)) return { ok: true, resumed: true };
        if (busy) throw httpError(429, 'Another set-up step is still running.');
        if (now() - lastBegin < BEGIN_GAP_MS) throw httpError(429, 'Wait a little before starting another set-up.');
        busy = true;
        const prevBegin = lastBegin;
        lastBegin = now();
        try {
            const body = await viaOps(login, 'twofa.begin', () => withSteam(login, (client) => client.enableTwoFactor()));
            if (!body || body.status !== 1) {
                const status = body && body.status;
                if (status === 29) throw httpError(409, 'Steam says this account already has an authenticator (status 29). Its secret cannot be read back from Steam: remove it in the Steam app first, or import its shared_secret file.');
                throw httpError(502, 'Steam refused to start the set-up (status ' + status + '). Adding an authenticator needs a phone number or confirmed e-mail on the account.');
            }
            if (!validSecret(body.shared_secret)) throw httpError(502, 'Steam did not return a usable secret.');
            try { await secrets.writePending(login, body); } catch (err) { throw storageError(err); }   // before anything else: this secret exists on Steam now
            say.info('2fa: set-up started for ' + maskLogin(login) + '; waiting for the activation code.');
            return { ok: true, resumed: false, hint: body.phone_number_hint ? String(body.phone_number_hint).slice(0, 8) : null };
        } catch (err) {
            if (refusedByEngine(err)) lastBegin = prevBegin;
            throw err;
        } finally {
            busy = false;
        }
    }

    async function finish(id, code) {
        const login = await loginOf(id);
        if (typeof code !== 'string' || !/^[0-9A-Za-z]{4,10}$/.test(code.trim())) throw httpError(400, 'Type the activation code that Steam sent (4 to 10 letters or digits).');
        if (busy) throw httpError(429, 'Another set-up step is still running.');
        if (now() - lastFinish < FINISH_GAP_MS) throw httpError(429, 'Wait a few seconds before trying again.');
        let pending;
        try { pending = await secrets.readPending(login); } catch (err) { throw storageError(err); }
        if (!pending || !validSecret(pending.shared_secret)) throw httpError(409, 'There is no set-up waiting for a code. Start it again.');
        busy = true;
        const prevFinish = lastFinish;
        lastFinish = now();
        try {
            try {
                await viaOps(login, 'twofa.finish', () => withSteam(login, (client) => client.finalizeTwoFactor(pending.shared_secret, code.trim())));
            } catch (err) {
                if (/Invalid activation code/i.test(err && err.message)) throw httpError(400, 'Steam says the activation code is wrong. Check it and try again; the set-up is kept.');
                throw err;
            }
            try {
                await secrets.saveAccountSecrets(login, pending);
            } catch (err) {
                throw httpError(500, 'Steam Guard is now active on the account, but saving the secret failed. The secret is still in the pending file next to the secrets file; do not delete it.');
            }
            try { await secrets.deletePending(login); } catch (err) { /* the saved secret is what matters */ }
            say.info('2fa: Steam Guard is set up for ' + maskLogin(login) + '.');
            return { ok: true };
        } catch (err) {
            if (refusedByEngine(err)) lastFinish = prevFinish;
            throw err;
        } finally {
            busy = false;
        }
    }

    async function cancel(id) {
        const login = await loginOf(id);
        try { await secrets.deletePending(login); } catch (err) { throw storageError(err); }
        return { ok: true };
    }

    // the six operations of the `twofa` capability; ids are handles that change when the program restarts
    const api = Object.freeze({
        state: () => state(),
        codes: () => codes(),
        code: (id) => codeOf(id),
        begin: (id) => begin(id),
        finish: (id, code) => finish(id, code),
        cancel: (id) => cancel(id)
    });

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

    return { handle, api };
}

module.exports = { create, createTwofaService: create };
