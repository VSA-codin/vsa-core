/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Trusted Time & Rollback Protection (spec 12.19). There is NO trusted-time service here and none is wanted: nothing in this file asks a server.
//
//  1. Monotonic clock: monoNow() counts milliseconds that never go back (process.hrtime), so TTLs, timeouts and "how long did it take" are not
//     bent by a changed system clock. Used for the circuit breaker, the broker's request spacing, its cache lifetime and its rate window.
//     Things that are about a real calendar moment (certificate dates, "valid for 207 days", Retry-After dates, audit log times) stay on the wall clock.
//  2. Clock watch: observe() compares how far the wall clock moved with how far the monotonic clock moved. A difference of more than the tolerance
//     is a JUMP (back or forward). It also keeps a high-water mark of the latest wall time ever seen (time-state.json): a clock that is now earlier
//     than that mark is reported as BEHIND. Reported, never "fixed", and nothing security-critical is decided from the wall clock alone.
//  3. Update metadata high-water (update-high-water.json): the newest version this machine has run, with its manifest date. A release OLDER than
//     that is refused as a rollback (an attacker who swaps in an old, vulnerable release), and a manifest far older than the newest one seen is
//     flagged as stale (freeze). It cannot know what exists upstream: it only remembers what THIS machine has seen.
// Limits: whoever controls this machine can edit these files and the clock; they keep an honest machine honest and make accidents and replayed old
// releases visible. The audit log keeps its own numbering and chain (src/audit-log.js), independent of the wall clock.

const fs = require('fs');
const path = require('path');
const { writeAtomic } = require('./atomic-write');

const STATE_FILE = 'time-state.json';
const UPDATE_FILE = 'update-high-water.json';
const TOLERANCE_MS = 120000;
const PERSIST_EVERY_MS = 60000;
const MAX_EVENTS = 20;
const STALE_DAYS = 540;

// the origin of hrtime is arbitrary; one hour is added so "0" can never look like "a very long time ago" to code that starts from zero
const monoNow = () => Number(process.hrtime.bigint() / 1000000n) + 3600000;

function createClock({ dir = null, wall = Date.now, mono = monoNow, toleranceMs = TOLERANCE_MS } = {}) {
    let lastWall = wall(); let lastMono = mono(); let persistedAt = -Infinity;
    const startMono = lastMono;
    function load() {
        if (!dir) return { v: 1, wallHigh: 0, events: [] };
        try { const s = JSON.parse(fs.readFileSync(path.join(dir, STATE_FILE), 'utf8')); return { v: 1, wallHigh: Number.isFinite(s.wallHigh) ? s.wallHigh : 0, events: Array.isArray(s.events) ? s.events.slice(-MAX_EVENTS) : [] }; } catch (err) { return { v: 1, wallHigh: 0, events: [] }; }
    }
    function save(state) { if (dir) { try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); writeAtomic(path.join(dir, STATE_FILE), JSON.stringify(state) + '\n'); } catch (err) { /* best effort */ } } }
    const state = load();

    // -> { events: [{kind: 'jump-back'|'jump-forward'|'behind-high-water', seconds, at}] } (empty when nothing is wrong)
    function observe() {
        const w = wall(); const m = mono(); const events = [];
        const drift = (w - lastWall) - (m - lastMono);
        if (Math.abs(drift) > toleranceMs) events.push({ kind: drift < 0 ? 'jump-back' : 'jump-forward', seconds: Math.round(Math.abs(drift) / 1000), at: new Date(w).toISOString() });
        if (state.wallHigh && w < state.wallHigh - toleranceMs && !events.some((e) => e.kind === 'jump-back')) events.push({ kind: 'behind-high-water', seconds: Math.round((state.wallHigh - w) / 1000), at: new Date(w).toISOString() });
        lastWall = w; lastMono = m;
        let dirty = false;
        if (w > state.wallHigh) { state.wallHigh = w; dirty = true; }
        if (events.length) { state.events = state.events.concat(events).slice(-MAX_EVENTS); dirty = true; }
        if (dirty && (events.length || m - persistedAt >= PERSIST_EVERY_MS)) { save(state); persistedAt = m; }
        return { events };
    }
    return {
        mono, wall, observe,
        elapsedMs: (since) => mono() - since,
        uptimeMs: () => mono() - startMono,
        // a lifetime that is not bent by the system clock: const d = clock.deadline(5000); d.expired()
        deadline: (ms) => { const end = mono() + ms; return { expired: () => mono() >= end, remainingMs: () => Math.max(0, end - mono()) }; },
        status: () => ({ wallNow: new Date(wall()).toISOString(), wallHigh: state.wallHigh ? new Date(state.wallHigh).toISOString() : null, behindMs: state.wallHigh && wall() < state.wallHigh ? state.wallHigh - wall() : 0, events: state.events.slice(), toleranceSeconds: toleranceMs / 1000 })
    };
}

