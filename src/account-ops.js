/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Account Operation Safety Engine (spec 12.8). Every operation that changes something about ONE account (setting up Steam Guard, forgetting,
// removing) goes through here, so that two pages, two modules or a schedule cannot work on the same account at the same time.
//
//  - Each operation has an id, a kind, an account (the masked label), a status and a recorded result or reason for refusal.
//  - Conflicts: an operation that would clash with one that is queued or running for the same account is REFUSED at once ("busy: <kind>"),
//    unless the caller says it may wait (wait: true), then it is queued behind it (at most MAX_QUEUE per account, with a wait limit).
//  - Idempotency: the same key (for example the same button pressed twice) while the first is queued, running or finished a moment ago returns
//    THAT operation instead of starting another.
//  - Limits: per account and kind (count per window) and one global budget for operations that talk to the network; a refusal says when to try again.
//  - Retry: only an operation that says it is safe to repeat, only for errors marked retryable, with growing waits and a maximum number of tries.
//  - Unknown outcome: when an operation with side effects ends without a clear answer (timeout, or the program stopped while it ran), it is
//    recorded as "unknown" and is NEVER repeated by the engine. A person has to look at the account and decide.
//  - Quarantine and lockdown are asked before anything starts (isBlocked).
//  - Queued operations can be cancelled; a running one cannot be taken back.
//  - History: the last operations with result, kind and reason in a small file (account-ops.jsonl, mode 600). No password, token, code or login is recorded.
// Nothing here works around a limit of Steam: the limits are ours, and they only make the program do less.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = 'account-ops.jsonl';
const MAX_QUEUE = 5;
const MAX_HISTORY = 200;
const DEDUP_MS = 30000;
const FILE_MAX = 512 * 1024;
const STATUS = Object.freeze({ QUEUED: 'queued', RUNNING: 'running', DONE: 'done', FAILED: 'failed', REFUSED: 'refused', CANCELLED: 'cancelled', UNKNOWN: 'unknown' });

// kinds: destructive ones clash with everything on the account; exclusive ones clash with each other; "read" kinds clash only with destructive ones.
const DESTRUCTIVE = new Set(['forget', 'decommission', 'remove']);
const EXCLUSIVE = new Set(['login', 'twofa.begin', 'twofa.finish']);
const clashes = (a, b) => DESTRUCTIVE.has(a) || DESTRUCTIVE.has(b) || (EXCLUSIVE.has(a) && EXCLUSIVE.has(b)) || a === b;

const clean = (v, n) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

class OperationError extends Error {
    constructor(message, { status = 409, code, op = null, retryAfterMs = 0, unknown = false } = {}) {
        super(message);
        this.status = status; this.code = code; this.op = op; this.retryAfterMs = retryAfterMs; this.unknownOutcome = unknown;
    }
}

function createOperations({ dir = null, now = () => Date.now(), isBlocked = null, limits = {}, budget = { max: 30, windowMs: 60000 }, sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); }), log = null } = {}) {
    const file = dir ? path.join(dir, FILE) : null;
    const ops = new Map();            // id -> op, only queued/running/recent
    const history = [];               // finished, newest last
    const stamps = new Map();         // "account|kind" -> [times]
    const global = [];
    let seq = 0;

    const view = (o) => ({ id: o.id, account: o.account, kind: o.kind, status: o.status, createdAt: o.createdAt, startedAt: o.startedAt, endedAt: o.endedAt, attempts: o.attempts, reason: o.reason, sideEffects: o.sideEffects });

    function persist(o) {
        if (!file) return;
        try {
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
            try { if (fs.statSync(file).size > FILE_MAX) fs.renameSync(file, file + '.1'); } catch (err) { /* no file yet */ }
            fs.appendFileSync(file, JSON.stringify(view(o)) + '\n', { mode: 0o600 });
        } catch (err) { /* the history is information; it never stops an operation */ }
    }

    // On start: an operation whose last line says "running" was cut off by a stop of the program. Its outcome is unknown, and it is never repeated.
    function recover() {
        if (!file) return [];
        let text = '';
        try { text = fs.readFileSync(file, 'utf8'); } catch (err) { return []; }
        const last = new Map();
        for (const line of text.split('\n')) { if (!line.trim()) continue; try { const e = JSON.parse(line); if (e && e.id) last.set(e.id, e); } catch (err) { /* skip */ } }
        const cut = [];
        for (const e of last.values()) {
            if (e.status === STATUS.RUNNING || e.status === STATUS.QUEUED) {
                const o = Object.assign({}, e, e.status === STATUS.RUNNING && e.sideEffects ? { status: STATUS.UNKNOWN, reason: 'the program stopped while this ran; check the account before doing it again' } : { status: STATUS.CANCELLED, reason: 'the program stopped before this started' }, { endedAt: now() });
                persist(o); history.push(o); cut.push(o);
            }
        }
        return cut;
    }
    const recovered = recover();

    function finish(o, status, reason) {
        o.status = status; o.reason = clean(reason, 160); o.endedAt = now();
        persist(o);
        history.push(view(o));
        if (history.length > MAX_HISTORY) history.shift();
        o.finishedAt = o.endedAt;
        setTimeout(() => { if (ops.get(o.id) === o) ops.delete(o.id); }, DEDUP_MS).unref();
    }

    function refuse(o, code, message, opts = {}) {
        finish(o, STATUS.REFUSED, message);
        return new OperationError(message, Object.assign({ code, op: view(o) }, opts));
    }

    function rate(account, kind, t) {
        const lim = limits[kind];
        if (lim) {
            const key = account + '|' + kind;
            const list = (stamps.get(key) || []).filter((x) => t - x < lim.windowMs);
            stamps.set(key, list);
            if (list.length >= lim.max) return Math.max(1, lim.windowMs - (t - list[0]));
        }
        return 0;
    }

    function budgetLeft(t) {
        while (global.length && t - global[0] >= budget.windowMs) global.shift();
        return global.length >= budget.max ? Math.max(1, budget.windowMs - (t - global[0])) : 0;
    }

    // opts: { account, kind, key, fn, sideEffects, network, wait, timeoutMs, retry: { max, baseMs, safe } }
    async function run(opts) {
        const account = clean(opts.account, 64);
        const kind = clean(opts.kind, 40);
        if (!account || !kind || typeof opts.fn !== 'function') throw new TypeError('account, kind and fn are required');
        const key = opts.key ? crypto.createHash('sha256').update(String(opts.key)).digest('hex').slice(0, 16) : null;
        const t = now();
        const o = { id: 'op' + (++seq).toString(36) + '-' + crypto.randomBytes(3).toString('hex'), account, kind, key, status: STATUS.QUEUED, createdAt: t, startedAt: null, endedAt: null, attempts: 0, reason: '', sideEffects: Boolean(opts.sideEffects), cancelled: false };

        // idempotency: the same key on the same account and kind returns the first operation
        if (key) {
            for (const other of ops.values()) {
                if (other.account === account && other.kind === kind && other.key === key && other.status !== STATUS.REFUSED && other.status !== STATUS.CANCELLED && other.status !== STATUS.FAILED && (!other.finishedAt || t - other.finishedAt < DEDUP_MS)) {
                    if (other.promise) return other.promise;
                }
            }
        }
        if (typeof isBlocked === 'function') {
            const why = isBlocked(account, kind);
            if (why) throw refuse(o, why, why === 'quarantine' ? 'This account is in quarantine.' : why === 'lockdown' ? 'Emergency Lockdown is on.' : 'Not allowed now (' + clean(why, 40) + ').', { status: 423 });
        }
        const live = [...ops.values()].filter((x) => x.account === account && (x.status === STATUS.QUEUED || x.status === STATUS.RUNNING));
        const blocking = live.filter((x) => clashes(kind, x.kind));
        if (blocking.length && !opts.wait) throw refuse(o, 'busy', 'Another operation is still running for this account (' + blocking[0].kind + ').', { status: 429 });
        if (live.filter((x) => x.status === STATUS.QUEUED).length >= MAX_QUEUE) throw refuse(o, 'queue-full', 'Too many operations are waiting for this account.', { status: 429 });
        const wait = rate(account, kind, t);
        if (wait) throw refuse(o, 'rate-limit', 'Too often: try again in ' + Math.ceil(wait / 1000) + ' s.', { status: 429, retryAfterMs: wait });
        if (opts.network) { const w = budgetLeft(t); if (w) throw refuse(o, 'budget', 'The request budget is used up: try again in ' + Math.ceil(w / 1000) + ' s.', { status: 429, retryAfterMs: w }); }

        ops.set(o.id, o);
        persist(o);
        o.promise = (async () => {
            // wait behind the operations that clash (first come, first served)
            const ahead = blocking.map((x) => x.promise).filter(Boolean);
            if (ahead.length) {
                const limit = new Promise((resolve) => { const h = setTimeout(() => resolve('late'), opts.waitMs || 60000); if (h.unref) h.unref(); });
                const r = await Promise.race([Promise.allSettled(ahead).then(() => 'ok'), limit]);
                if (o.cancelled) { finish(o, STATUS.CANCELLED, 'cancelled while waiting'); throw new OperationError('Cancelled.', { status: 409, code: 'cancelled', op: view(o) }); }
                if (r === 'late') { finish(o, STATUS.REFUSED, 'waited too long behind another operation'); throw new OperationError('Waited too long behind another operation.', { status: 429, code: 'wait-timeout', op: view(o) }); }
            }
            if (o.cancelled) { finish(o, STATUS.CANCELLED, 'cancelled while waiting'); throw new OperationError('Cancelled.', { status: 409, code: 'cancelled', op: view(o) }); }
            const retry = opts.retry && opts.retry.safe === true ? opts.retry : null;
            const max = retry ? Math.min(Math.max(retry.max || 1, 1), 5) : 1;
            o.status = STATUS.RUNNING; o.startedAt = now(); persist(o);
            (stamps.get(account + '|' + kind) || stamps.set(account + '|' + kind, []).get(account + '|' + kind)).push(now());
            if (opts.network) global.push(now());
            let lastErr = null;
            for (let n = 1; n <= max; n++) {
                o.attempts = n;
                let timer = null;
                try {
                    const work = Promise.resolve().then(() => opts.fn({ id: o.id, attempt: n }));
                    const result = await (opts.timeoutMs ? Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('no answer in time'), { timedOut: true })), opts.timeoutMs); if (timer.unref) timer.unref(); })]) : work);
                    if (timer) clearTimeout(timer);
                    finish(o, STATUS.DONE, 'ok');
                    return result;
                } catch (err) {
                    if (timer) clearTimeout(timer);
                    lastErr = err;
                    const unknown = Boolean(err && (err.timedOut || err.unknownOutcome));
                    if (unknown && o.sideEffects) {
                        finish(o, STATUS.UNKNOWN, 'no clear answer (' + clean(err.message, 80) + '); not repeated: check the account first');
                        throw Object.assign(err, { unknownOutcome: true, op: view(o) });
                    }
                    if (retry && err && err.retryable === true && n < max) { await sleep(Math.min((retry.baseMs || 1000) * Math.pow(2, n - 1), 5 * 60000)); if (o.cancelled) break; continue; }
                    finish(o, STATUS.FAILED, clean(err && err.message, 120) + (n > 1 ? ' (after ' + n + ' tries)' : ''));
                    throw Object.assign(err instanceof Error ? err : new Error(String(err)), { op: view(o) });
                }
            }
            finish(o, STATUS.FAILED, clean(lastErr && lastErr.message, 120));
            throw lastErr;
        })();
        o.promise.catch(() => {});
        return o.promise;
    }

    function cancel(id) {
        const o = ops.get(id);
        if (!o) return { ok: false, reason: 'unknown or finished' };
        if (o.status !== STATUS.QUEUED) return { ok: false, reason: 'it already started; a running operation cannot be taken back' };
        o.cancelled = true;
        return { ok: true };
    }

    const pending = () => [...ops.values()].filter((o) => o.status === STATUS.QUEUED || o.status === STATUS.RUNNING).map(view);
    const recent = (n = 50, account = null) => history.filter((h) => !account || h.account === account).slice(-Math.min(Math.max(n, 1), MAX_HISTORY));
    const needsLook = () => history.filter((h) => h.status === STATUS.UNKNOWN);

    return { run, cancel, pending, recent, needsLook, recovered, file, STATUS };
}

