/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Transactional migration engine and upgrade simulator (spec 12.30). Phases, in this order, and nothing later runs if an earlier one fails:
//   1 validate   the data folder is read (db-check): a damaged file stops the migration, nothing is guessed
//   2 backup     a verified copy of every state file (migration-backups/ID/), kept
//   3 staging    a working copy; the live files are not touched from here until step 6
//   4 trial      the migrations run on the working copy only
//   5 tests      schema (every file still reads), sealed files byte-for-byte unchanged, no new plain token, no path of the working
//                copy inside a file, only declared files removed, nothing larger than a limit, private permissions
//   6 switch     each changed file replaces the live one by an atomic rename; the old one is kept under .pre-migration-ID;
//                every step is written to the journal BEFORE it is done; the format marker is the LAST file switched
//   7 smoke      the live folder is read again and every changed file is compared with the tested copy
//   8 commit     the kept copies are removed (the backup stays); on any failure after step 6 the kept copies are put back
// "simulate" does steps 1, 3, 4, 5 and reports what would change; it needs no backup and writes nothing live.
//
// Scope: regular files at the top level of the data folder (like db-check). It does not migrate sealed content, subfolders, the Vault
// keys or the data of modules.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeAtomic, syncDir } = require('./atomic-write');
const dbIntegrity = require('./db-integrity');

const MARKER = 'data-format.json';
const SEALED = 'vsa-enc1.';
const MAX_TOTAL = 200 * 1024 * 1024;
const MAX_FILE = 50 * 1024 * 1024;
const KEEP_BACKUPS = 3;
const SKIP = new Set(['.service.lock', 'runtime-hardening.json']);
const SECRET_RE = [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/, /\bvsa_[A-Za-z0-9]{20,}/];

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const plainName = (n) => typeof n === 'string' && n.length > 0 && n.length < 120 && !/[\\/\u0000]/.test(n) && n !== '.' && n !== '..' && !n.startsWith('.migrat');

function wanted(name) { return !SKIP.has(name) && !dbIntegrity.leftoverKind(name) && !/^\.service/.test(name); }

function snapshot(dir) {
    const out = new Map();
    let total = 0;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!e.isFile() || !wanted(e.name)) continue;
        const full = path.join(dir, e.name);
        const st = fs.statSync(full);
        if (st.size > MAX_FILE) throw new Error(e.name + ' is larger than ' + MAX_FILE / 1048576 + ' MB; the migration does not copy it');
        total += st.size;
        if (total > MAX_TOTAL) throw new Error('the state files together are larger than ' + MAX_TOTAL / 1048576 + ' MB');
        out.set(e.name, { data: fs.readFileSync(full), mode: st.mode & 0o777 });
    }
    return out;
}

function writeFileNew(file, data, mode) {
    const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, mode);
    try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { fs.chmodSync(file, mode); } catch (err) { /* best effort */ }
}

function rmTree(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (err) { /* best effort */ } }

// The journal handler (operation "migrate"): put the kept files back, remove staged copies.
const journalHandler = {
    completed: (txn) => txn.steps.some((s) => s.name === 'all-switched'),
    rollback(txn) {
        let back = 0;
        for (const s of txn.steps.slice().reverse()) {
            const m = s.meta || {};
            try {
                if (s.name === 'stage' && m.tmp) fs.rmSync(m.tmp, { force: true });
                if (s.name === 'switch' && m.target) {
                    if (m.tmp) fs.rmSync(m.tmp, { force: true });
                    if (m.kept && fs.existsSync(m.kept)) { fs.rmSync(m.target, { force: true }); fs.renameSync(m.kept, m.target); back++; }
                    else if (!m.kept && m.created) { fs.rmSync(m.target, { force: true }); back++; }
                }
            } catch (err) { return { ok: false, note: 'could not put back ' + path.basename(String(m.target || m.tmp || '?')) + ' (' + (err.code || 'error') + ')' }; }
        }
        // the working copy holds copies of the state files: it does not stay behind
        const anyTarget = txn.steps.map((s) => s.meta && s.meta.target).filter(Boolean)[0] || txn.steps.map((s) => s.meta && s.meta.tmp).filter(Boolean)[0];
        if (anyTarget) rmTree(path.join(path.dirname(anyTarget), 'migration-staging'));
        return { ok: true, note: back + ' file(s) put back as they were before the migration' };
    }
};

