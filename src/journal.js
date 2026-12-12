/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Transaction journal (spec 12.28): for an operation that changes several files, the intention is written to disk BEFORE each step,
// so that after a crash or a power cut the program can see what was started and put things back.
//
//   begin(op, meta) -> txn  (state: running)
//   txn.step(name, meta)    written before the step is done: the step's meta says how to undo it
//   txn.commit() / txn.fail(reason) / txn.rolledBack(note)
//
// Recovery (recover({handlers})) looks at every transaction that never ended. If a handler exists for its operation, its rollback()
// is asked to put the files back; the result is written down. A transaction is NEVER continued forward by itself, and an operation whose
// result cannot be checked is not repeated: it is marked "interrupted" and shown (vsa-idle journal open) until you resolve it.
//
// The journal holds file paths and step names only: no secret, no content. File: journal.jsonl (private, each line flushed).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = 'journal.jsonl';
const MAX_BYTES = 512 * 1024;
const KEEP_ENDED = 150;
const STATES = Object.freeze({ RUNNING: 'running', COMMITTED: 'committed', FAILED: 'failed', ROLLED_BACK: 'rolled-back', INTERRUPTED: 'interrupted', RESOLVED: 'resolved' });
const ENDED = new Set([STATES.COMMITTED, STATES.FAILED, STATES.ROLLED_BACK, STATES.RESOLVED]);

const clean = (v, n) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

function safeMeta(meta) {
    if (!meta || typeof meta !== 'object') return undefined;
    const out = {};
    for (const [k, v] of Object.entries(meta).slice(0, 12)) {
        if (/token|secret|passw|key|cookie|code/i.test(k)) continue;
        if (typeof v === 'string') out[clean(k, 24)] = clean(v, 400);
        else if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[clean(k, 24)] = v;
    }
    return out;
}

function createJournal({ dir, now = Date.now, pid = process.pid } = {}) {
    const file = path.join(dir, FILE);
    const session = crypto.randomBytes(4).toString('hex');

    function append(rec) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT, 0o600);
        try { fs.writeSync(fd, JSON.stringify(Object.assign({ v: 1, at: now() }, rec)) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    }

    function readLines() {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return []; }
        const out = [];
        for (const line of text.split('\n')) {
            if (!line.trim()) continue;
            try { const r = JSON.parse(line); if (r && typeof r === 'object' && typeof r.id === 'string') out.push(r); } catch (e) { /* a cut-off last line is ignored */ }
        }
        return out;
    }

    // all transactions, oldest first: { id, op, meta, state, steps, startedAt, endedAt, reason, pid, session }
    function all() {
        const map = new Map();
        for (const r of readLines()) {
            if (r.ev === 'begin') map.set(r.id, { id: r.id, op: clean(r.op, 40), meta: r.meta || {}, state: STATES.RUNNING, steps: [], startedAt: r.at, endedAt: 0, reason: '', pid: r.pid, session: r.session });
            else {
                const t = map.get(r.id);
                if (!t) continue;
                if (r.ev === 'step') t.steps.push({ name: clean(r.step, 40), meta: r.meta || {}, at: r.at });
                else if (r.ev === 'end' && Object.values(STATES).includes(r.state)) { t.state = r.state; t.endedAt = r.at; t.reason = clean(r.reason, 300); }
            }
        }
        return [...map.values()];
    }

    function begin(op, meta) {
        const id = 'tx-' + now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
        append({ ev: 'begin', id, op: clean(op, 40), meta: safeMeta(meta), pid, session });
        let ended = false;
        const end = (state, reason) => { if (ended) return; ended = true; append({ ev: 'end', id, state, reason: clean(reason, 300) }); };
        return {
            id,
            step(name, stepMeta) { if (ended) throw new Error('The transaction already ended.'); append({ ev: 'step', id, step: clean(name, 40), meta: safeMeta(stepMeta) }); },
            commit() { end(STATES.COMMITTED, ''); },
            fail(reason) { end(STATES.FAILED, reason); },
            rolledBack(note) { end(STATES.ROLLED_BACK, note); }
        };
    }

    // A transaction that never ended, started by an earlier run of the program (another session), is "open".
    // A transaction whose process is still alive (the service doing its work while a CLI looks) is NOT open: it is not touched.
    const alive = (p) => { if (!Number.isInteger(p) || p <= 0) return false; try { process.kill(p, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
    const open = () => all().filter((t) => t.state === STATES.RUNNING && t.session !== session && !alive(t.pid)); // "interrupted" was already handled once: it waits for a person, it is not tried again

    // handlers: { opName: { rollback(txn) -> { ok, note } , completed(txn) -> boolean } }
    //   completed(): true when every step is done and only the closing line is missing; the transaction is then committed, not rolled back.
    // Returns [{ id, op, outcome: 'committed' | 'rolled-back' | 'interrupted', note }].
    function recover({ handlers = {} } = {}) {
        const results = [];
        for (const t of open()) {
            const h = Object.prototype.hasOwnProperty.call(handlers, t.op) ? handlers[t.op] : null;
            let outcome = 'interrupted'; let note = 'no way to undo this operation by itself';
            try {
                if (h && typeof h.completed === 'function' && h.completed(t)) { outcome = 'committed'; note = 'every step was done; only the closing line was missing'; }
                else if (h && typeof h.rollback === 'function') {
                    const r = h.rollback(t) || {};
                    if (r.ok) { outcome = 'rolled-back'; note = clean(r.note || 'put back', 200); } else note = clean(r.note || 'the rollback did not finish', 200);
                }
            } catch (e) { note = 'the rollback failed: ' + clean(e && e.message, 120); }
            const state = outcome === 'committed' ? STATES.COMMITTED : outcome === 'rolled-back' ? STATES.ROLLED_BACK : STATES.INTERRUPTED;
            append({ ev: 'end', id: t.id, state, reason: note });
            results.push({ id: t.id, op: t.op, outcome, note });
        }
        return results;
    }

    // "interrupted" transactions stay in the list until a person has looked: vsa-idle journal resolve ID NOTE
    const needsLook = () => all().filter((t) => t.state === STATES.INTERRUPTED);
    function resolve(id, note) {
        const t = all().find((x) => x.id === String(id));
        if (!t) return { ok: false, reason: 'no such transaction' };
        if (t.state !== STATES.INTERRUPTED) return { ok: false, reason: 'it is not waiting for a look (state: ' + t.state + ')' };
        append({ ev: 'end', id: t.id, state: STATES.RESOLVED, reason: clean(note || 'checked by hand', 300) });
        return { ok: true };
    }

    // keeps the file small: only when nothing is open, the ended ones are cut to the last KEEP_ENDED
    function compact() {
        try { if (fs.statSync(file).size < MAX_BYTES) return false; } catch (e) { return false; }
        const txs = all();
        if (txs.some((t) => !ENDED.has(t.state))) return false;
        const keep = new Set(txs.slice(-KEEP_ENDED).map((t) => t.id));
        const lines = readLines().filter((r) => keep.has(r.id)).map((r) => JSON.stringify(r)).join('\n') + '\n';
        require('./atomic-write').writeAtomic(file, lines);
        return true;
    }

    return { begin, all, open, recover, needsLook, resolve, compact, file, STATES };
}

module.exports = { createJournal, FILE, STATES };