// For the command line: reads the history file of a data folder.
function readHistory(dir, n = 50, account = null) {
    let text = '';
    try { text = fs.readFileSync(path.join(dir, FILE), 'utf8'); } catch (err) { return []; }
    const last = new Map();
    for (const line of text.split('\n')) { if (!line.trim()) continue; try { const e = JSON.parse(line); if (e && e.id) last.set(e.id, e); } catch (err) { /* skip */ } }
    return [...last.values()].filter((e) => !account || e.account === account).slice(-Math.min(Math.max(n, 1), 500));
}

// A person looked at an operation whose outcome was unknown and says what they found. Appends a line; the engine never repeats the operation.
function acknowledge(dir, id, note = '') {
    const found = readHistory(dir, 500).find((e) => e.id === id);
    if (!found) return { ok: false, reason: 'no such operation' };
    if (found.status !== STATUS.UNKNOWN) return { ok: false, reason: 'it is not marked unknown' };
    fs.appendFileSync(path.join(dir, FILE), JSON.stringify(Object.assign({}, found, { status: 'checked', reason: clean('checked by the owner: ' + note, 160), endedAt: Date.now() })) + '\n', { mode: 0o600 });
    return { ok: true };
}

module.exports = { createOperations, readHistory, acknowledge, OperationError, STATUS, DESTRUCTIVE, EXCLUSIVE, clashes, FILE };