function createEngine({ dir, migrations, current, journal = null, now = () => new Date(), appVersion = null, holder = null }) {
    if (!dir) throw new Error('dir is required');
    const list = Array.isArray(migrations) ? migrations : [];
    // the chain must be unbroken and end at "current"
    const ids = new Set();
    let at = 1;
    for (const m of list) {
        if (!m || !m.id || ids.has(m.id) || m.from !== at || m.to !== at + 1 || typeof m.migrate !== 'function') throw new Error('The migration list is not a clean chain at ' + (m && m.id));
        ids.add(m.id); at = m.to;
    }
    if (at !== current) throw new Error('The migrations end at format ' + at + ' but the current format is ' + current + '.');

    function readMarker() {
        let text;
        try { text = fs.readFileSync(path.join(dir, MARKER), 'utf8'); } catch (err) { return err.code === 'ENOENT' ? { state: 'absent' } : { state: 'unreadable', reason: err.code || 'error' }; }
        try {
            const m = JSON.parse(text);
            if (!m || !Number.isInteger(m.format) || m.format < 1) return { state: 'unreadable', reason: 'not a format marker' };
            return { state: 'present', format: m.format, appVersion: m.appVersion || null, history: Array.isArray(m.history) ? m.history.slice(-50) : [] };
        } catch (err) { return { state: 'unreadable', reason: 'not valid JSON' }; }
    }
    function markerText(format, prev, extra) {
        const history = ((prev && prev.history) || []).concat(extra ? [extra] : []).slice(-50);
        return JSON.stringify({ format, appVersion, updatedAt: now().toISOString(), history }, null, 1) + '\n';
    }

    // state: current | pending | ahead | unmarked | unreadable
    function status() {
        const m = readMarker();
        const base = { current, marker: m, pending: [] };
        if (m.state === 'unreadable') return Object.assign(base, { state: 'unreadable' });
        const from = m.state === 'absent' ? 1 : m.format;
        if (from > current) return Object.assign(base, { state: 'ahead', dataFormat: from });
        const pending = list.filter((x) => x.from >= from).map((x) => x.id);
        if (m.state === 'absent') return Object.assign(base, { state: pending.length ? 'pending' : 'unmarked', pending, dataFormat: 1 });
        return Object.assign(base, { state: pending.length ? 'pending' : 'current', pending, dataFormat: from });
    }

    // A fresh install or data from before the marker existed, with nothing to migrate: write the marker only.
    function adopt() {
        const s = status();
        if (s.state !== 'unmarked') return { ok: false, reason: 'state is ' + s.state };
        writeAtomic(path.join(dir, MARKER), markerText(current, null, { at: now().toISOString(), note: 'adopted at format ' + current }));
        return { ok: true };
    }

    function makeCtx(work, touched) {
        const full = (n) => { if (!plainName(n)) throw new Error('not a plain file name: ' + String(n).slice(0, 40)); return path.join(work, n); };
        const unsealed = (n) => { const t = fs.readFileSync(full(n), 'utf8'); if (t.trim().startsWith(SEALED)) throw new Error(n + ' is sealed; a migration cannot open it'); return t; };
        return {
            dir: work,
            exists: (n) => fs.existsSync(full(n)),
            list: () => [...fs.readdirSync(work)].filter(wanted),
            readText: (n) => unsealed(n),
            readJson: (n) => JSON.parse(unsealed(n)),
            writeText: (n, t) => { if (fs.existsSync(full(n)) && fs.readFileSync(full(n), 'utf8').trim().startsWith(SEALED)) throw new Error(n + ' is sealed; a migration cannot replace it'); fs.writeFileSync(full(n), String(t), { mode: 0o600 }); touched.add(n); },
            writeJson(n, o) { this.writeText(n, JSON.stringify(o, null, 1) + '\n'); },
            remove: (n) => { fs.rmSync(full(n), { force: true }); touched.add(n); }
        };
    }

    // Steps 1, 3, 4, 5. Returns { ok, phase, reason, plan: { from, to, applied: [ids], added, changed, removed } , staging } (staging removed unless keep).
    function trial({ keep = false } = {}) {
        const s = status();
        const res = { ok: false, phase: null, reason: null, plan: { from: s.dataFormat || null, to: current, applied: [], added: [], changed: [], removed: [] }, staging: null };
        const fail = (phase, reason) => { res.phase = phase; res.reason = reason; return res; };
        if (s.state === 'ahead') return fail('validate', 'The data is format ' + s.dataFormat + ', newer than this program understands (' + current + ').');
        if (s.state === 'unreadable') return fail('validate', 'The format marker cannot be read (' + s.marker.reason + ').');
        const check = dbIntegrity.check(dir);
        if (check.error) return fail('validate', check.error);
        if (check.damaged.length) return fail('validate', 'Damaged state file(s): ' + check.damaged.slice(0, 3).join('; ') + '. Nothing is migrated over damaged data (vsa-idle db-check).');
        let before;
        try { before = snapshot(dir); } catch (err) { return fail('validate', err.message); }
        const root = path.join(dir, 'migration-staging');
        try { for (const f of fs.readdirSync(root)) { const p = path.join(root, f); if (/^mig-[a-f0-9]+$/.test(f) && Date.now() - fs.statSync(p).mtimeMs > 10 * 60000) rmTree(p); } } catch (e) { /* none */ }
        const work = path.join(root, 'mig-' + crypto.randomBytes(5).toString('hex'));
        try {
            fs.mkdirSync(work, { recursive: true, mode: 0o700 });
            for (const [n, f] of before) writeFileNew(path.join(work, n), f.data, f.mode & 0o600 ? f.mode : 0o600);
            res.staging = work;
            const touched = new Set();
            const ctx = makeCtx(work, touched);
            const from = s.dataFormat || 1;
            const removesAllowed = new Set();
            for (const m of list.filter((x) => x.from >= from)) {
                try { m.migrate(ctx); } catch (err) { return fail('trial', m.id + ' failed on the working copy: ' + String(err && err.message).slice(0, 160)); }
                for (const r of m.removes || []) removesAllowed.add(r);
                res.plan.applied.push(m.id);
            }
            // the marker itself is part of the result
            const prev = readMarker();
            fs.writeFileSync(path.join(work, MARKER), markerText(current, prev.state === 'present' ? prev : null, { at: now().toISOString(), from, to: current, applied: res.plan.applied }), { mode: 0o600 });
            // tests
            const after = snapshot(work);
            for (const [n, f] of after) {
                const old = before.get(n);
                if (!old) { res.plan.added.push(n); } else if (sha(old.data) !== sha(f.data)) res.plan.changed.push(n);
            }
            for (const n of before.keys()) if (!after.has(n)) res.plan.removed.push(n);
            const schema = dbIntegrity.check(work);
            if (schema.damaged.length) return fail('tests', 'schema: after the trial these files do not read: ' + schema.damaged.slice(0, 3).join('; '));
            for (const n of res.plan.changed.concat(res.plan.removed)) {
                const old = before.get(n);
                if (old && old.data.toString('utf8').trim().startsWith(SEALED) && n !== MARKER) return fail('tests', 'secrets: sealed file ' + n + ' would change; a migration cannot do that');
            }
            for (const n of res.plan.removed) if (!removesAllowed.has(n)) return fail('tests', 'files: ' + n + ' would be deleted but no migration declares it');
            for (const n of res.plan.changed.concat(res.plan.added)) {
                const text = after.get(n).data.toString('utf8');
                const was = before.has(n) ? before.get(n).data.toString('utf8') : '';
                if (SECRET_RE.some((re) => re.test(text) && !re.test(was))) return fail('tests', 'secrets: ' + n + ' would hold a plain token that it did not hold before');
                if (text.includes(work) || text.includes(root)) return fail('tests', 'paths: ' + n + ' contains the path of the working copy');
                const st = fs.statSync(path.join(work, n));
                if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) return fail('tests', 'permissions: ' + n + ' would not be private');
            }
            res.ok = true; res.phase = 'tests';
            res.before = before; res.after = after;
            return res;
        } catch (err) {
            return fail('trial', String(err && err.message).slice(0, 160));
        } finally {
            if (!keep || !res.ok) { if (res.staging) rmTree(res.staging); res.staging = null; try { fs.rmdirSync(root); } catch (e) { /* not empty or gone */ } }
        }
    }

    function simulate() {
        const r = trial();
        const { before, after, staging, ...rest } = r;
        return Object.assign(rest, { simulated: true, state: status().state });
    }

    function backupNow(before, id) {
        const root = path.join(dir, 'migration-backups');
        const target = path.join(root, id);
        fs.mkdirSync(target, { recursive: true, mode: 0o700 });
        try { fs.chmodSync(root, 0o700); } catch (e) { /* best effort */ }
        for (const [n, f] of before) {
            const out = path.join(target, n);
            writeFileNew(out, f.data, 0o600);
            if (sha(fs.readFileSync(out)) !== sha(f.data)) throw new Error('the backup copy of ' + n + ' does not match');
        }
        syncDir(target);
        return target;
    }
    function pruneBackups() {
        const root = path.join(dir, 'migration-backups');
        try {
            const names = fs.readdirSync(root).filter((n) => /^mig-[a-z0-9-]+$/.test(n)).sort();
            for (const n of names.slice(0, Math.max(0, names.length - KEEP_BACKUPS))) rmTree(path.join(root, n));
        } catch (err) { /* none */ }
    }

    // Steps 1-8. Needs a journal. -> { ok, phase, reason, rolledBack, backup, plan }
    function run() {
        if (!journal) return { ok: false, phase: 'validate', reason: 'a working transaction journal is required', rolledBack: false };
        const busy = holder ? holder() : null;
        if (busy) return { ok: false, phase: 'validate', reason: 'the service is running (process ' + busy.pid + '); stop it first', rolledBack: false };
        const s0 = status();
        if (s0.state === 'current' || s0.state === 'unmarked') return { ok: false, phase: 'validate', reason: 'nothing to migrate (state: ' + s0.state + ')', rolledBack: false };
        const t = trial({ keep: true });
        if (!t.ok) return { ok: false, phase: t.phase, reason: t.reason, rolledBack: false, plan: t.plan };
        const id = 'mig-' + now().getTime().toString(36) + '-' + crypto.randomBytes(2).toString('hex');
        let backup = null; const txn = journal.begin('migrate', { from: t.plan.from, to: t.plan.to });
        const done = []; // { target, kept, created }
        const stamp = process.pid + '-' + now().getTime().toString(36);
        try {
            backup = backupNow(t.before, id);
            txn.step('backup', { dir: backup });
            const order = t.plan.added.concat(t.plan.changed).filter((n) => n !== MARKER).concat([MARKER]);
            const removed = t.plan.removed.slice();
            const prepared = new Map();
            order.forEach((n, i) => {
                const tmp = path.join(dir, n + '.restore-' + stamp + '-' + i);
                txn.step('stage', { tmp });
                writeFileNew(tmp, t.after.get(n).data, 0o600);
                prepared.set(n, tmp);
            });
            const switchOne = (n, tmp) => {
                const target = path.join(dir, n);
                const existed = fs.existsSync(target);
                const kept = existed ? target + '.pre-migration-' + id : null;
                txn.step('switch', { target, tmp, kept, created: !existed });
                if (kept) fs.renameSync(target, kept);
                done.push({ target, kept, created: !existed });
                if (tmp) fs.renameSync(tmp, target);
            };
            for (const n of removed) switchOne(n, null);
            for (const n of order) switchOne(n, prepared.get(n));
            syncDir(dir);
            txn.step('all-switched', {});
            // smoke
            const live = dbIntegrity.check(dir);
            if (live.damaged.length) throw new Error('smoke test: ' + live.damaged.slice(0, 3).join('; '));
            for (const n of t.plan.changed.concat(t.plan.added)) if (sha(fs.readFileSync(path.join(dir, n))) !== sha(t.after.get(n).data)) throw new Error('smoke test: ' + n + ' is not what was tested');
            for (const n of t.plan.removed) if (fs.existsSync(path.join(dir, n))) throw new Error('smoke test: ' + n + ' is still there');
            if (status().state !== 'current') throw new Error('smoke test: the format marker does not say current');
            for (const d of done) if (d.kept) { try { fs.rmSync(d.kept, { force: true }); } catch (e) { /* a leftover shows in db-check */ } }
            txn.commit();
            pruneBackups();
            return { ok: true, phase: 'commit', reason: null, rolledBack: false, backup, plan: t.plan };
        } catch (err) {
            let ok = true;
            for (const d of done.slice().reverse()) {
                try {
                    if (d.kept && fs.existsSync(d.kept)) { fs.rmSync(d.target, { force: true }); fs.renameSync(d.kept, d.target); }
                    else if (d.created) fs.rmSync(d.target, { force: true });
                } catch (e) { ok = false; }
            }
            try { for (const f of fs.readdirSync(dir)) if (f.includes('.restore-' + stamp + '-')) fs.rmSync(path.join(dir, f), { force: true }); } catch (e) { /* ignore */ }
            if (ok) txn.rolledBack('put back after: ' + String(err && err.message).slice(0, 120)); else txn.fail('rollback incomplete: ' + String(err && err.message).slice(0, 120));
            return { ok: false, phase: 'switch', reason: String(err && err.message).slice(0, 200), rolledBack: ok, backup, plan: t.plan };
        } finally {
            if (t.staging) rmTree(t.staging);
            try { fs.rmdirSync(path.join(dir, 'migration-staging')); } catch (e) { /* not empty or gone */ }
        }
    }

    return { status, readMarker, adopt, simulate, run, MARKER };
}

module.exports = { createEngine, journalHandler, MARKER, KEEP_BACKUPS };
