/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getVault } = require('./vault');

const FORBIDDEN_NAMES = ['__proto__', 'constructor', 'prototype'];

function checkAccountName(name) {
    if (typeof name !== 'string' || !name.trim()) {
        throw new Error('Steam login name is required.');
    }
    const trimmed = name.trim();
    if (FORBIDDEN_NAMES.includes(trimmed) || /[\u0000-\u001f]/.test(trimmed)) {
        throw new Error('Invalid Steam login name.');
    }
    return trimmed;
}

function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
}

// Private files only: directory 0700, files 0600, atomic writes.
// (POSIX permission bits do nothing on Windows: src/winacl.js checks the folder ACL there.)
// The files with secrets (tokens.json, web-token) are sealed with the "sessions" key (src/vault.js), which lives in a
// folder of its own, never next to the data.
function createStore(dir, { vault = null } = {}) {
    const vlt = () => vault || getVault();
    const AAD_TOKENS = 'sessions|vsa/tokens.json';
    const AAD_WEB_TOKEN = 'sessions|vsa/web-token';
    const readTokens = () => vlt().readJsonFile(path.join(dir, 'tokens.json'), 'sessions', AAD_TOKENS, {});
    const writeTokens = (tokens) => { ensureDir(); vlt().writeJsonFile(path.join(dir, 'tokens.json'), 'sessions', AAD_TOKENS, tokens); };

    function ensureDir() {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        try { fs.chmodSync(dir, 0o700); } catch (err) { /* best effort */ }
    }

    function parseFile(file) {
        const value = JSON.parse(fs.readFileSync(file, 'utf8') || 'null');
        if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new SyntaxError('not a JSON object');
        return value;
    }

    // A damaged file (cut-off write, disk trouble, a hand edit gone wrong) must not stop the program from starting.
    // The damaged file is kept next to it as NAME.damaged-TIME, the copy of the previous good version (NAME.prev) is
    // used when there is one, otherwise the fallback.
    function readJson(name, fallback) {
        const file = path.join(dir, name);
        try {
            return parseFile(file);
        } catch (err) {
            if (err.code === 'ENOENT') return fallback;
            if (!(err instanceof SyntaxError)) throw err;
        }
        let restored = null;
        try { restored = parseFile(file + '.prev'); } catch (err) { /* no usable copy */ }
        try { fs.renameSync(file, file + '.damaged-' + Date.now()); } catch (err) { /* keep going */ }
        console.error('vsa-idle: ' + name + ' was damaged and could not be read; ' + (restored ? 'the previous version was put back.' : 'starting without it (the damaged file was kept next to it).'));
        if (restored) {
            try { writeJson(name, restored, false); } catch (err) { /* the value is still returned */ }
            return restored;
        }
        return fallback;
    }

    function writeJson(name, data, keepPrevious = true) {
        ensureDir();
        const file = path.join(dir, name);
        if (keepPrevious) {
            try {
                parseFile(file); // only a readable file is worth keeping
                fs.copyFileSync(file, file + '.prev');
                fs.chmodSync(file + '.prev', 0o600);
            } catch (err) { /* nothing to keep yet */ }
        }
        require('./atomic-write').writeAtomic(file, JSON.stringify(data, null, 2) + '\n'); // flushed to disk, then renamed, then the folder is flushed
        try { fs.chmodSync(file, 0o600); } catch (err) { /* best effort */ }
    }

    return {
        dir,

        // ---- login tokens (a refresh token, never the password) ----
        getToken(account) {
            const name = checkAccountName(account);
            const tokens = readTokens();
            return hasOwn(tokens, name) && typeof tokens[name] === 'string' ? tokens[name] : null;
        },

        setToken(account, token) {
            const name = checkAccountName(account);
            if (typeof token !== 'string' || !token) throw new Error('A token is required.');
            const tokens = readTokens();
            tokens[name] = token;
            writeTokens(tokens);
        },

        removeToken(account) {
            const name = checkAccountName(account);
            const tokens = readTokens();
            if (!hasOwn(tokens, name)) return false;
            delete tokens[name];
            // no safety copy: NAME.prev would keep the removed token
            ensureDir();
            vlt().writeJsonFile(path.join(dir, 'tokens.json'), 'sessions', AAD_TOKENS, tokens, { keepPrevious: false });
            try { fs.unlinkSync(path.join(dir, 'tokens.json.prev')); } catch (err) { /* none */ }
            return true;
        },

        listAccounts() {
            const tokens = readTokens();
            return Object.keys(tokens).filter((n) => typeof tokens[n] === 'string' && tokens[n]);
        },

        // ---- rotation state: which batch of games is playing, since when ----
        getState(account) {
            const name = checkAccountName(account);
            const all = readJson('state.json', {});
            return hasOwn(all, name) && all[name] && typeof all[name] === 'object' ? all[name] : null;
        },

        hasState(account) {
            const name = checkAccountName(account);
            const all = readJson('state.json', {});
            return hasOwn(all, name);
        },

        // "Forget account": the rotation state of one account, and the safety copy that could still hold it.
        removeState(account) {
            const name = checkAccountName(account);
            const all = readJson('state.json', {});
            if (!hasOwn(all, name)) return false;
            delete all[name];
            writeJson('state.json', all, false);
            try { fs.unlinkSync(path.join(dir, 'state.json.prev')); } catch (err) { /* none */ }
            return true;
        },

        setState(account, state) {
            const name = checkAccountName(account);
            const all = readJson('state.json', {});
            all[name] = { batchIndex: state.batchIndex, rotatedAt: state.rotatedAt };
            writeJson('state.json', all);
        },

        // ---- web panel access token: random, private file, created on first use ----
        getWebToken({ rotate = false } = {}) {
            const file = path.join(dir, 'web-token');

            if (!rotate) {
                try {
                    const read = vlt().readFileText(file, 'sessions', AAD_WEB_TOKEN);
                    const existing = read.text.trim();
                    if (/^[0-9a-f]{64}$/.test(existing)) {
                        if (!read.sealed) {
                            try { vlt().writeFileSealed(file, 'sessions', AAD_WEB_TOKEN, existing); } catch (err) { /* still plain: reported by the doctor */ }
                        }
                        return existing;
                    }
                } catch (err) {
                    if (err.code !== 'ENOENT' && err.code !== 'ESEALFORMAT' && err.code !== 'ESEALTAMPER') throw err;
                }
            }

            ensureDir();
            const token = crypto.randomBytes(32).toString('hex');
            vlt().writeFileSealed(file, 'sessions', AAD_WEB_TOKEN, token);
            return token;
        },

        // ---- optional web panel user name + password (stored as a scrypt hash) ----
        getWebAuth() {
            const data = readJson('web-auth.json', null);
            return data && typeof data.username === 'string' && typeof data.hash === 'string' ? { username: data.username, hash: data.hash } : null;
        },

        setWebAuth(username, password) {
            const auth = require('./web/auth');
            writeJson('web-auth.json', { username: auth.checkUsername(username), hash: auth.hashPassword(password) });
        },

        // Replaces only the hash (same user name), used when a sign-in shows the old hash can be renewed with the current cost.
        renewWebAuthHash(hash) {
            const data = readJson('web-auth.json', null);
            if (!data || typeof data.username !== 'string') return false;
            if (!require('./web/auth').parseHash(hash)) throw new Error('not a valid hash');
            writeJson('web-auth.json', { username: data.username, hash });
            return true;
        },

        // ---- other people who may sign in to the panel, with a lower role (src/web/users.js) ----
        getWebUsers() { return require('./web/users').normalize(readJson('web-users.json', [])); },
        setWebUsers(list) { writeJson('web-users.json', require('./web/users').normalize(list)); },

        clearWebAuth() {
            try { fs.unlinkSync(path.join(dir, 'web-auth.json')); return true; } catch (err) {
                if (err.code !== 'ENOENT') throw err;
                return false;
            }
        },

        // Deletes every file this tool created in its data directory.
        purge() {
            let removed = 0;
            const own = ['tokens.json', 'state.json', 'web-token', 'web-auth.json'];
            // also the safety copies (NAME.prev) and damaged files (NAME.damaged-TIME): they hold the same secrets
            let listed = [];
            try { listed = fs.readdirSync(dir); } catch (err) { if (err.code !== 'ENOENT') throw err; }
            const extra = listed.filter((f) => own.some((n) => f === n + '.prev' || f.startsWith(n + '.damaged-')));
            for (const name of own.concat(extra)) {
                try { fs.unlinkSync(path.join(dir, name)); removed++; } catch (err) {
                    if (err.code !== 'ENOENT') throw err;
                }
            }
            // Cached game images show which games were looked at, so they go too.
            const art = path.join(dir, 'artwork');
            try {
                for (const name of fs.readdirSync(art)) {
                    try { fs.unlinkSync(path.join(art, name)); removed++; } catch (err) { if (err.code !== 'ENOENT') throw err; }
                }
                fs.rmdirSync(art);
            } catch (err) {
                if (err.code !== 'ENOENT') throw err;
            }
            return removed;
        }
    };
}

module.exports = { createStore, checkAccountName };
