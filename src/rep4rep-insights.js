/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Rep4Rep Insights (spec 21.8): a READ-ONLY analytical view over the built-in Rep4Rep engine (src/rep4rep.js). It is not a second engine:
// it never posts, never calls the Rep4Rep API, never changes a switch, and it does not touch the limits, the cooldown or the comment filter.
//
// What it keeps: a short history of finished passes in rep4rep-history.json (counts per masked account label, error kinds, duration).
// No Steam IDs, no persona names, no comment text, no task IDs, no key, no cookie.
// What it computes from that and from the engine's own snapshot: queue state, per-account statistics, error groups, uneven distribution,
// a simulation of the next pass, a resource estimate and a plain-language reason why an account is left out.
// NOT known and shown as such: the real number of tasks waiting at Rep4Rep, the daily limit of an account that was never read, CPU/RAM.

const path = require('path');
const fs = require('fs');
const { writeAtomic } = require('./atomic-write');

const FILE = 'rep4rep-history.json';
const MAX_CYCLES = 100;
const MAX_LABELS = 200;
const LABEL_RE = /^[\x20-\x7e]{1,40}$/;
const ERROR_KINDS = Object.freeze(['pass', 'tasks', 'refused', 'failed', 'session']);
const NOT_MEASURED = Object.freeze(['tasksWaitingAtRep4Rep', 'cpu', 'memory', 'dailyLimitOfAnAccountNeverRead']);

const num = (v, max = 1e6) => (Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), max) : 0);
const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : null);

// One finished pass -> the small record we keep. report = the object runPass() returns (the engine's own, with the masked labels).
function summarize(report, { at, durationMs = 0, dryRun = false } = {}) {
    const accounts = [];
    for (const a of (report && Array.isArray(report.accounts) ? report.accounts : []).slice(0, MAX_LABELS)) {
        const label = typeof a.label === 'string' && LABEL_RE.test(a.label) ? a.label : null;
        if (!label) continue;
        accounts.push({
            label, posted: num(a.posted), submitted: num(a.submitted), refused: num(a.refused), failed: num(a.failed),
            skipped: Array.isArray(a.skipped) ? a.skipped.length : 0,
            sessionLost: a.sessionLost === true, tasksError: text(a.tasksError, 80) ? true : false,
            limitReached: a.limitReached === true, registered: a.registered === true,
            limitDaily: Number.isFinite(a.limitDaily) ? num(a.limitDaily, 1000) : null, limitToday: num(a.limitToday, 1000)
        });
    }
    return { t: Number.isFinite(at) ? at : 0, ms: num(durationMs, 86400000), dry: dryRun === true, error: report && report.error ? text(String(report.error), 100) : null, accounts };
}

function sanitizeCycle(c) {
    if (!c || typeof c !== 'object' || !Number.isFinite(c.t)) return null;
    const s = summarize({ accounts: c.accounts, error: c.error }, { at: c.t, durationMs: c.ms, dryRun: c.dry });
    // summarize() reduces skipped to a count and tasksError to a flag; a stored record has them already in that form
    s.accounts = (Array.isArray(c.accounts) ? c.accounts : []).slice(0, MAX_LABELS).filter((a) => a && typeof a.label === 'string' && LABEL_RE.test(a.label)).map((a) => ({
        label: a.label, posted: num(a.posted), submitted: num(a.submitted), refused: num(a.refused), failed: num(a.failed), skipped: num(a.skipped),
        sessionLost: a.sessionLost === true, tasksError: a.tasksError === true, limitReached: a.limitReached === true, registered: a.registered === true,
        limitDaily: Number.isFinite(a.limitDaily) ? num(a.limitDaily, 1000) : null, limitToday: num(a.limitToday, 1000)
    }));
    return s;
}

// ---- pure analysis (no files, no clock except `now` given) ----

function perAccount(cycles) {
    const by = new Map();
    for (const c of cycles) {
        if (c.dry) continue;
        for (const a of c.accounts) {
            const r = by.get(a.label) || { label: a.label, cycles: 0, posted: 0, submitted: 0, refused: 0, failed: 0, skipped: 0, sessionLost: 0, limitReached: 0, tasksErrors: 0, lastPostedAt: null, lastSeenAt: 0 };
            r.cycles++; r.posted += a.posted; r.submitted += a.submitted; r.refused += a.refused; r.failed += a.failed; r.skipped += a.skipped;
            if (a.sessionLost) r.sessionLost++;
            if (a.limitReached) r.limitReached++;
            if (a.tasksError) r.tasksErrors++;
            if (a.posted > 0) r.lastPostedAt = Math.max(r.lastPostedAt || 0, c.t);
            r.lastSeenAt = Math.max(r.lastSeenAt, c.t);
            by.set(a.label, r);
        }
    }
    return Array.from(by.values()).sort((x, y) => y.posted - x.posted || x.label.localeCompare(y.label));
}