// ---- update metadata: rollback and freeze ----
const verOf = (v) => { const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v)); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
function cmpVer(a, b) { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; }

function readHighWater(dir) {
    try { const s = JSON.parse(fs.readFileSync(path.join(dir, UPDATE_FILE), 'utf8')); return verOf(s.version) && typeof s.createdAt === 'string' ? { version: s.version, createdAt: s.createdAt, notedAt: s.notedAt || null } : null; } catch (err) { return null; }
}

// Remembers the newest version seen RUNNING (called at start and by doctor with the installed manifest). Never lowers the mark.
function noteRunning(dir, { version, createdAt }, now = () => new Date()) {
    const v = verOf(version); if (!v || !Number.isFinite(Date.parse(createdAt))) return { changed: false };
    const cur = readHighWater(dir);
    if (cur && cmpVer(v, verOf(cur.version)) <= 0) return { changed: false };
    try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); writeAtomic(path.join(dir, UPDATE_FILE), JSON.stringify({ v: 1, version, createdAt, notedAt: now().toISOString() }) + '\n'); return { changed: true }; } catch (err) { return { changed: false }; }
}

// -> { status: 'pass'|'fail'|'unverified', detail }.
function checkRelease(dir, { version, createdAt }, { allowDowngrade = false, wall = Date.now } = {}) {
    const rel = verOf(version);
    if (!rel) return { status: 'unverified', detail: 'the release version is not plain x.y.z, so the rollback check cannot compare it' };
    const hw = readHighWater(dir);
    if (!hw) return { status: 'unverified', detail: 'no earlier run of this program was recorded here yet, so there is nothing to compare the release with (the mark starts at the first start of a version that has this feature)' };
    if (cmpVer(rel, verOf(hw.version)) < 0) return { status: allowDowngrade ? 'unverified' : 'fail', detail: 'this release (' + version + ') is older than ' + hw.version + ', which already ran on this machine: that is a rollback to an older release' + (allowDowngrade ? '; you asked for it with --allow-downgrade' : '; refused') };
    const made = Date.parse(createdAt); const best = Date.parse(hw.createdAt);
    if (Number.isFinite(made) && Number.isFinite(best) && cmpVer(rel, verOf(hw.version)) === 0 && made < best - 86400000) return { status: 'unverified', detail: 'same version number as the newest seen (' + hw.version + ') but its manifest is older than that copy: not a normal rebuild' };
    if (Number.isFinite(made)) {
        const clockBehind = wall() < Date.parse(hw.notedAt || hw.createdAt) - TOLERANCE_MS;
        const ageDays = (wall() - made) / 86400000;
        if (clockBehind) return { status: 'unverified', detail: 'the system clock is earlier than a time already recorded, so the age of the release cannot be judged' };
        if (ageDays > STALE_DAYS) return { status: 'unverified', detail: 'the manifest is ' + Math.round(ageDays) + ' days old (more than ' + STALE_DAYS + '): an old copy may have been served instead of a current one (freeze); compare with the release channel you trust' };
    }
    return { status: 'pass', detail: 'not older than ' + hw.version + ' (the newest that ran here) and not stale' };
}

module.exports = { monoNow, createClock, readHighWater, noteRunning, checkRelease, STATE_FILE, UPDATE_FILE, TOLERANCE_MS, STALE_DAYS };
