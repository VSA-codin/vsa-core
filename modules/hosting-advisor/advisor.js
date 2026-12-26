/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Hosting Advisor (spec 22.6): what the measurements of THIS machine say about how many accounts it can carry, with a range and the reasons.
// Every number comes from samples taken here (memory of the machine, memory of VSA Core, number of accounts running). Nothing is a promise:
// an estimate is a range, and "not enough data" is an answer. The module never runs a benchmark and never loads the host; it only watches.

const MIN_SAMPLES = 30;
const MIN_DISTINCT = 3;
const DAY = 86400000;
const MB = 1024 * 1024;

const PROFILES = Object.freeze({
    'home-desktop': { title: 'Home Desktop', memoryFraction: 0.4, note: 'a machine you also use for other things: VSA Core keeps to 40 % of memory' },
    'low-resource': { title: 'Low Resource', memoryFraction: 0.6, note: 'a small server (about 1 GB): 60 % of memory, because the system itself needs room' },
    'docker': { title: 'Docker', memoryFraction: 0.8, note: 'a container: 80 % of its memory limit (or of the machine when no limit is set)' },
    'linux-server': { title: 'Linux server', memoryFraction: 0.8, note: 'a server that only runs this: 80 % of memory' }
});

const clean = (n) => (Number.isFinite(n) ? n : null);
const round = (n, d = 1) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);

function quantile(sorted, q) { if (!sorted.length) return null; const i = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1)))); return sorted[i]; }

function cleanSample(s, now) {
    if (!s || typeof s !== 'object') return null;
    const f = (v, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? v : null);
    const out = { t: Number.isFinite(s.t) && s.t > 0 && s.t <= now + 60000 ? s.t : null, memTotal: f(s.memTotal, 1, 2 ** 50), memUsed: f(s.memUsed, 0, 2 ** 50), rss: f(s.rss, 0, 2 ** 50), load1: f(s.load1, 0, 100000), cpuPct: f(s.cpuPct, 0, 100), accounts: Number.isInteger(s.accounts) && s.accounts >= 0 && s.accounts <= 1000 ? s.accounts : null, cores: Number.isInteger(s.cores) && s.cores > 0 && s.cores <= 4096 ? s.cores : null };
    if (out.t === null) return null;
    if (out.memUsed !== null && out.memTotal !== null && out.memUsed > out.memTotal) return null;
    return out;
}

// Simple least squares of rss on accounts. Returns { slope, intercept, slopeLow, slopeHigh } or null when the data cannot tell (too few distinct counts).
function regress(points) {
    const n = points.length; if (n < MIN_SAMPLES) return null;
    if (new Set(points.map((p) => p.x)).size < MIN_DISTINCT) return null;
    const mx = points.reduce((a, p) => a + p.x, 0) / n; const my = points.reduce((a, p) => a + p.y, 0) / n;
    const sxx = points.reduce((a, p) => a + (p.x - mx) ** 2, 0); if (sxx === 0) return null;
    const slope = points.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / sxx; const intercept = my - slope * mx;
    const resid = points.reduce((a, p) => a + (p.y - (intercept + slope * p.x)) ** 2, 0);
    const se = Math.sqrt(resid / Math.max(1, n - 2) / sxx);
    return { slope, intercept, slopeLow: Math.max(0, slope - 1.96 * se), slopeHigh: Math.max(0, slope + 1.96 * se), n };
}

