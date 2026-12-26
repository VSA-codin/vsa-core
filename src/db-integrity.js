/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Database integrity of the data folder (spec 12.28): reads every state file in the data folder and says which are whole, which are
// damaged, which are sealed (opened only with the key, so only the envelope is looked at), which leftovers of interrupted writes lie
// around, whether the permissions are private, and whether the transaction journal has operations that nobody looked at.
// Read only: nothing is changed, nothing is sent. (cleanLeftovers is the one function that deletes, and only old temporary files.)
//
// What this does NOT do: it does not open sealed files (that needs the key and is done when the program reads them), it does not
// compare content against a schema beyond "is valid JSON", and it looks at the top level of the folder only.

const fs = require('fs');
const path = require('path');

const SEALED_PREFIX = 'vsa-enc1.';
const STALE_MS = 10 * 60000;
const CLEAN_MS = 60 * 60000;
const MAX_FILES = 400;
const MAX_READ = 8 * 1024 * 1024;

const KIND = [
    ['tmp', /\.tmp-\d+$/],
    ['restore', /\.restore-[^/\\]+$/],
    ['damaged', /\.damaged-\d+$/],
    ['prev', /\.prev$/],
    ['before', /\.(before-restore|pre-migration)(-[^/\\]+)?$/]
];
const leftoverKind = (name) => { for (const [k, re] of KIND) if (re.test(name)) return k; return null; };

function check(dir, { now = Date.now } = {}) {
    const out = { dir, files: 0, whole: 0, sealed: 0, damaged: [], cutOff: [], loose: [], leftovers: { tmp: [], restore: [], damaged: [], prev: [], before: [] }, staleTemp: [], journal: { open: 0, interrupted: 0 }, error: null };
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { out.error = err.code === 'ENOENT' ? 'the data folder does not exist yet' : 'cannot read the data folder (' + err.code + ')'; return out; }
    for (const e of entries.slice(0, MAX_FILES)) {
        if (!e.isFile()) continue;
        const full = path.join(dir, e.name);
        let st;
        try { st = fs.statSync(full); } catch (err) { continue; }
        const lk = leftoverKind(e.name);
        if (lk) {
            out.leftovers[lk].push(e.name);
            if ((lk === 'tmp' || lk === 'restore') && now() - st.mtimeMs > STALE_MS) out.staleTemp.push(e.name);
            continue;
        }
        if (process.platform !== 'win32' && (st.mode & 0o077) !== 0 && /\.(json|jsonl|token|key)$|^web-token/.test(e.name)) out.loose.push(e.name);
        const isJson = e.name.endsWith('.json');
        const isLines = e.name.endsWith('.jsonl');
        if (!isJson && !isLines) continue;
        out.files++;
        if (st.size > MAX_READ) { out.damaged.push(e.name + ' (larger than ' + MAX_READ / 1048576 + ' MB, not read)'); continue; }
        let text;
        try { text = fs.readFileSync(full, 'utf8'); } catch (err) { out.damaged.push(e.name + ' (cannot read: ' + err.code + ')'); continue; }
        if (isJson) {
            const t = text.trim();
            if (t.startsWith(SEALED_PREFIX)) { out.sealed++; continue; }
            if (!t) { out.damaged.push(e.name + ' (empty)'); continue; }
            try { JSON.parse(t); out.whole++; } catch (err) { out.damaged.push(e.name + ' (not valid JSON)'); }
        } else {
            const lines = text.split('\n').filter((l) => l.trim());
            let bad = 0; let lastBad = false;
            lines.forEach((l, i) => { try { JSON.parse(l); lastBad = false; } catch (err) { bad++; lastBad = i === lines.length - 1; } });
            if (bad === 0) out.whole++;
            else if (bad === 1 && lastBad) { out.cutOff.push(e.name); out.whole++; } // the last line cut off by a crash: the rest is readable
            else out.damaged.push(e.name + ' (' + bad + ' unreadable line(s))');
        }
    }
    try {
        const j = require('./journal').createJournal({ dir, now });
        out.journal.open = j.open().length;
        out.journal.interrupted = j.needsLook().length;
    } catch (err) { /* no journal yet */ }
    return out;
}

// -> rows for the doctor / CLI: { status: ok|warn|fail, name, detail }
function rows(r) {
    const list = [];
    if (r.error) { list.push({ status: 'warn', name: 'Data files', detail: r.error }); return list; }
    if (r.damaged.length) list.push({ status: 'fail', name: 'Data files', detail: r.damaged.length + ' damaged: ' + r.damaged.slice(0, 5).join('; ') + (r.damaged.length > 5 ? '; ...' : '') + '. The program keeps a damaged file next to it and uses NAME.prev or a backup (vsa-idle restore). A repair plan, nothing changed: vsa-idle db-repair' });
    else list.push({ status: 'ok', name: 'Data files', detail: r.files + ' state files read: ' + r.whole + ' whole, ' + r.sealed + ' sealed (opened only with the key, so only the envelope was looked at)' + (r.cutOff.length ? '; ' + r.cutOff.join(', ') + ' has a last line cut off by a crash (the rest is readable)' : '') });
    if (r.loose.length) list.push({ status: 'warn', name: 'Data file permissions', detail: r.loose.length + ' file(s) readable by other users: ' + r.loose.slice(0, 4).join(', ') });
    if (r.staleTemp.length) list.push({ status: 'warn', name: 'Interrupted writes', detail: r.staleTemp.length + ' temporary file(s) left by a cut-off write: ' + r.staleTemp.slice(0, 4).join(', ') + ' (vsa-idle db-check --clean-old-temp, service stopped)' });
    const kept = r.leftovers.damaged.length + r.leftovers.before.length;
    if (kept) list.push({ status: 'warn', name: 'Kept copies', detail: kept + ' damaged or before-restore copy(ies) are kept for you to look at; delete them by hand when you do not need them' });
    if (r.journal.interrupted) list.push({ status: 'warn', name: 'Transaction journal', detail: r.journal.interrupted + ' operation(s) were cut off and could not be undone by the program: vsa-idle journal open' });
    return list;
}

// Deletes only temporary files of cut-off writes that are older than an hour. Never .damaged, .prev or .before-restore. The caller makes sure the service is stopped.
function cleanLeftovers(dir, { now = Date.now, olderThanMs = CLEAN_MS } = {}) {
    const removed = [];
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { return removed; }
    for (const e of entries.slice(0, MAX_FILES)) {
        if (!e.isFile()) continue;
        const k = leftoverKind(e.name);
        if (k !== 'tmp' && k !== 'restore') continue;
        const full = path.join(dir, e.name);
        try { if (now() - fs.statSync(full).mtimeMs > olderThanMs) { fs.rmSync(full, { force: true }); removed.push(e.name); } } catch (err) { /* leave it */ }
    }
    return removed;
}

module.exports = { check, rows, cleanLeftovers, leftoverKind };
