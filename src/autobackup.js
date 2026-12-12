/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Automatic encrypted backups, written to a folder on THIS machine (default: <data folder>/backups).
// Same file format as "vsa-idle backup"; the password is read from "backup.password" in config.json, because nobody is
// there to type it. That makes the file safe against losing or copying the backup file alone, not against someone who
// can read config.json as well. Nothing is sent anywhere by this file (the optional "sendBackup" setting is handled in
// src/notify.js).
//
// Each backup goes into a folder "VSA Core - dd.mm.yyyy". Backups older than "keepDays" (default 7) are deleted, never the
// newest one. Only files named vsa-backup-YYYYMMDD-HHMM.vsabak (in that folder or in "VSA Core - dd.mm.yyyy" folders) are
// ever listed or deleted, and a day folder only when it is empty.

const fs = require('fs');
const path = require('path');
const backup = require('./backup');

const NAME_RE = /^vsa-backup-(\d{8})-(\d{4})\.vsabak$/;
const DAY_DIR_RE = /^VSA Core - \d{2}\.\d{2}\.\d{4}$/;
const DAY_MS = 86400000;

function stamp(ms) {
    const d = new Date(ms);
    const p2 = (n) => String(n).padStart(2, '0');
    return d.getUTCFullYear() + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate()) + '-' + p2(d.getUTCHours()) + p2(d.getUTCMinutes());
}

// "VSA Core - 28.11.2026": the folder of one day, the date in the panel's time zone (UTC until one is chosen).
function dayFolderName(ms, timeZone) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timeZone || 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(new Date(ms));
    const get = (type) => parts.find((x) => x.type === type).value;
    return 'VSA Core - ' + get('day') + '.' + get('month') + '.' + get('year');
}

