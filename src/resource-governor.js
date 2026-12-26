/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Resource Fair Scheduler, the part that decides "may NEW work start now?" (spec 12.34). It reads the load of this machine
// (src/sysmon.js: memory, load average, free disk; local reads only) and, when the machine is under pressure, tells the callers to
// hold NEW work (the next account to sign in, a module start, a broker request). It never stops or kills anything that already runs:
// a running account keeps going, and the state is not touched. When the pressure is gone for good (a lower threshold than the one
// that paused, so it does not flap), new work is allowed again.
//
// Profiles: conservative (small machine, slow and gentle), balanced (default), performance (large machine). The choice is kept in
// resources.json (private file). A damaged or unknown value means "balanced". The limits are decisions of this program, not of the
// operating system: they do not cap what a module's process may use (that is the sandbox's job, see docs/FAIL-SAFE.md).

const fs = require('fs');
const path = require('path');
const { readSystem, diskIsLow } = require('./sysmon');

const FILE = 'resources.json';
const DEFAULT_PROFILE = 'balanced';

// startGapMs: pause between two account sign-ins. brokerPerMinute: requests to the outside world through the Network Broker.
// memPause/memResume: used memory in percent (the operating system's "available" figure where it gives one).
// loadPause/loadResume: 1-minute load average per CPU core.
const PROFILES = Object.freeze({
    conservative: Object.freeze({ startGapMs: 5000, memPause: 80, memResume: 70, loadPause: 1.5, loadResume: 1.0, brokerPerMinute: 10, maxModulesStartingAtOnce: 1 }),
    balanced: Object.freeze({ startGapMs: 2000, memPause: 88, memResume: 80, loadPause: 2.5, loadResume: 1.8, brokerPerMinute: 20, maxModulesStartingAtOnce: 2 }),
    performance: Object.freeze({ startGapMs: 1000, memPause: 93, memResume: 86, loadPause: 4.0, loadResume: 3.0, brokerPerMinute: 40, maxModulesStartingAtOnce: 4 })
});

const SAMPLE_MAX_AGE_MS = 15000;

function createGovernor({ dir = null, read = null, now = Date.now, log = null } = {}) {
    const file = dir ? path.join(dir, FILE) : null;
    const reader = read || (() => readSystem(dir || process.cwd()));
    let profile = DEFAULT_PROFILE;
    let profileNote = 'default';
    let paused = false;
    let sink = null;
    let reason = '';
    let pausedSince = 0;
    let pauseCount = 0;
    let last = null;
    let lastAt = 0;

    let fileStamp = '';
    function load() {
        if (!file) return;
        let text;
        try { const st = fs.statSync(file); fileStamp = st.mtimeMs + ':' + st.size; text = fs.readFileSync(file, 'utf8'); } catch (e) { return; }
        try {
            const j = JSON.parse(text);
            if (j && typeof j.profile === 'string' && Object.prototype.hasOwnProperty.call(PROFILES, j.profile)) { profile = j.profile; profileNote = 'saved'; return; }
            profileNote = 'unknown value in ' + FILE + ', using ' + DEFAULT_PROFILE;
        } catch (e) { profileNote = FILE + ' is damaged, using ' + DEFAULT_PROFILE; }
    }
    load();

    function setProfile(name) {
        if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(PROFILES, name)) throw Object.assign(new Error('Unknown profile. Use: ' + Object.keys(PROFILES).join(', ') + '.'), { status: 400 });
        if (file) {
            require('./atomic-write').writeAtomic(file, JSON.stringify({ v: 1, profile: name, at: new Date(now()).toISOString() }) + '\n');
        }
        profile = name; profileNote = 'saved';
        try { const st = fs.statSync(file); fileStamp = st.mtimeMs + ':' + st.size; } catch (e) { /* no file */ }
        last = null; // judge again with the new thresholds
        return name;
    }

    // Looks at the machine and updates paused / not paused, with a lower threshold for resuming than for pausing.
    function sample() {
        if (file) { try { const st = fs.statSync(file); if (st.mtimeMs + ':' + st.size !== fileStamp) load(); } catch (e) { /* no file: keep the current profile */ } }
        let sys;
        try { sys = reader(); } catch (e) { sys = null; }
        const p = PROFILES[profile];
        lastAt = now();
        last = sys;
        if (!sys) return state(); // unreadable: change nothing, never pause because of a read error
        const memUsed = sys.memory && Number.isFinite(sys.memory.usedPercent) ? sys.memory.usedPercent : null;
        const loadPerCpu = Array.isArray(sys.load) && sys.cpus > 0 ? sys.load[0] / sys.cpus : null;
        const diskLow = diskIsLow(sys);
        let why = ''; let metric = '';
        if (!paused) {
            if (memUsed !== null && memUsed >= p.memPause) { why = 'memory is ' + memUsed + '% used (limit ' + p.memPause + '%)'; metric = 'memory'; }
            else if (loadPerCpu !== null && loadPerCpu >= p.loadPause) { why = 'load is ' + loadPerCpu.toFixed(2) + ' per core (limit ' + p.loadPause + ')'; metric = 'load'; }
            else if (diskLow) { why = 'the disk is almost full'; metric = 'disk'; }
            if (why) { paused = true; reason = why; pausedSince = now(); pauseCount++; if (log && log.warn) log.warn('resources: new work is held: ' + why + '. What already runs is not touched.'); if (sink) { try { sink({ metric, level: 'pause' }); } catch (e) { /* the sink must never stop the governor */ } } }
        } else {
            const memOk = memUsed === null || memUsed <= p.memResume;
            const loadOk = loadPerCpu === null || loadPerCpu <= p.loadResume;
            if (memOk && loadOk && !diskLow) {
                paused = false; reason = '';
                if (log && log.info) log.info('resources: pressure is gone, new work may start again.');
            }
        }
        return state();
    }

    function state() {
        const p = PROFILES[profile];
        return { profile, profileNote, limits: p, paused, reason, pausedSince: paused ? pausedSince : 0, pauseCount, sampledAt: lastAt, system: last };
    }

    // kind: 'start' (an account signs in), 'module' (a module process starts), 'network' (a broker request). Only the answer is given;
    // the caller decides how to wait. retryInMs is a hint, never a promise.
    function allow(kind) {
        if (!last || now() - lastAt > SAMPLE_MAX_AGE_MS) sample();
        if (!paused) return { ok: true };
        return { ok: false, reason, retryInMs: 15000, kind: String(kind || 'work') };
    }

    return { setEventSink: (fn) => { sink = typeof fn === 'function' ? fn : null; }, setProfile, sample, allow, status: () => { if (!last || now() - lastAt > SAMPLE_MAX_AGE_MS) sample(); return state(); }, profile: () => profile, limits: () => PROFILES[profile] };
}

module.exports = { createGovernor, PROFILES, DEFAULT_PROFILE, FILE };