function errorGroups(cycles) {
    const g = Object.fromEntries(ERROR_KINDS.map((k) => [k, { kind: k, count: 0, lastAt: null }]));
    const hit = (k, t) => { g[k].count++; g[k].lastAt = Math.max(g[k].lastAt || 0, t); };
    for (const c of cycles) {
        if (c.dry) continue;
        if (c.error) hit('pass', c.t);
        for (const a of c.accounts) {
            if (a.tasksError) hit('tasks', c.t);
            if (a.refused) for (let i = 0; i < a.refused; i++) hit('refused', c.t);
            if (a.failed) for (let i = 0; i < a.failed; i++) hit('failed', c.t);
            if (a.sessionLost) hit('session', c.t);
        }
    }
    return ERROR_KINDS.map((k) => g[k]);
}

// Share of the posted comments per account compared with an even split. Only said when there is enough to say anything:
// at least 3 accounts that took part and at least 10 comments in total. "Uneven" here is a description of the counts, not a verdict:
// the tasks are handed out by Rep4Rep, and an account may be limited by its own cooldown, session or limit.
function distribution(rows) {
    const active = rows.filter((r) => r.cycles > 0);
    const total = active.reduce((n, r) => n + r.posted, 0);
    const enough = active.length >= 3 && total >= 10;
    const fair = active.length ? total / active.length : 0;
    const shares = active.map((r) => ({ label: r.label, posted: r.posted, sharePct: total ? Math.round((r.posted / total) * 100) : 0, vsFair: fair ? Math.round((r.posted / fair) * 100) / 100 : null }));
    const uneven = enough ? shares.filter((s) => s.vsFair >= 2 || s.vsFair <= 0.25).map((s) => ({ label: s.label, vsFair: s.vsFair, direction: s.vsFair >= 2 ? 'much more than an even split' : 'much less than an even split' })) : [];
    return { enough, accounts: active.length, totalPosted: total, fairPerAccount: Math.round(fair * 100) / 100, shares, uneven, note: enough ? null : 'Too little data to judge (needs at least 3 accounts and 10 comments in the history).' };
}

// Why is this account (not) part of the next pass? One plain sentence per reason, in the order the engine checks them.
function explainAccount(acct, ctx) {
    const reasons = [];
    const { snapshot, cooldownMs, now } = ctx;
    if (!snapshot.enabled) reasons.push('The Rep4Rep bot is switched off as a whole.');
    if (!snapshot.hasKey) reasons.push('No Rep4Rep API key is set (set it with: vsa-idle r4r key).');
    if (!acct.signedIn) reasons.push('The account is not signed in (only QR-signed running accounts can take part).');
    if (!acct.enabled) reasons.push('You have not switched Rep4Rep on for this account.');
    if (acct.enabled && acct.signedIn && acct.lastComment && now - acct.lastComment < cooldownMs) {
        const hours = Math.ceil((cooldownMs - (now - acct.lastComment)) / 3600000);
        reasons.push('The account commented less than ' + Math.round(cooldownMs / 3600000) + ' h ago; it is eligible again in about ' + hours + ' h.');
    }
    if (acct.enabled && acct.signedIn && !acct.sessionReady) reasons.push('There is no web session right now; the account renews it by itself and the pass tries again later.');
    return reasons;
}

// What the next pass would do, from the same checks the engine makes. It is a forecast of the checks, not of Rep4Rep's tasks.
function simulate(snapshot, history, { now, cooldownMs, pauseMs, rounds, tasksPerRound, maxFailures, checkEveryMs }) {
    // The engine's snapshot names accounts by persona, the history by masked login, so the two cannot be joined: the newest daily limit read from
    // Rep4Rep (any account) is used as the ceiling, and said so.
    let lastLimit = null;
    for (const c of history) for (const a of c.accounts) if (a.limitDaily !== null && a.limitDaily > 0) lastLimit = a.limitDaily;
    const rows = [];
    let maxComments = 0; let maxRequests = 0;
    const globalBlock = !snapshot.enabled ? 'the bot is off' : (!snapshot.hasKey ? 'no API key' : null);
    for (const a of snapshot.accounts) {
        const reasons = explainAccount(a, { snapshot, cooldownMs, now });
        const cooling = a.lastComment && now - a.lastComment < cooldownMs;
        const eligible = !globalBlock && a.signedIn && a.enabled && !cooling && a.sessionReady;
        const ceiling = Math.min(rounds * tasksPerRound, lastLimit || 10);
        const row = { id: a.id, name: a.name, outcome: eligible ? 'would be tried' : (a.enabled ? 'would be skipped' : 'not part of the pass'), reasons, maxCommentsIfTasksExist: eligible ? ceiling : 0, limitSource: lastLimit ? 'newest daily limit read from Rep4Rep (' + lastLimit + ')' : 'the engine default of 10 (nothing read yet)' };
        if (eligible) { maxComments += ceiling; maxRequests += 1 + rounds + ceiling; }
        rows.push(row);
    }
    if (maxComments > 0) maxRequests += 1; // the profile listing
    return {
        globalBlock, accounts: rows, accountsTried: rows.filter((r) => r.outcome === 'would be tried').length,
        maxComments, maxApiRequests: maxComments ? maxRequests : 0, minMinutesIfAllUsed: Math.round((maxComments * pauseMs) / 6000) / 10,
        stopsAfterFailures: maxFailures, nextCheckInMinutes: Math.round(checkEveryMs / 60000),
        note: 'A ceiling taken from the engine\'s own limits, not a promise: how many tasks Rep4Rep hands out is not known here, and an account stops after ' + maxFailures + ' failures.'
    };
}