// settings: config.backup. dirs: () => folders for backup.collect. defaultDir: used when settings.dir is null.
function createAutoBackup({ settings, dirs, defaultDir, now = Date.now, timeZone = () => null, log = { info() {}, warn() {} } }) {
    const folder = () => path.resolve(settings.dir || defaultDir);
    let busy = false;
    let lastError = null;

    // Every backup file: the ones in "VSA Core - dd.mm.yyyy" folders and (from 0.20.0) loose ones in the backup folder.
    function list() {
        const out = [];
        const add = (dir, name) => {
            try {
                const abs = path.join(dir, name);
                const st = fs.statSync(abs);
                // the age comes from the time in the file name (UTC), so copying or restoring files cannot make old ones look new
                const m = NAME_RE.exec(name);
                const named = Date.UTC(+m[1].slice(0, 4), +m[1].slice(4, 6) - 1, +m[1].slice(6, 8), +m[2].slice(0, 2), +m[2].slice(2, 4));
                if (st.isFile()) out.push({ name, abs, bytes: st.size, at: Number.isFinite(named) ? named : st.mtimeMs });
            } catch (err) { /* vanished */ }
        };
        let names;
        try { names = fs.readdirSync(folder(), { withFileTypes: true }); } catch (err) { return []; }
        for (const entry of names) {
            if (entry.isFile() && NAME_RE.test(entry.name)) add(folder(), entry.name);
            else if (entry.isDirectory() && DAY_DIR_RE.test(entry.name)) {
                let inner = [];
                try { inner = fs.readdirSync(path.join(folder(), entry.name)); } catch (err) { /* unreadable */ }
                inner.filter((n) => NAME_RE.test(n)).forEach((n) => add(path.join(folder(), entry.name), n));
            }
        }
        return out.sort((a, b) => (a.at - b.at) || (a.name < b.name ? -1 : 1));
    }

    function status() {
        const files = list();
        const last = files.length ? files[files.length - 1].at : null;
        return {
            enabled: settings.auto,
            folder: settings.auto ? folder() : null,
            count: files.length,
            lastAt: last,
            nextDueAt: settings.auto ? (last === null ? now() : last + settings.everyDays * DAY_MS) : null,
            everyDays: settings.everyDays,
            keepDays: settings.keepDays,
            error: lastError
        };
    }

    // Deletes backups older than keepDays (and the oldest ones beyond "keep", when set). The newest backup is never
    // deleted, so a stopped service cannot leave you with nothing. Empty day folders are removed.
    function prune() {
        const files = list();
        const cutoff = now() - settings.keepDays * DAY_MS;
        const doomed = new Set();
        files.slice(0, -1).forEach((f) => { if (f.at < cutoff) doomed.add(f.abs); });
        if (settings.keep) files.slice(0, Math.max(0, files.length - settings.keep)).forEach((f) => { if (f !== files[files.length - 1]) doomed.add(f.abs); });
        for (const abs of doomed) {
            try { fs.unlinkSync(abs); } catch (err) { /* stays, harmless */ }
        }
        let entries = [];
        try { entries = fs.readdirSync(folder(), { withFileTypes: true }); } catch (err) { /* none */ }
        for (const entry of entries) {
            if (entry.isDirectory() && DAY_DIR_RE.test(entry.name)) {
                try { fs.rmdirSync(path.join(folder(), entry.name)); } catch (err) { /* not empty: stays */ }
            }
        }
        return doomed.size;
    }

    // Writes one backup now. Returns { name, bytes } or throws. With `password` the file is encrypted with that one
    // (the daily sent backup uses a new random one every time), otherwise with the password from config.json.
    function run(password) {
        const found = backup.collect(dirs());
        if (found.length === 0) throw new Error('nothing to back up was found');
        const data = backup.seal(found.map((f) => ({ path: f.path, data: backup.readEntry(f) })), typeof password === 'string' && password ? password : settings.password, now);
        const dayDir = path.join(folder(), dayFolderName(now(), timeZone()));
        fs.mkdirSync(dayDir, { recursive: true, mode: 0o700 });
        const name = 'vsa-backup-' + stamp(now()) + '.vsabak';
        fs.writeFileSync(path.join(dayDir, name), data, { flag: 'wx', mode: 0o600 });
        prune();
        return { name: path.basename(dayDir) + '/' + name, file: path.join(dayDir, name), bytes: data.length };
    }

    // Called once a minute. Returns { ok:true, name } after a backup, { ok:false, error } after a failed one, null when nothing was due.
    function tick() {
        if (!settings.auto || busy) return null;
        const st = status();
        if (st.nextDueAt > now()) return null;
        busy = true;
        try {
            const done = run();
            lastError = null;
            // read the file back and open it with the password, as `backup-verify` does: a backup that was written but cannot be opened is a failure you want to know about now
            let verified = false;
            try { backup.summarize(backup.open(fs.readFileSync(done.file), settings.password)); verified = true; } catch (err) { log.warn('automatic backup ' + done.name + ' was written but does NOT open with the configured password (' + (err && err.message ? String(err.message).slice(0, 120) : 'unknown') + ').'); }
            log.info('automatic backup written: ' + done.name + ' (' + done.bytes + ' bytes), backups older than ' + settings.keepDays + ' days are deleted.');
            return { ok: true, name: done.name, file: done.file, verified };
        } catch (err) {
            const text = err && err.code === 'EEXIST' ? 'a backup with this minute already exists' : (err && err.message ? err.message : 'unknown error');
            const first = lastError === null;
            lastError = text;
            // the same failure is logged once, not every minute
            if (first) log.warn('automatic backup failed: ' + text);
            return first ? { ok: false, error: text } : null;
        } finally {
            busy = false;
        }
    }

    // Deletes one backup file right after it was sent (only a vsa-backup file inside the backup folder), and its day
    // folder when that is empty now.
    function discard(file) {
        try {
            const abs = path.resolve(String(file));
            const dir = path.dirname(abs);
            const inside = dir === folder() || (path.dirname(dir) === folder() && DAY_DIR_RE.test(path.basename(dir)));
            if (!inside || !NAME_RE.test(path.basename(abs))) return false;
            fs.unlinkSync(abs);
            if (dir !== folder()) { try { fs.rmdirSync(dir); } catch (err) { /* other files inside: stays */ } }
            return true;
        } catch (err) {
            return false;
        }
    }

    return { tick, run, status, list, prune, discard };
}

module.exports = { createAutoBackup, dayFolderName, NAME_RE, DAY_DIR_RE };
