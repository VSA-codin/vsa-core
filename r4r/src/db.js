/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

const fs = require('fs');
const sqlite3 = require('sqlite3');

const SCHEMA = `CREATE TABLE IF NOT EXISTS steamprofiles (
    id integer PRIMARY KEY AUTOINCREMENT,
    username varchar,
    steamId varchar UNIQUE,
    cookies text,
    token varchar,
    last_comment datetime
)`;

// One row per account and run that posted, refused or failed a comment (runs with nothing to report are not stored).
// The panel's "Comment history" is built from it. Only counts and a time: no comment text, no Steam ID in the panel.
const HISTORY_SCHEMA = `CREATE TABLE IF NOT EXISTS comment_history (
    id integer PRIMARY KEY AUTOINCREMENT,
    ts integer NOT NULL,
    steamId varchar NOT NULL,
    posted integer NOT NULL DEFAULT 0,
    skipped integer NOT NULL DEFAULT 0,
    failed integer NOT NULL DEFAULT 0
)`;
const HISTORY_KEEP_DAYS = 120;

// The public Steam profile name of each account (the name anyone can see on the profile page), for the Telegram report
// and the panel. Refreshed at most once a day; no login, no cookie.
const NAMES_SCHEMA = `CREATE TABLE IF NOT EXISTS profile_names (
    steamId varchar PRIMARY KEY,
    name varchar NOT NULL,
    ts integer NOT NULL
)`;
const NAME_MAX_AGE_MS = 24 * 3600000;

// The database holds Steam sessions, so it is created private (mode 600).
function restrict(file) {
    if (process.platform === 'win32') return;

    try {
        fs.chmodSync(file, 0o600);
    } catch (err) {
        // best effort
    }
}

// Opens (and if needed creates) the local SQLite database.
// `raw` is the underlying sqlite3 object for code that needs the callback API.
function openDatabase(file) {
    return new Promise((resolve, reject) => {
        const raw = new sqlite3.Database(file, (openErr) => {
            if (openErr) {
                reject(openErr);
                return;
            }

            const run = (sql, params = []) => new Promise((ok, fail) => {
                raw.run(sql, params, function onDone(err) {
                    if (err) fail(err);
                    else ok({ changes: this.changes, lastID: this.lastID });
                });
            });

            const all = (sql, params = []) => new Promise((ok, fail) => {
                raw.all(sql, params, (err, rows) => (err ? fail(err) : ok(rows)));
            });

            const get = (sql, params = []) => new Promise((ok, fail) => {
                raw.get(sql, params, (err, row) => (err ? fail(err) : ok(row)));
            });

            const close = () => new Promise((ok) => raw.close(() => ok()));

            run(SCHEMA).then(() => run(HISTORY_SCHEMA)).then(() => run(NAMES_SCHEMA)).then(() => {
                restrict(file);
                resolve({ raw, run, all, get, close });
            }, reject);
        });
    });
}

// Stores what one account did in one run. Never throws: a failed history write must not fail a run.
async function recordHistory(db, { ts, steamId, posted, skipped, failed }) {
    if (!db || typeof db.run !== 'function') return false;
    if (!(posted > 0 || skipped > 0 || failed > 0)) return false;
    try {
        await db.run('INSERT INTO comment_history (ts, steamId, posted, skipped, failed) VALUES (?, ?, ?, ?, ?)', [ts, String(steamId), posted, skipped, failed]);
        await db.run('DELETE FROM comment_history WHERE ts < ?', [ts - HISTORY_KEEP_DAYS * 86400000]);
        return true;
    } catch (err) {
        return false;
    }
}

// The saved profile name of an account: { name, fresh } or null. Never throws.
async function readProfileName(db, steamId, now) {
    try {
        const row = await db.get('SELECT name, ts FROM profile_names WHERE steamId = ?', [String(steamId)]);
        return row && typeof row.name === 'string' ? { name: row.name, fresh: now - row.ts < NAME_MAX_AGE_MS } : null;
    } catch (err) {
        return null;
    }
}

// Never throws: a failed write only means the name is looked up again next time.
async function saveProfileName(db, steamId, name, now) {
    try {
        await db.run('INSERT INTO profile_names (steamId, name, ts) VALUES (?, ?, ?) ON CONFLICT(steamId) DO UPDATE SET name = excluded.name, ts = excluded.ts', [String(steamId), name, now]);
        return true;
    } catch (err) {
        return false;
    }
}

module.exports = { openDatabase, restrict, recordHistory, readProfileName, saveProfileName, HISTORY_KEEP_DAYS, NAME_MAX_AGE_MS };
