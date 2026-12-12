/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Resource History: memory, CPU, load and uptime of THE MACHINE that runs VSA Core, sampled with node:os and kept in a small local file.
// It does not measure the memory of VSA Core itself (the process of this module would not tell the truth about it), the disk, processes or users.
// No network, no capability. stop() ends the timer.

const os = require('os');
const path = require('path');
const { readJson, writeJson, createJsonl } = require('../_shared/store');
const metrics = require('./metrics');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const THRESHOLD_KEYS = Object.freeze(['memUsedPct', 'cpuPct', 'load1', 'diskUsedPct', 'coreRssMB']);
const DEFAULTS = Object.freeze({ enabled: true, sampleSeconds: 60, retentionDays: 7, thresholds: Object.freeze({ memUsedPct: null, cpuPct: null, load1: null, diskUsedPct: null, coreRssMB: null }) });

function cleanSettings(input, base = DEFAULTS) {
    const s = input && typeof input === 'object' ? input : {};
    const out = { enabled: base.enabled, sampleSeconds: base.sampleSeconds, retentionDays: base.retentionDays, thresholds: Object.assign({}, base.thresholds) };
    if (s.enabled !== undefined) { if (typeof s.enabled !== 'boolean') throw httpError(400, '"enabled" must be true or false.'); out.enabled = s.enabled; }
    if (s.sampleSeconds !== undefined) { if (!Number.isInteger(s.sampleSeconds) || s.sampleSeconds < 30 || s.sampleSeconds > 600) throw httpError(400, 'The interval must be a whole number of seconds from 30 to 600.'); out.sampleSeconds = s.sampleSeconds; }
    if (s.retentionDays !== undefined) { if (!Number.isInteger(s.retentionDays) || s.retentionDays < 7 || s.retentionDays > 30) throw httpError(400, 'Retention must be a whole number of days from 7 to 30.'); out.retentionDays = s.retentionDays; }
    if (s.thresholds !== undefined) {
        const t = s.thresholds;
        if (!t || typeof t !== 'object' || Array.isArray(t) || Object.keys(t).some((k) => !THRESHOLD_KEYS.includes(k))) throw httpError(400, 'Thresholds may only be ' + THRESHOLD_KEYS.join(', ') + '.');
        for (const k of Object.keys(t)) {
            if (t[k] === null) { out.thresholds[k] = null; continue; }
            const max = k === 'load1' ? 1000 : (k === 'coreRssMB' ? 1048576 : 100);
            if (typeof t[k] !== 'number' || !Number.isFinite(t[k]) || t[k] <= 0 || t[k] > max) throw httpError(400, 'Threshold ' + k + ' must be a number from 0 (exclusive) to ' + max + ', or null to switch it off.');
            out.thresholds[k] = t[k];
        }
    }
    return out;
}