// samples: cleaned samples. options: { containerLimitBytes, now }.
function analyse(samplesIn, { containerLimitBytes = null, now = Date.now(), sinceDays = 14 } = {}) {
    const since = now - sinceDays * DAY;
    const samples = samplesIn.filter((s) => s.t >= since && s.memTotal !== null);
    const base = { sampleCount: samples.length, sinceDays, enough: samples.length >= MIN_SAMPLES, notes: [] };
    if (!base.enough) { base.notes.push('Only ' + samples.length + ' samples (at least ' + MIN_SAMPLES + ' are needed). Let it run for a while; nothing is estimated from less.'); return Object.assign(base, { memory: null, cpu: null, perAccount: null, profiles: [], scenarios: [] }); }
    const memPct = samples.filter((s) => s.memUsed !== null).map((s) => s.memUsed / s.memTotal * 100).sort((a, b) => a - b);
    const loads = samples.filter((s) => s.load1 !== null && s.cores).map((s) => s.load1 / s.cores).sort((a, b) => a - b);
    const cpu = samples.filter((s) => s.cpuPct !== null).map((s) => s.cpuPct).sort((a, b) => a - b);
    const rss = samples.filter((s) => s.rss !== null).map((s) => s.rss).sort((a, b) => a - b);
    const memTotal = samples[samples.length - 1].memTotal;
    const memory = { totalMB: round(memTotal / MB, 0), usedPct: { p50: round(quantile(memPct, 0.5)), p95: round(quantile(memPct, 0.95)), max: round(memPct[memPct.length - 1]) }, vsaRssMB: { p50: round(quantile(rss, 0.5) / MB), p95: round(quantile(rss, 0.95) / MB), max: round(rss[rss.length - 1] / MB) } };
    const cpuInfo = { cpuPct: { p50: round(quantile(cpu, 0.5)), p95: round(quantile(cpu, 0.95)) }, loadPerCore: { p50: round(quantile(loads, 0.5), 2), p95: round(quantile(loads, 0.95), 2) } };

    // memory of VSA Core per account running
    const pts = samples.filter((s) => s.rss !== null && s.accounts !== null && s.accounts > 0).map((s) => ({ x: s.accounts, y: s.rss }));
    let perAccount = null;
    const reg = regress(pts);
    if (reg) perAccount = { method: 'regression', lowMB: round(reg.slopeLow / MB), midMB: round(reg.slope / MB), highMB: round(reg.slopeHigh / MB), baseMB: round(Math.max(0, reg.intercept) / MB), basis: pts.length + ' samples with ' + new Set(pts.map((p) => p.x)).size + ' different account counts' };
    else if (pts.length) {
        const ratios = pts.map((p) => p.y / p.x).sort((a, b) => a - b);
        perAccount = { method: 'upper-bound', lowMB: null, midMB: null, highMB: round(quantile(ratios, 0.95) / MB), baseMB: null, basis: pts.length + ' samples, but the number of accounts barely changed: all of the memory of VSA Core is counted against the accounts, so this is a ceiling, not a measurement' };
        base.notes.push('The number of running accounts did not change enough to separate the cost of one account from the base cost of the program. Only a ceiling is given.');
    } else base.notes.push('No sample had an account running, so the cost of an account is not known.');

    // what else uses memory: the machine's used memory minus VSA Core's own (median)
    const others = samples.filter((s) => s.memUsed !== null && s.rss !== null).map((s) => Math.max(0, s.memUsed - s.rss)).sort((a, b) => a - b);
    const otherBytes = others.length ? quantile(others, 0.95) : null;
    const accountsNow = samples[samples.length - 1].accounts;
    const limit = containerLimitBytes && containerLimitBytes < memTotal ? containerLimitBytes : memTotal;

    const profiles = Object.entries(PROFILES).map(([id, p]) => {
        const budget = limit * p.memoryFraction;
        let maxAccounts = null;
        if (perAccount && otherBytes !== null && perAccount.highMB) {
            const baseB = (perAccount.baseMB || 0) * MB;
            const room = budget - otherBytes - baseB;
            const low = Math.floor(room / (perAccount.highMB * MB));
            const high = perAccount.lowMB ? Math.floor(room / (perAccount.lowMB * MB)) : null;
            maxAccounts = { low: Math.max(0, low), high: high === null ? null : Math.max(0, high) };
        }
        return { id, title: p.title, note: p.note, budgetMB: round(budget / MB, 0), maxAccounts, batchSize: maxAccounts ? { suggested: Math.max(1, Math.min(maxAccounts.low, 10)), reason: 'the low end of the range, at most 10 at a time, so a wrong estimate costs little' } : null };
    });

    const scenarios = [];
    if (perAccount && perAccount.method === 'regression' && otherBytes !== null) {
        const have = accountsNow || 0;
        for (const n of [have, have + 5, have + 10, have + 20].filter((x, i, a) => x > 0 && a.indexOf(x) === i)) {
            const lo = (perAccount.baseMB * MB + n * perAccount.lowMB * MB + otherBytes) / memTotal * 100; const hi = (perAccount.baseMB * MB + n * perAccount.highMB * MB + otherBytes) / memTotal * 100;
            scenarios.push({ accounts: n, memUsedPct: [round(lo), round(hi)], note: n === have ? 'now' : 'if ' + (n - have) + ' more ran at once' });
        }
    }
    base.notes.push('Ranges are 95 % intervals of the measured samples, not guarantees. Other programs on the machine can change the picture at any time. Nothing here promises a number of accounts.');
    return Object.assign(base, { memory, cpu: cpuInfo, perAccount, otherMB: otherBytes === null ? null : round(otherBytes / MB, 0), accountsNow, profiles, scenarios });
}

module.exports = { MIN_SAMPLES, MIN_DISTINCT, PROFILES, cleanSample, regress, analyse, quantile };
