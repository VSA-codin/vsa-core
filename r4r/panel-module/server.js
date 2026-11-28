/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Server part of the R4R bot page for the VSA Core panel (vsa-idle).
//
// It runs inside the vsa-idle process, so it must be listed on purpose in vsa-idle's config.json:
//   "modules": [ { "path": "/home/USER/apps/R4R-bot/panel-module" } ]
//
// What it does: shows the saved accounts (masked names, last comment time, whether an authenticator is stored),
// pauses and resumes the bot, and switches single accounts on or off by writing the two small files
// described in src/panel-control.js. The bot reads them at the start of every run.
//
// What it never does: it never reads or returns cookies, session tokens, API keys, passwords or Steam Guard secrets,
// and it never shows a Steam Guard code or secret (the 2FA page does that). The database is opened read-only.

const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3');
const control = require('../src/panel-control');
const { maskLogin } = require('../lib/privacy');

const BOT_DIR = path.resolve(__dirname, '..');
const COOLDOWN_HOURS = 24;
const HISTORY_DAYS = 30;

function httpError(status, message) {
    return Object.assign(new Error(message), { status });
}

// SQLite stores last_comment as local time "YYYY-MM-DD HH:MM:SS".
function minutesLeft(stamp, now) {
    if (!stamp) return 0;
    const then = new Date(String(stamp).replace(' ', 'T'));
    if (Number.isNaN(then.getTime())) return 0;
    return Math.max(0, Math.ceil((then.getTime() + COOLDOWN_HOURS * 3600000 - now) / 60000));
}

function hoursSince(stamp, now) {
    if (!stamp) return null;
    const then = new Date(String(stamp).replace(' ', 'T'));
    return Number.isNaN(then.getTime()) ? null : Math.floor((now - then.getTime()) / 3600000);
}

// Only the three columns the page needs. The cookies and token columns are never selected.
function readProfiles(file) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(file, sqlite3.OPEN_READONLY, (openErr) => {
            if (openErr) { reject(openErr); return; }
            // The public profile name comes from the bot's profile_names table; a database without it (the bot has not
            // run since the update) simply gives no names.
            db.all('SELECT p.steamId AS steamId, p.username AS username, p.last_comment AS last_comment, n.name AS name FROM steamprofiles p LEFT JOIN profile_names n ON n.steamId = p.steamId ORDER BY p.id', (err, rows) => {
                if (!err) { db.close(() => resolve(rows)); return; }
                db.all('SELECT steamId, username, last_comment FROM steamprofiles ORDER BY id', (err2, plain) => {
                    db.close(() => (err2 ? reject(err2) : resolve(plain)));
                });
            });
        });
    });
}

// Comments per account and run for the last `days` days (counts and times only). A database without the history
// table yet (the bot has not run since the update) gives an empty list.
function readHistory(file, sinceMs) {
    return new Promise((resolve) => {
        const db = new sqlite3.Database(file, sqlite3.OPEN_READONLY, (openErr) => {
            if (openErr) { resolve([]); return; }
            db.all('SELECT h.ts AS ts, h.steamId AS steamId, h.posted AS posted, h.skipped AS skipped, h.failed AS failed, p.username AS username, n.name AS name FROM comment_history h LEFT JOIN steamprofiles p ON p.steamId = h.steamId LEFT JOIN profile_names n ON n.steamId = h.steamId WHERE h.ts >= ? ORDER BY h.ts LIMIT 5000', [sinceMs], (err, rows) => {
                if (!err) { db.close(() => resolve(rows)); return; }
                db.all('SELECT h.ts AS ts, h.steamId AS steamId, h.posted AS posted, h.skipped AS skipped, h.failed AS failed, p.username AS username FROM comment_history h LEFT JOIN steamprofiles p ON p.steamId = h.steamId WHERE h.ts >= ? ORDER BY h.ts LIMIT 5000', [sinceMs], (err2, plain) => {
                    db.close(() => resolve(err2 ? [] : plain));
                });
            });
        });
    });
}

