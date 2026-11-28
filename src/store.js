/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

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
// (POSIX permission bits do nothing on Windows; see README.)
function createStore(dir) {
    function ensureDir() {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        try { fs.chmodSync(dir, 0o700); } catch (err) { /* best effort */ }
    }

    function readJson(name, fallback) {
        try {
            const value = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8') || 'null');
            if (value === null || typeof value !== 'object' || Array.isArray(value)) return fallback;
            return value;
        } catch (err) {
            if (err.code === 'ENOENT') return fallback;
            throw err;
        }
    }

    function writeJson(name, data) {
        ensureDir();
        const file = path.join(dir, name);
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
        try { fs.chmodSync(tmp, 0o600); } catch (err) { /* best effort */ }
        fs.renameSync(tmp, file);
        try { fs.chmodSync(file, 0o600); } catch (err) { /* best effort */ }
    }

    return {
        dir,

        // ---- login tokens (a refresh token, never the password) ----
        getToken(account) {
            const name = checkAccountName(account);
            const tokens = readJson('tokens.json', {});
            return hasOwn(tokens, name) && typeof tokens[name] === 'string' ? tokens[name] : null;
        },

        setToken(account, token) {
            const name = checkAccountName(account);
            if (typeof token !== 'string' || !token) throw new Error('A token is required.');
            const tokens = readJson('tokens.json', {});
            tokens[name] = token;
            writeJson('tokens.json', tokens);
        },

        removeToken(account) {
            const name = checkAccountName(account);
            const tokens = readJson('tokens.json', {});
            if (!hasOwn(tokens, name)) return false;
            delete tokens[name];
            writeJson('tokens.json', tokens);
            return true;
        },

        listAccounts() {
            const tokens = readJson('tokens.json', {});
            return Object.keys(tokens).filter((n) => typeof tokens[n] === 'string' && tokens[n]);
        },

        // ---- rotation state: which batch of games is playing, since when ----
        getState(account) {
            const name = checkAccountName(account);
            const all = readJson('state.json', {});
            return hasOwn(all, name) && all[name] && typeof all[name] === 'object' ? all[name] : null;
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
                    const existing = fs.readFileSync(file, 'utf8').trim();
                    if (/^[0-9a-f]{64}$/.test(existing)) return existing;
                } catch (err) {
                    if (err.code !== 'ENOENT') throw err;
                }
            }

            ensureDir();
            const token = crypto.randomBytes(32).toString('hex');
            const tmp = file + '.tmp-' + process.pid;
            fs.writeFileSync(tmp, token + '\n', { encoding: 'utf8', mode: 0o600 });
            try { fs.chmodSync(tmp, 0o600); } catch (err) { /* best effort */ }
            fs.renameSync(tmp, file);
            try { fs.chmodSync(file, 0o600); } catch (err) { /* best effort */ }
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

        clearWebAuth() {
            try { fs.unlinkSync(path.join(dir, 'web-auth.json')); return true; } catch (err) {
                if (err.code !== 'ENOENT') throw err;
                return false;
            }
        },

        // Deletes every file this tool created in its data directory.
        purge() {
            let removed = 0;
            for (const name of ['tokens.json', 'state.json', 'web-token', 'web-auth.json']) {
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
