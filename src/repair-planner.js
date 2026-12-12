/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Consistency & repair planner (spec 12.29). It turns what db-check finds into a PLAN, and does nothing else until you say so:
//   1 plan      (default) what is wrong, what the program would do about it, how risky, and what it will NOT touch
//   2 backup    a copy of every file that an action changes (repair-backups/ID/), before anything changes
//   3 apply     only with --apply --yes, service stopped, every step written to the journal first, each result read back
//   4 rollback  if a step or a read-back fails, every earlier step is put back from the backup
// Automatic actions are few and small, and none of them loses data the program does not understand:
//   restore-prev      a damaged JSON file is replaced by NAME.prev if that reads as a JSON object; the damaged file is KEPT as NAME.damaged-TIME
//   trim-tail         a log whose LAST line was cut off by a crash loses only that last partial line; the old file is kept as NAME.damaged-TIME
//   chmod             a state file readable by other users is made private (mode 600); the old mode is recorded
//   remove-stale-temp a temporary file of a cut-off write older than an hour is deleted (it is a half-written copy of a file that still exists)
// Everything else stays MANUAL with a recipe: a damaged file with no usable previous version (restore from a backup), damage in the middle
// of a log, the audit log and the journal (their chain and meaning are checked by their own commands, never edited here), sealed files
// (the program cannot open them), kept copies (.damaged, .prev, .before-restore, .pre-migration), an operation the journal could not undo.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dbIntegrity = require('./db-integrity');
const { writeAtomic, syncDir } = require('./atomic-write');