// What is stored for a login, as yes/no flags. The secrets themselves stay inside this function.
function authenticatorFlags(username) {
    const none = { sharedSecret: false, identitySecret: false, revocationCode: false };
    try {
        const entry = require('../steam-2fa/src/store').getAccountSecrets(username);
        if (!entry || typeof entry !== 'object') return none;
        const shared = typeof entry.shared_secret === 'string' && Buffer.from(entry.shared_secret, 'base64').length === 20;
        return { sharedSecret: shared, identitySecret: Boolean(entry.identity_secret), revocationCode: Boolean(entry.revocation_code) };
    } catch (err) {
        return none;
    }
}

// What the page calls an account: the public Steam profile name when the bot has saved one, else the masked login.
// The public Steam profile name; never the login. Until the bot has saved the name: "Steam profile" and the last digits of the public Steam ID.
function displayName(row) {
    return typeof row.name === 'string' && row.name.trim() ? row.name.trim().slice(0, 64) : 'Steam profile ' + String(row.steamId || '').slice(-4);
}

function create({ options = {}, log = null } = {}) {
    const dataDir = options.dataDir ? path.resolve(options.dataDir) : (process.env.R4R_DATA_DIR || BOT_DIR);
    const dir = options.controlDir ? path.resolve(options.controlDir) : control.controlDir(process.env);
    const dbFile = path.join(dataDir, 'steamprofiles.db');
    const now = options.now || Date.now;

    async function state() {
        const problems = [];
        let paused = false;
        let disabled = new Set();
        try {
            ({ paused, disabled } = control.readControl(dir));
        } catch (err) {
            problems.push(err.message);
        }

        let rows = [];
        if (!fs.existsSync(dbFile)) {
            problems.push('The bot database was not found (looked for steamprofiles.db in ' + dataDir + '). Run the bot once from the r4r folder, or set "dataDir" in the module options, or R4R_DATA_DIR.');
        } else {
            try { rows = await readProfiles(dbFile); } catch (err) { problems.push('The bot database could not be read (' + (err.code || 'error') + ').'); }
        }

        const accounts = rows.map((row) => {
            const hours = hoursSince(row.last_comment, now());
            return {
                steamId: String(row.steamId),
                label: displayName(row),
                lastCommentHoursAgo: hours,
                ready: hours === null || hours >= COOLDOWN_HOURS,
                cooldownMinutesLeft: hours === null || hours >= COOLDOWN_HOURS ? 0 : minutesLeft(row.last_comment, now()),
                enabled: !disabled.has(String(row.steamId)),
                authenticator: authenticatorFlags(row.username)
            };
        });

        return { paused, accounts, problems, cooldownHours: COOLDOWN_HOURS };
    }

    async function handle({ method, route, body }) {
        if (method === 'GET' && route === 'state') return state();

        if (method === 'GET' && route === 'history') {
            if (!fs.existsSync(dbFile)) return { days: HISTORY_DAYS, rows: [] };
            const rows = await readHistory(dbFile, now() - HISTORY_DAYS * 86400000);
            return { days: HISTORY_DAYS, rows: rows.map((r) => ({ ts: r.ts, label: r.username || r.name ? displayName(r) : '?', posted: r.posted, skipped: r.skipped, failed: r.failed })) };
        }

        if (method === 'POST' && route === 'paused') {
            if (typeof body.paused !== 'boolean') throw httpError(400, '"paused" must be true or false.');
            control.setPaused(dir, body.paused);
            if (log) log.info('R4R bot ' + (body.paused ? 'paused' : 'resumed') + ' from the web panel');
            return state();
        }

        if (method === 'POST' && route === 'account') {
            if (!control.validSteamId(body.steamId) || typeof body.enabled !== 'boolean') throw httpError(400, 'Expected { "steamId", "enabled" }.');
            const known = (await state()).accounts.some((a) => a.steamId === body.steamId);
            if (!known) throw httpError(404, 'No such account in the bot database.');
            control.setAccountEnabled(dir, body.steamId, body.enabled);
            if (log) log.info('R4R account ' + maskLogin(body.steamId) + ' ' + (body.enabled ? 'switched on' : 'switched off') + ' from the web panel');
            return state();
        }

        throw httpError(404, 'Unknown request.');
    }

    return { handle };
}

module.exports = { create };
