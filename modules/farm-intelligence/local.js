/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Small functions copied from Farm Insights, Account Diary and Resource History on purpose: a module must not read another module's code, so
// that switching one of them off or changing it cannot break this one (spec 21.2: removing one component must not break the others).
// The copies are covered by this module's own tests.

const HOUR = 3600000;
const isValid = (r) => r.e === null && Number.isInteger(r.d) && r.d >= 0 && r.en === true;

// Latest games list at or before `until`, taken from the records that carry one.
function gamesAt(list, until) {
    for (let i = list.length - 1; i >= 0; i--) if (list[i].t <= until && Array.isArray(list[i].g)) return { at: list[i].t, games: list[i].g };
    return null;
}

function gameTable(list, from, now) {
    const latest = gamesAt(list, now);
    const rows = [];
    const seen = new Set();
    if (latest) {
        for (const [appid, drops, hours, playing] of latest.games) { seen.add(appid); rows.push({ appid, dropsRemaining: drops, hours, status: playing ? 'farming' : (drops > 0 ? 'waiting' : 'done'), since: null }); }
    }
    // games that were in an earlier list of the range and are no longer in the latest one: finished (or removed from the list by Steam)
    const earlier = list.filter((r) => Array.isArray(r.g) && r.t >= from && (!latest || r.t < latest.at));
    const finished = new Map();
    for (const r of earlier) for (const [appid, drops] of r.g) if (!seen.has(appid) && drops > 0) finished.set(appid, r.t);
    if (latest) for (const [appid, t] of finished) rows.push({ appid, dropsRemaining: 0, hours: null, status: 'done', since: t });
    return rows.sort((a, b) => (a.status === 'farming' ? 0 : a.status === 'waiting' ? 1 : 2) - (b.status === 'farming' ? 0 : b.status === 'waiting' ? 1 : 2) || b.dropsRemaining - a.dropsRemaining || a.appid - b.appid);
}

// Runs of readings that failed, oldest first (the last `limit` runs). A run ends at the next reading without an error.
function errorHistory(list, limit = 20) {
    const runs = []; let cur = null;
    for (const r of list) {
        if (r.en === true && r.e !== null) { if (!cur) { cur = { from: r.t, to: r.t, count: 0, error: r.e }; runs.push(cur); } cur.to = r.t; cur.count++; cur.error = r.e; }
        else if (r.e === null) cur = null;
    }
    return runs.slice(-limit);
}

const PROBLEM = Object.freeze(['reconnecting', 'blocked', 'needs-login']);
const NEUTRAL = Object.freeze(['queued', 'connecting', 'paused', 'stopped']);
function classOf(status) {
    if (status === 'online') return 'ok';
    if (PROBLEM.includes(status)) return 'problem';
    if (status === 'absent') return 'absent';
    if (status === 'unobserved') return 'unobserved';
    return 'neutral';
}

// Sum of the CPU times of all cores: { busy, total } in ms. Used as the difference of two readings.
function cpuTotals(cpus) {
    let busy = 0; let total = 0;
    for (const c of Array.isArray(cpus) ? cpus : []) {
        const t = c && c.times;
        if (!t) return null;
        const all = t.user + t.nice + t.sys + t.idle + t.irq;
        if (![t.user, t.nice, t.sys, t.idle, t.irq].every(Number.isFinite)) return null;
        busy += all - t.idle; total += all;
    }
    return total > 0 ? { busy, total } : null;
}

// CPU use between two readings, in percent; null when the platform gives nothing or the counters did not advance (never a made-up 0).
function cpuPercent(prev, next) {
    if (!prev || !next) return null;
    const total = next.total - prev.total;
    const busy = next.busy - prev.busy;
    if (!(total > 0) || busy < 0) return null;
    return Math.round(Math.min(100, (busy / total) * 100) * 10) / 10;
}

// One stored sample from node:os (osApi can be a fake in tests). Returns { rec, cpuState }.
function takeSample(osApi, platform, prevCpu, t) {
    const total = osApi.totalmem(); const free = osApi.freemem();
    const memOk = Number.isFinite(total) && total > 0 && Number.isFinite(free) && free >= 0 && free <= total;
    const cpuNow = (() => { try { return cpuTotals(osApi.cpus()); } catch (e) { return null; } })();
    // Windows has no load average (Node returns zeros there): that is "not available", not zero
    let load = null;
    if (platform !== 'win32') { try { const l = osApi.loadavg(); if (Array.isArray(l) && l.every(Number.isFinite)) load = l.map((x) => Math.round(x * 100) / 100); } catch (e) { load = null; } }
    let up = null; try { const u = osApi.uptime(); up = Number.isFinite(u) && u >= 0 ? Math.round(u) : null; } catch (e) { up = null; }
    return {
        rec: { t, mu: memOk ? Math.round(((total - free) / total) * 1000) / 10 : null, mf: memOk ? Math.round(free) : null, l1: load ? load[0] : null, l5: load ? load[1] : null, l15: load ? load[2] : null, cpu: cpuPercent(prevCpu, cpuNow), up },
        cpuState: cpuNow, total: memOk ? total : null
    };
}


module.exports = { HOUR, isValid, gameTable, errorHistory, classOf, takeSample };