const CHAINED = new Set(['audit-log.jsonl', 'journal.jsonl']);
const STALE_MS = 60 * 60000;
const nameOf = (s) => String(s).replace(/ \(.*$/, '');
const isPlain = (n) => typeof n === 'string' && n.length > 0 && n.length < 160 && !/[\\/\u0000]/.test(n);

function readsAsObject(file) {
    try { const v = JSON.parse(fs.readFileSync(file, 'utf8') || 'null'); return v !== null && typeof v === 'object' && !Array.isArray(v); } catch (err) { return false; }
}

// -> { dir, items: [{ id, file, kind: 'auto'|'manual', action, problem, will, risk, undo }], counts }
function plan(dir, { now = Date.now } = {}) {
    const r = dbIntegrity.check(dir, { now });
    const items = [];
    if (r.error) return { dir, error: r.error, items, counts: { auto: 0, manual: 0 } };
    const add = (o) => items.push(Object.assign({ id: 'r' + (items.length + 1) }, o));
    for (const d of r.damaged) {
        const file = nameOf(d);
        if (!isPlain(file)) continue;
        if (CHAINED.has(file)) { add({ file, kind: 'manual', action: 'none', problem: d, will: 'nothing: this log has a chain that its own command checks (vsa-idle audit verify / journal)', risk: 'n/a', undo: 'n/a' }); continue; }
        if (file.endsWith('.json') && readsAsObject(path.join(dir, file + '.prev'))) add({ file, kind: 'auto', action: 'restore-prev', problem: d, will: 'put ' + file + '.prev in place of ' + file + '; the damaged file is kept as ' + file + '.damaged-TIME', risk: 'the previous version may be older than the damaged one (changes since it was saved are lost, the damaged file still holds them)', undo: 'the damaged file and a backup copy are kept' });
        else add({ file, kind: 'manual', action: 'none', problem: d, will: 'nothing: no usable previous version. Restore this file from a backup (vsa-idle restore) or look at it by hand; the program does not guess its content', risk: 'n/a', undo: 'n/a' });
    }
    for (const file of r.cutOff) {
        if (CHAINED.has(file)) { add({ file, kind: 'manual', action: 'none', problem: 'last line cut off', will: 'nothing: see vsa-idle audit verify (a cut-off end shows against an anchor)', risk: 'n/a', undo: 'n/a' }); continue; }
        add({ file, kind: 'auto', action: 'trim-tail', problem: 'last line cut off by a crash', will: 'remove only the last partial line of ' + file + '; the whole old file is kept as ' + file + '.damaged-TIME', risk: 'one record that was never completed is dropped', undo: 'the old file is kept' });
    }
    if (process.platform !== 'win32') for (const file of r.loose) {
        let mode = null; try { mode = fs.statSync(path.join(dir, file)).mode & 0o777; } catch (err) { continue; }
        add({ file, kind: 'auto', action: 'chmod', problem: 'mode ' + mode.toString(8) + ' lets other users read it', will: 'chmod 600 ' + file, risk: 'none unless another account on this machine is meant to read it (then it should not be in this folder)', undo: 'mode ' + mode.toString(8) + ' is recorded' });
    }
    for (const file of r.staleTemp) add({ file, kind: 'auto', action: 'remove-stale-temp', problem: 'temporary file of a cut-off write, older than an hour', will: 'delete ' + file + ' (a half-written copy; the real file is untouched)', risk: 'none', undo: 'a backup copy is kept' });
    if (r.leftovers.damaged.length + r.leftovers.prev.length + r.leftovers.before.length) add({ info: true, file: '(kept copies)', kind: 'manual', action: 'none', problem: (r.leftovers.damaged.length + r.leftovers.prev.length + r.leftovers.before.length) + ' kept copy(ies): ' + [].concat(r.leftovers.damaged, r.leftovers.before).slice(0, 4).join(', '), will: 'nothing: they are kept for you; delete them by hand when you no longer need them', risk: 'n/a', undo: 'n/a' });
    if (r.journal.interrupted) add({ file: 'journal.jsonl', kind: 'manual', action: 'none', problem: r.journal.interrupted + ' operation(s) the program could not undo', will: 'nothing: vsa-idle journal open, look at the files, then journal resolve ID NOTE', risk: 'n/a', undo: 'n/a' });
    if (r.sealed) add({ info: true, file: '(sealed files)', kind: 'manual', action: 'none', problem: r.sealed + ' sealed file(s) are not opened by this check', will: 'nothing: whether they open with the key is shown by vsa-idle doctor (Secret files) and vault status', risk: 'n/a', undo: 'n/a' });
    return { dir, items, counts: { auto: items.filter((i) => i.kind === 'auto').length, manual: items.filter((i) => i.kind === 'manual').length } };
}

const journalHandler = {
    completed: (txn) => txn.steps.some((s) => s.name === 'all-done'),
    rollback(txn) {
        let back = 0;
        for (const s of txn.steps.slice().reverse()) {
            const m = s.meta || {};
            if (s.name !== 'act' || !m.file || !m.dir) continue;
            try {
                const target = path.join(m.dir, m.file);
                if (m.backup && fs.existsSync(m.backup)) { writeAtomic(target, fs.readFileSync(m.backup), { mode: m.mode || 0o600 }); back++; }
                if (m.action === 'chmod' && m.mode) { fs.chmodSync(target, m.mode); back++; }
            } catch (err) { return { ok: false, note: 'could not put back ' + String(m.file).slice(0, 60) + ' (' + (err.code || 'error') + ')' }; }
        }
        return { ok: true, note: back + ' step(s) put back from the repair backup' };
    }
};

// ids: restrict to these item ids (default all automatic). Needs a journal and the service stopped (holder).
// -> { ok, applied: [id], reason, rolledBack, backup }
function apply(dir, { journal, holder = null, ids = null, now = () => new Date() } = {}) {
    if (!journal) return { ok: false, applied: [], reason: 'a working transaction journal is required', rolledBack: false };
    const busy = holder ? holder() : null;
    if (busy) return { ok: false, applied: [], reason: 'the service is running (process ' + busy.pid + '); stop it first', rolledBack: false };
    const p = plan(dir);
    if (p.error) return { ok: false, applied: [], reason: p.error, rolledBack: false };
    const todo = p.items.filter((i) => i.kind === 'auto' && (!ids || ids.includes(i.id)));
    if (!todo.length) return { ok: true, applied: [], reason: null, rolledBack: false, backup: null };
    const id = 'rep-' + now().getTime().toString(36) + '-' + crypto.randomBytes(2).toString('hex');
    const backupDir = path.join(dir, 'repair-backups', id);
    const txn = journal.begin('repair', { count: todo.length });
    const done = [];
    const stamp = String(now().getTime());
    try {
        fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
        for (const it of todo) {
            const target = path.join(dir, it.file);
            let mode = 0o600; let backup = null;
            try { mode = fs.statSync(target).mode & 0o777; } catch (err) { /* gone */ }
            if (fs.existsSync(target)) { backup = path.join(backupDir, it.file); fs.copyFileSync(target, backup); try { fs.chmodSync(backup, 0o600); } catch (e) { /* best effort */ } }
            txn.step('act', { dir, file: it.file, action: it.action, backup, mode });
            if (it.action === 'restore-prev') {
                const prev = fs.readFileSync(target + '.prev');
                fs.renameSync(target, target + '.damaged-' + stamp);
                writeAtomic(target, prev, { mode: 0o600 });
                if (!readsAsObject(target)) throw new Error('read-back: ' + it.file + ' does not read after the restore');
            } else if (it.action === 'trim-tail') {
                const text = fs.readFileSync(target, 'utf8');
                const lines = text.split('\n');
                while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
                if (!lines.length) throw new Error(it.file + ' has no lines');
                fs.copyFileSync(target, target + '.damaged-' + stamp);
                lines.pop();
                writeAtomic(target, lines.length ? lines.join('\n') + '\n' : '', { mode: 0o600 });
                for (const l of fs.readFileSync(target, 'utf8').split('\n').filter((x) => x.trim())) JSON.parse(l);
            } else if (it.action === 'chmod') {
                fs.chmodSync(target, 0o600);
                if ((fs.statSync(target).mode & 0o077) !== 0) throw new Error('read-back: ' + it.file + ' is still readable by others');
            } else if (it.action === 'remove-stale-temp') {
                if (Date.now() - fs.statSync(target).mtimeMs <= STALE_MS) continue;
                fs.rmSync(target, { force: true });
            }
            done.push(it.id);
        }
        syncDir(dir);
        txn.step('all-done', {});
        const after = dbIntegrity.check(dir);
        for (const it of todo) if (it.action !== 'remove-stale-temp' && after.damaged.some((d) => nameOf(d) === it.file) && it.action === 'restore-prev') throw new Error('read-back: ' + it.file + ' is still damaged');
        txn.commit();
        return { ok: true, applied: done, reason: null, rolledBack: false, backup: backupDir };
    } catch (err) {
        const res = journalHandler.rollback({ steps: journal.all().find((t) => t.id === txn.id).steps });
        if (res.ok) txn.rolledBack('put back after: ' + String(err.message).slice(0, 100)); else txn.fail('rollback incomplete: ' + res.note);
        return { ok: false, applied: [], reason: String(err.message).slice(0, 200), rolledBack: res.ok, backup: backupDir };
    }
}

module.exports = { plan, apply, journalHandler, CHAINED };
