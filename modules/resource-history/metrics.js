/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Pure functions for host metrics. What is measured: the machine VSA Core runs on (memory, CPU, load, uptime), read with node:os only.
// NOT measured: the memory of the VSA Core process, its disk, other processes. Nothing about users, processes, addresses or environment is read.

const HOUR = 3600000;
const RANGES = Object.freeze({ '1h': { ms: HOUR, buckets: 60 }, '24h': { ms: 24 * HOUR, buckets: 96 }, '7d': { ms: 7 * 24 * HOUR, buckets: 84 }, '30d': { ms: 30 * 24 * HOUR, buckets: 90 } });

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

function average(values) {
    const v = values.filter(Number.isFinite);
    return v.length ? Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10 : null;
}

// Buckets of equal length; an empty bucket is null (no measurement), so a stop of VSA or of the module shows as a gap.
function series(records, { range, now, key }) {
    const spec = RANGES[range];
    if (!spec) throw new Error('unknown range');
    const from = now - spec.ms; const step = spec.ms / spec.buckets;
    const buckets = Array.from({ length: spec.buckets }, () => []);
    for (const r of records) { if (r.t < from || r.t > now) continue; const i = Math.min(spec.buckets - 1, Math.floor((r.t - from) / step)); if (Number.isFinite(r[key])) buckets[i].push(r[key]); }
    return { stamps: buckets.map((_, i) => from + step * (i + 1)), values: buckets.map(average) };
}

// Stretches where a value stayed above a limit: [{ from, to, peak }], newest last.
function breaches(records, { key, limit, range, now, gapMs }) {
    const spec = RANGES[range];
    const out = []; let cur = null; let lastT = null;
    for (const r of records) {
        if (r.t < now - spec.ms || r.t > now) continue;
        const over = Number.isFinite(r[key]) && r[key] > limit;
        const broken = cur && lastT !== null && r.t - lastT > gapMs;
        if (cur && (!over || broken)) { out.push(cur); cur = null; }
        if (over) { if (!cur) cur = { key, from: r.t, to: r.t, peak: r[key], limit }; else { cur.to = r.t; cur.peak = Math.max(cur.peak, r[key]); } }
        lastT = r.t;
    }
    if (cur) out.push(cur);
    return out.slice(-50);
}

// p50, p95 and the highest value of a key over a range (nearest-rank). Descriptive; null when there is no measurement.
function spread(records, { key, range, now }) {
    const spec = RANGES[range];
    const v = records.filter((r) => r.t >= now - spec.ms && r.t <= now && Number.isFinite(r[key])).map((r) => r[key]).sort((a, b) => a - b);
    if (!v.length) return { samples: 0, p50: null, p95: null, max: null };
    const at = (p) => v[Math.min(v.length - 1, Math.max(0, Math.ceil(p * v.length) - 1))];
    return { samples: v.length, p50: at(0.5), p95: at(0.95), max: v[v.length - 1] };
}

// What the program (not the machine) used between two snapshots: CPU in percent of ONE core, from the cumulative CPU milliseconds.
function coreCpuPercent(prev, next) {
    if (!prev || !next) return null;
    const wall = next.at - prev.at;
    const used = (next.cpuUserMs + next.cpuSystemMs) - (prev.cpuUserMs + prev.cpuSystemMs);
    if (!(wall > 0) || !Number.isFinite(used) || used < 0) return null;
    return Math.round((used / wall) * 1000) / 10;
}

module.exports = { spread, coreCpuPercent, takeSample, cpuTotals, cpuPercent, series, breaches, average, RANGES, HOUR };
