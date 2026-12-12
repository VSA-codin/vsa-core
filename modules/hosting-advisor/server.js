/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Hosting Advisor (spec 22.6): samples this machine (memory, load, VSA Core memory, accounts running) and says what the samples allow to conclude.
// It only watches: no benchmark, no load generator. It uses two read-only capabilities (farmRead for the count of running accounts, resourceRead
// for the memory of VSA Core) and node:os for the machine. No network code.

const os = require('os');
const path = require('path');
const { readJson, writeJson, createJsonl } = require('../_shared/store');
const A = require('./advisor');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const DAY = 86400000;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, farmRead = null, resourceRead = null, deps = {}, options = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const osApi = deps.os || os;
    const now = deps.now || Date.now;
    const file = path.join(moduleData, 'settings.json');
    const loaded = readJson(file, {});
    let settings = { enabled: true, sampleSeconds: 300, retentionDays: 30 };
    if (isObj(loaded.value)) {
        if (typeof loaded.value.enabled === 'boolean') settings.enabled = loaded.value.enabled;
        if (Number.isInteger(loaded.value.sampleSeconds) && loaded.value.sampleSeconds >= 60 && loaded.value.sampleSeconds <= 3600) settings.sampleSeconds = loaded.value.sampleSeconds;
    } else if (Number.isInteger(options.sampleSeconds) && options.sampleSeconds >= 60 && options.sampleSeconds <= 3600) settings.sampleSeconds = options.sampleSeconds;
    const log = createJsonl(path.join(moduleData, 'samples.jsonl'), { maxBytes: 4 * 1024 * 1024, retentionMs: settings.retentionDays * DAY, now });
    let prevCpu = null; let timer = null; let first = null; let lastError = null; let containerLimit = null;

    function cpuPct() {
        let times; try { times = osApi.cpus().map((c) => c.times); } catch (e) { return null; }
        const tot = times.reduce((a, t) => a + t.user + t.nice + t.sys + t.idle + t.irq, 0); const idle = times.reduce((a, t) => a + t.idle, 0);
        const prev = prevCpu; prevCpu = { tot, idle };
        if (!prev || tot <= prev.tot) return null;
        return Math.max(0, Math.min(100, (1 - (idle - prev.idle) / (tot - prev.tot)) * 100));
    }

    async function takeSample() {
        const sample = { t: now() }; let problem = null;
        try { sample.memTotal = osApi.totalmem(); sample.memUsed = osApi.totalmem() - osApi.freemem(); sample.load1 = osApi.loadavg()[0]; sample.cores = osApi.cpus().length; sample.cpuPct = cpuPct(); } catch (e) { problem = 'the machine figures could not be read'; }
        try { const snap = resourceRead ? await resourceRead.snapshot() : null; sample.rss = snap && snap.process ? snap.process.rssBytes : null; if (snap && snap.container && Number.isFinite(snap.container.memoryLimitBytes)) containerLimit = snap.container.memoryLimitBytes; } catch (e) { sample.rss = null; problem = 'resourceRead: ' + String(e.message).slice(0, 80); }
        try { const list = farmRead ? await farmRead.list() : null; sample.accounts = Array.isArray(list) ? list.filter((a) => a.enabled).length : null; } catch (e) { sample.accounts = null; problem = 'farmRead: ' + String(e.message).slice(0, 80); }
        const c = A.cleanSample(sample, now());
        if (c) log.append(c);
        lastError = problem;
        return c;
    }
    function schedule() {
        if (timer || !settings.enabled || deps.noTimer) return;
        first = setTimeout(() => { takeSample().catch(() => {}); }, 8000); if (first.unref) first.unref();
        timer = setInterval(() => { takeSample().catch(() => {}); }, settings.sampleSeconds * 1000); if (timer.unref) timer.unref();
    }
    schedule();

    const notes = ['Estimates come only from samples taken here, and they are ranges. Nothing here promises a number of accounts.', 'It watches only: no benchmark and no test load is ever started.', 'Profiles are assumptions about how much memory VSA Core may use (a share of the machine); they are not Steam or hardware facts.'];

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (route === 'state' && method === 'GET') {
            const { records, skipped } = log.readAll();
            const samples = records.map((r) => A.cleanSample(r, now())).filter(Boolean);
            return { settings, lastError, skipped, analysis: A.analyse(samples, { containerLimitBytes: containerLimit, now: now(), sinceDays: 14 }), notes };
        }
        if (method !== 'POST') throw httpError(405, 'Use POST.');
        if (route === 'sample') { const s = await takeSample(); return { sample: s }; }
        if (route === 'settings') {
            const s = isObj(input.settings) ? input.settings : {};
            const next = Object.assign({}, settings);
            if (s.enabled !== undefined) { if (typeof s.enabled !== 'boolean') throw httpError(400, '"enabled" must be true or false.'); next.enabled = s.enabled; }
            if (s.sampleSeconds !== undefined) { if (!Number.isInteger(s.sampleSeconds) || s.sampleSeconds < 60 || s.sampleSeconds > 3600) throw httpError(400, 'The interval must be 60 to 3600 seconds.'); next.sampleSeconds = s.sampleSeconds; }
            settings = next; writeJson(file, settings);
            if (timer) { clearInterval(timer); timer = null; } if (first) { clearTimeout(first); first = null; }
            schedule(); return { settings };
        }
        throw httpError(404, 'Unknown route.');
    }
    function stop() { if (timer) clearInterval(timer); if (first) clearTimeout(first); timer = null; first = null; }
    return { handle, stop, takeSample };
}

module.exports = { create };
