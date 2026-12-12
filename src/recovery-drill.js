/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Recovery Drill (spec 12.32): proves that a backup can really be brought back, without touching the live data.
// Steps: open the file with its password (integrity + decryption) -> plan -> restore into a NEW private temporary folder (the same code as
// `restore`, so sealing with this machine's keys is exercised too) -> read every restored file back, check it is whole and that JSON files parse
// -> delete the temporary folder. The live data folder is never a target; a target that is inside it is refused.
// The result (no password, no file contents, no names of accounts) is kept in "recovery-drill.json" so that doctor can say when the last
// drill was and whether it passed. A drill proves that THIS backup file restores on THIS machine's software; it does not prove that a new
// machine will have the same keys, nor that the accounts will log in again.

const fs = require('fs');
const os = require('os');
const path = require('path');
const backup = require('./backup');
const { writeAtomic } = require('./atomic-write');

const FILE = 'recovery-drill.json';
const MAX_HISTORY = 10;
const DUE_DAYS = 35;
const DAY = 86400000;

function step(steps, name, status, detail) { steps.push({ name, status, detail: detail || '' }); return status === 'ok'; }
const inside = (child, parent) => { const r = path.relative(path.resolve(parent), path.resolve(child)); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

// buffer: the backup file. liveDirs: folders that must never be touched. -> { ok, at, steps, files, bytes, backupCreatedAt, backupAgeDays }
function run({ buffer, password, liveDirs = [], now = () => new Date(), tmpRoot = os.tmpdir(), hook = null }) {
    const steps = [];
    const res = { ok: false, at: now().toISOString(), steps, files: 0, bytes: 0, backupCreatedAt: null, backupAgeDays: null, format: null };
    let opened;
    try { opened = backup.open(buffer, password); } catch (err) { step(steps, 'open', 'fail', err.message); return res; }
    const info = backup.summarize(opened);
    res.files = info.count; res.bytes = info.bytes; res.backupCreatedAt = info.createdAt || null; res.format = info.version;
    const made = info.createdAt ? Date.parse(info.createdAt) : NaN;
    if (Number.isFinite(made)) res.backupAgeDays = Math.max(0, Math.floor((now().getTime() - made) / DAY));
    step(steps, 'open', 'ok', 'opens with this password; format ' + info.version + (info.version >= 2 ? ' (per-file checksums verified)' : ' (older format: no per-file checksums)'));
    if (info.count === 0) { step(steps, 'content', 'fail', 'the backup holds no files'); return res; }

    let root = null;
    try {
        root = fs.mkdtempSync(path.join(tmpRoot, 'vsa-drill-'));
        try { fs.chmodSync(root, 0o700); } catch (err) { /* best effort */ }
        if (liveDirs.some((d) => d && (inside(root, d) || inside(d, root)))) { step(steps, 'target', 'fail', 'the temporary folder overlaps live data; nothing was restored'); return res; }
        const dirs = { vsa: path.join(root, 'vsa'), r4rConfig: path.join(root, 'r4r-config'), r4rApp: path.join(root, 'r4r-app'), r4rControl: path.join(root, 'r4r-control') };
        let planned;
        try { planned = backup.plan(opened.files, dirs); } catch (err) { step(steps, 'plan', 'fail', err.message); return res; }
        step(steps, 'plan', 'ok', planned.length + ' file(s) planned into a private temporary folder');
        if (hook) hook('planned', root);
        try { backup.apply(opened.files, planned, null, null); } catch (err) { step(steps, 'restore', 'fail', err.message); return res; }
        step(steps, 'restore', 'ok', 'all files written (secrets sealed again with this machine\'s keys)');

        const bad = [];
        for (const p of planned) {
            let st; try { st = fs.lstatSync(p.target); } catch (err) { bad.push(p.path + ': missing'); continue; }
            if (!st.isFile()) { bad.push(p.path + ': not a regular file'); continue; }
            if (st.size === 0 && p.size > 0) { bad.push(p.path + ': empty'); continue; }
            if (/\.json$/i.test(p.path)) {
                // A secret file is written sealed (the restore seals it with this machine's keys), so it is not JSON until it is opened: open it, then parse.
                const kind = backup.secretKind(p.path);
                try {
                    let text = fs.readFileSync(p.target, 'utf8');
                    if (kind && kind.type === 'file') {
                        const vault = require('./vault').getVault();
                        if (vault.isSealed(text.trim())) {
                            try { text = vault.open(kind.domain, kind.aad, text.trim()); } catch (err) { bad.push(p.path + ': sealed, but does not open with this machine\'s keys'); continue; }
                        }
                    }
                    JSON.parse(text);
                } catch (err) { bad.push(p.path + ': not valid JSON'); }
            }
        }
        if (!step(steps, 'readback', bad.length ? 'fail' : 'ok', bad.length ? bad.slice(0, 5).join('; ') + (bad.length > 5 ? ' (+' + (bad.length - 5) + ')' : '') : 'every file read back whole; JSON files parse')) return res;
        res.ok = true;
    } catch (err) {
        step(steps, 'drill', 'fail', 'the drill could not run (' + (err && err.code ? err.code : 'error') + ')');
    } finally {
        if (root) {
            try { fs.rmSync(root, { recursive: true, force: true }); } catch (err) { /* checked below */ }
            const gone = !fs.existsSync(root);
            step(steps, 'cleanup', gone ? 'ok' : 'fail', gone ? 'temporary folder deleted' : 'the temporary folder could not be deleted: ' + root);
            if (!gone) res.ok = false;
        }
    }
    return res;
}

function readState(dir) {
    try { const s = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')); return s && Array.isArray(s.history) ? s : { history: [] }; } catch (err) { return { history: [] }; }
}

// Keeps only what is safe to keep: no password, no file names from the backup, no account data.
function record(dir, r) {
    const s = readState(dir);
    const e = { at: r.at, ok: !!r.ok, files: r.files, bytes: r.bytes, backupCreatedAt: r.backupCreatedAt, backupAgeDays: r.backupAgeDays, format: r.format, failed: r.steps.filter((x) => x.status !== 'ok').map((x) => x.name) };
    s.history = [...s.history, e].slice(-MAX_HISTORY);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeAtomic(path.join(dir, FILE), JSON.stringify(s, null, 2) + '\n');
    return e;
}

// -> { state: 'never'|'ok'|'due'|'failed', last, daysSince, backupAgeDays }
function status(dir, now = () => new Date(), dueDays = DUE_DAYS) {
    const s = readState(dir);
    const last = s.history[s.history.length - 1] || null;
    if (!last) return { state: 'never', last: null };
    const at = Date.parse(last.at);
    const daysSince = Number.isFinite(at) ? Math.floor((now().getTime() - at) / DAY) : null;
    if (!last.ok) return { state: 'failed', last, daysSince };
    if (daysSince === null || daysSince > dueDays) return { state: 'due', last, daysSince };
    return { state: 'ok', last, daysSince };
}

module.exports = { run, record, status, readState, FILE, DUE_DAYS };