function create({ options = {}, moduleData = null, resourceRead = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const osApi = deps.os || os;
    const platform = deps.platform || process.platform;
    const now = deps.now || Date.now;
    const settingsFile = path.join(moduleData, 'settings.json');
    const loaded = readJson(settingsFile, {});
    // First run: the numbers from the owner's config.json options (if valid). After the page saves its settings, the saved file wins.
    const fromOptions = {};
    if (options.sampleSeconds !== undefined) fromOptions.sampleSeconds = options.sampleSeconds;
    if (options.retentionDays !== undefined) fromOptions.retentionDays = options.retentionDays;
    let settings;
    try { settings = cleanSettings(loaded.value && Object.keys(loaded.value).length ? loaded.value : fromOptions); } catch (e) { settings = cleanSettings({}); }
    let log = null; let records = null; let damaged = false;
    let prevCpu = null; let lastSampleAt = null; let totalMem = null; let timer = null; let firstTimer = null;

    const open = () => createJsonl(path.join(moduleData, 'samples.jsonl'), { maxBytes: 8 * 1024 * 1024, retentionMs: settings.retentionDays * 24 * metrics.HOUR, now });
    function load() {
        if (records) return;
        log = open();
        const r = log.readAll();
        records = r.records.sort((a, b) => a.t - b.t);
        damaged = r.skipped > 0 || Boolean(r.tooLarge);
    }

    // extra: the answer of resourceRead.snapshot() (this program and the data disk), or null when the capability is not granted or failed.
    let prevCore = null; let profile = null;
    function sample(extra = null) {
        load();
        const t = now();
        const { rec, cpuState, total } = metrics.takeSample(osApi, platform, prevCpu, t);
        if (extra && extra.process) {
            const core = { at: t, cpuUserMs: extra.process.cpuUserMs, cpuSystemMs: extra.process.cpuSystemMs };
            if (Number.isFinite(extra.process.rssBytes)) rec.rs = Math.round(extra.process.rssBytes / 104857.6) / 10;     // MB, program memory
            const cc = prevCore && t - prevCore.at <= 3 * settings.sampleSeconds * 1000 ? metrics.coreCpuPercent(prevCore, core) : null;
            if (cc !== null) rec.cc = cc;                                                                              // % of one core
            prevCore = core;
            const d = extra.disk;
            if (d && Number.isFinite(d.totalBytes) && d.totalBytes > 0 && Number.isFinite(d.freeBytes)) { rec.du = Math.round(((d.totalBytes - d.freeBytes) / d.totalBytes) * 1000) / 10; rec.df = Math.round(d.freeBytes / 1048576); }
            const c = extra.container;
            if (c && c.present && Number.isFinite(c.memoryCurrentBytes)) rec.cm = Math.round(c.memoryCurrentBytes / 104857.6) / 10;
        }
        // a long stop leaves the previous CPU reading far in the past: the first value after it would be an average over the stop
        if (lastSampleAt !== null && t - lastSampleAt > 3 * settings.sampleSeconds * 1000) rec.cpu = null;
        prevCpu = cpuState; lastSampleAt = t; totalMem = total;
        log.append(rec); records.push(rec);
        if (records.length > 60000) { log.compact(); records = log.readAll().records.sort((a, b) => a.t - b.t); }
        return rec;
    }

    function schedule() {
        stopTimers();
        if (!settings.enabled) return;
        const tick = async () => { let extra = null; if (resourceRead) { try { extra = await resourceRead.snapshot(); } catch (e) { extra = null; /* not granted or failed: the host figures are still taken */ } } sample(extra); };
        timer = (deps.setInterval || setInterval)(() => { tick().catch(() => {}); }, settings.sampleSeconds * 1000);
        if (timer && typeof timer.unref === 'function') timer.unref();
        firstTimer = (deps.setTimeout || setTimeout)(() => { tick().catch(() => {}); }, 2000);
        if (firstTimer && typeof firstTimer.unref === 'function') firstTimer.unref();
    }
    function stopTimers() {
        if (timer) (deps.clearInterval || clearInterval)(timer);
        if (firstTimer) (deps.clearTimeout || clearTimeout)(firstTimer);
        timer = null; firstTimer = null;
    }
    schedule();

    function handle({ method, route, body }) {
        load();
        const input = body && typeof body === 'object' ? body : {};
        if (route === 'state' && method === 'GET') return { settings, platform, arch: osApi.arch ? osApi.arch() : null, cpus: (() => { try { return osApi.cpus().length; } catch (e) { return null; } })(), totalBytes: totalMem || osApi.totalmem(), lastSampleAt, damaged, samples: records.length, ranges: Object.keys(metrics.RANGES), loadAvailable: platform !== 'win32' };
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'settings') {
            const next = cleanSettings(input, settings);
            const retentionChanged = next.retentionDays !== settings.retentionDays;
            settings = next;
            writeJson(settingsFile, settings);
            if (retentionChanged) { records = null; load(); log.compact(); records = log.readAll().records.sort((a, b) => a.t - b.t); }
            schedule();
            return { settings };
        }

        if (route === 'report') {
            const range = typeof input.range === 'string' ? input.range : '24h';
            if (!metrics.RANGES[range]) throw httpError(400, 'Range must be one of: ' + Object.keys(metrics.RANGES).join(', ') + '.');
            const t = now();
            const latest = records.length ? records[records.length - 1] : null;
            const gapMs = 3 * settings.sampleSeconds * 1000;
            const th = settings.thresholds;
            const over = []
                .concat(th.memUsedPct !== null ? metrics.breaches(records, { key: 'mu', limit: th.memUsedPct, range, now: t, gapMs }) : [])
                .concat(th.cpuPct !== null ? metrics.breaches(records, { key: 'cpu', limit: th.cpuPct, range, now: t, gapMs }) : [])
                .concat(th.diskUsedPct !== null ? metrics.breaches(records, { key: 'du', limit: th.diskUsedPct, range, now: t, gapMs }) : [])
                .concat(th.coreRssMB !== null ? metrics.breaches(records, { key: 'rs', limit: th.coreRssMB, range, now: t, gapMs }) : [])
                .concat(th.load1 !== null ? metrics.breaches(records, { key: 'l1', limit: th.load1, range, now: t, gapMs }) : [])
                .sort((a, b) => a.from - b.from);
            const unavailable = [];
            if (latest) { if (latest.l1 === null) unavailable.push('load'); if (latest.cpu === null && records.filter((r) => r.cpu !== null).length === 0) unavailable.push('cpu'); if (latest.mu === null) unavailable.push('memory'); }
            return {
                range, collecting: settings.enabled, sampleSeconds: settings.sampleSeconds, now: t,
                latest, totalBytes: totalMem || null, platform, unavailable,
                memory: metrics.series(records, { range, now: t, key: 'mu' }),
                cpu: metrics.series(records, { range, now: t, key: 'cpu' }),
                load: metrics.series(records, { range, now: t, key: 'l1' }),
                coreMemory: metrics.series(records, { range, now: t, key: 'rs' }),
                coreCpu: metrics.series(records, { range, now: t, key: 'cc' }),
                diskUsed: metrics.series(records, { range, now: t, key: 'du' }),
                containerMemory: metrics.series(records, { range, now: t, key: 'cm' }),
                hostFigures: records.some((r) => r.rs !== undefined),
                breaches: over, thresholds: th, damaged, samples: records.length,
                // buckets with no sample at all: VSA, the module or the machine was off
                gapBuckets: metrics.series(records, { range, now: t, key: 'mu' }).values.filter((v) => v === null).length
            };
        }
        // Numbers for a Hosting Advisor: the machine profile and how much of it was used (p50, p95, highest) over a range. Descriptive only:
        // it recommends nothing and says nothing about what a host costs.
        if (route === 'advisor-data') {
            const range = typeof input.range === 'string' ? input.range : '7d';
            if (!metrics.RANGES[range]) throw httpError(400, 'Range must be one of: ' + Object.keys(metrics.RANGES).join(', ') + '.');
            const t = now();
            const profP = resourceRead ? Promise.resolve().then(() => resourceRead.profile()).catch(() => null) : Promise.resolve(null);
            const keys = { memoryUsedPct: 'mu', hostCpuPct: 'cpu', load1: 'l1', programMemoryMB: 'rs', programCpuPctOfOneCore: 'cc', dataDiskUsedPct: 'du' };
            const spread = {};
            for (const [name, key] of Object.entries(keys)) spread[name] = metrics.spread(records, { key, range, now: t });
            const first = records.length ? records[0].t : null;
            return profP.then((prof) => ({ range, profile: prof, observedSince: first, spread, note: 'Measured on this machine by this module from ' + (first ? new Date(first).toISOString() : 'no samples yet') + ' (UTC). Samples exist only while VSA Core and this module ran; a stop is a gap, not a low value. Nothing here recommends a host.' }));
        }
        throw httpError(404, 'Unknown route.');
    }

    return { handle, stop: stopTimers, sample };
}

module.exports = { create, cleanSettings, DEFAULTS };