function resourceReport(cycles) {
    const real = cycles.filter((c) => !c.dry && c.ms > 0);
    const ms = real.map((c) => c.ms).sort((a, b) => a - b);
    const pick = (p) => (ms.length ? ms[Math.min(ms.length - 1, Math.floor(p * ms.length))] : null);
    return { passesMeasured: real.length, medianSeconds: pick(0.5) === null ? null : Math.round(pick(0.5) / 100) / 10, longestSeconds: ms.length ? Math.round(ms[ms.length - 1] / 100) / 10 : null, notMeasured: NOT_MEASURED.slice(), note: 'Only the wall-clock time of finished passes is recorded (mostly the fixed pause between comments). CPU and memory are not measured.' };
}

function createRep4repInsights({ dir = null, now = Date.now, limits = {} } = {}) {
    const file = dir ? path.join(dir, FILE) : null;
    let cycles = null; let damaged = false;
    const lim = Object.assign({ cooldownMs: 24 * 3600000, pauseMs: 15000, rounds: 4, tasksPerRound: 10, maxFailures: 2, checkEveryMs: 30 * 60000 }, limits);

    function load() {
        if (cycles) return cycles;
        cycles = [];
        if (!file) return cycles;
        let raw; try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { return cycles; }
        try {
            const v = JSON.parse(raw);
            for (const c of (v && Array.isArray(v.cycles) ? v.cycles : []).slice(-MAX_CYCLES)) { const s = sanitizeCycle(c); if (s) cycles.push(s); else damaged = true; }
        } catch (e) { damaged = true; }
        return cycles;
    }
    const save = () => { if (file) writeAtomic(file, JSON.stringify({ version: 1, cycles }) + '\n'); };

    // Called by the engine after every finished pass. Never throws into the pass.
    function record(report, meta = {}) {
        try {
            const list = load();
            if (!report || (!report.error && !(report.accounts && report.accounts.length))) return false;
            list.push(summarize(report, { at: meta.at !== undefined ? meta.at : now(), durationMs: meta.durationMs, dryRun: meta.dryRun }));
            while (list.length > MAX_CYCLES) list.shift();
            save();
            return true;
        } catch (e) { return false; }
    }

    function clear() { cycles = []; damaged = false; if (file) { try { fs.unlinkSync(file); } catch (e) { /* none */ } } }

    // snapshot = rep4rep.snapshot() of the running engine, or null (offline CLI): then only the history is shown.
    function view(snapshot = null) {
        const list = load();
        const t = now();
        const rows = perAccount(list);
        const last = list.filter((c) => !c.dry).slice(-10).reverse().map((c) => ({ at: c.t, seconds: Math.round(c.ms / 100) / 10, error: c.error, accounts: c.accounts.length, posted: c.accounts.reduce((n, a) => n + a.posted, 0), submitted: c.accounts.reduce((n, a) => n + a.submitted, 0), skipped: c.accounts.reduce((n, a) => n + a.skipped, 0) }));
        const out = {
            readOnly: true,
            historyDamaged: damaged,
            cycles: { kept: list.length, shown: last },
            perAccount: rows,
            errors: errorGroups(list),
            distribution: distribution(rows),
            resources: resourceReport(list),
            queue: null, simulation: null, exclusions: [],
            notMeasured: NOT_MEASURED.slice(),
            rules: 'This view reads only. It does not post, does not call Rep4Rep, and does not change any switch, limit or cooldown.'
        };
        if (snapshot && Array.isArray(snapshot.accounts)) {
            out.queue = { botOn: snapshot.enabled === true, hasKey: snapshot.hasKey === true, passRunning: snapshot.running === true, lastRunAt: snapshot.lastRunAt || null, lastError: snapshot.lastError || null, lastPosted: snapshot.lastPosted || 0, accountsOn: snapshot.accountsOn || 0, accountsKnown: snapshot.accounts.length };
            out.simulation = simulate(snapshot, list, Object.assign({ now: t }, lim));
            out.exclusions = snapshot.accounts.map((a) => ({ id: a.id, name: a.name, inNextPass: out.simulation.accounts.find((r) => r.id === a.id).outcome === 'would be tried', reasons: explainAccount(a, { snapshot, cooldownMs: lim.cooldownMs, now: t }) }));
        }
        return out;
    }

    return { record, view, clear, FILE };
}

module.exports = { createRep4repInsights, summarize, perAccount, errorGroups, distribution, explainAccount, simulate, resourceReport, FILE, MAX_CYCLES, NOT_MEASURED };
