/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Farm Insights: a local history of what VSA Core itself read about card drops, with a chart, anomalies and export.
// It only LOOKS: the single capability it uses is farmRead.list() (read-only). It does not ask Steam anything, has no network code,
// and cannot change farming, accounts or settings. A drop that disappeared from the list is an observed change in Steam's data,
// not a promise that a card reached an inventory.

const path = require('path');
const { readJson, writeJson, createJsonl } = require('../_shared/store');
const { report, RANGES, HOUR } = require('./analysis');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MIN_INTERVAL = 5;
const DEFAULT_INTERVAL = 15;
const MAX_INTERVAL = 120;
const RETENTION_DAYS = 90;
const MAX_BYTES = 8 * 1024 * 1024;
const GAMES_REFRESH_MS = 6 * HOUR;
const SAMPLE_NOW_GAP_MS = 60000;

function create({ options = {}, log = null, moduleData = null, farmRead = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const say = log || { info() {}, warn() {} };
    const now = deps.now || Date.now;
    const setTimer = deps.setInterval || setInterval;
    const clearTimer = deps.clearInterval || clearInterval;
    const minutes = Number.isFinite(options.sampleMinutes) ? Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, Math.round(options.sampleMinutes))) : DEFAULT_INTERVAL;
    const history = createJsonl(path.join(moduleData, 'history.jsonl'), { maxBytes: MAX_BYTES, retentionMs: RETENTION_DAYS * 24 * HOUR, now });
    const labelsFile = path.join(moduleData, 'labels.json');

    let records = null;
    let labels = {};
    let damaged = false;
    const lastSig = new Map();     // account -> signature of the last stored reading
    const lastGSig = new Map();    // account -> { sig, at }
    let lastSampleAt = null;
    let lastSampleError = null;
    let needsGrant = false;
    let sampling = false;
    let lastManual = 0;
    let timer = null;

    function load() {
        if (records) return;
        const read = history.readAll();
        records = read.records.filter((r) => typeof r.a === 'string' && /^[0-9a-f]{16}$/.test(r.a)).sort((x, y) => x.t - y.t);
        damaged = read.skipped > 0 || Boolean(read.tooLarge);
        const lab = readJson(labelsFile, {});
        labels = lab.value && typeof lab.value === 'object' && !Array.isArray(lab.value) ? lab.value : {};
        for (const r of records) {                                  // so that a restart does not store the same reading twice
            lastSig.set(r.a, sigOf(r));
            if (Array.isArray(r.g)) lastGSig.set(r.a, { sig: gsigOf(r.g), at: r.t });
        }
    }
    const sigOf = (r) => JSON.stringify([r.c, r.d, r.e, r.en, r.m, r.p]);
    const gsigOf = (g) => JSON.stringify(g.map((x) => [x[0], x[1], x[3]]));

    function toRecord(item, t) {
        if (!item || typeof item.accountId !== 'string' || !/^[0-9a-f]{16}$/.test(item.accountId)) return null;
        const games = Array.isArray(item.games) ? item.games.filter((g) => g && Number.isInteger(g.appid)).slice(0, 400).map((g) => [g.appid, Number.isInteger(g.dropsRemaining) ? g.dropsRemaining : 0, Number.isFinite(g.hours) ? g.hours : null, g.playing ? 1 : 0]) : [];
        const pr = item.confidence && typeof item.confidence === 'object' ? { s: String(item.confidence.status).slice(0, 12), v: String(item.confidence.validation).slice(0, 12), pv: Number.isFinite(item.confidence.parserVersion) ? item.confidence.parserVersion : null, sc: Boolean(item.readings && item.readings.structureChangeSuspected), f: item.readings && Number.isFinite(item.readings.consecutiveFailures) ? item.readings.consecutiveFailures : null } : null;
        return { t, a: item.accountId, p: pr, c: Number.isFinite(item.checkedAt) ? item.checkedAt : null, d: Number.isInteger(item.dropsLeft) && item.dropsLeft >= 0 ? item.dropsLeft : null,
            e: typeof item.error === 'string' && item.error ? item.error.slice(0, 120) : null, en: Boolean(item.enabled), m: typeof item.mode === 'string' ? item.mode.slice(0, 16) : null, g: games };
    }

    // One look at what the core knows now. Stores a record only when something differs from the last stored reading of that account.
    async function sample() {
        load();
        if (sampling) return { stored: 0 };
        sampling = true;
        try {
            let list;
            try { list = await farmRead.list(); } catch (err) {
                if (err && err.status === 403) { needsGrant = true; lastSampleError = 'not-granted'; return { stored: 0 }; }
                lastSampleError = String(err && err.message ? err.message : 'failed').slice(0, 120);
                say.warn('could not read the farming state: ' + lastSampleError);
                return { stored: 0 };
            }
            needsGrant = false; lastSampleError = null;
            const t = now();
            lastSampleAt = t;
            let stored = 0;
            for (const item of Array.isArray(list) ? list.slice(0, 64) : []) {
                const rec = toRecord(item, t);
                if (!rec) continue;
                if (typeof item.label === 'string' && item.label && labels[rec.a] !== item.label.slice(0, 64)) { labels[rec.a] = item.label.slice(0, 64); try { writeJson(labelsFile, labels); } catch (e) { /* labels are cosmetic */ } }
                const sig = sigOf(rec);
                const same = lastSig.get(rec.a) === sig;
                const gs = gsigOf(rec.g);
                const prev = lastGSig.get(rec.a);
                const gamesChanged = !prev || prev.sig !== gs || t - prev.at >= GAMES_REFRESH_MS;
                if (same && !gamesChanged) continue;
                if (!gamesChanged) delete rec.g; else lastGSig.set(rec.a, { sig: gs, at: t });
                history.append(rec);
                lastSig.set(rec.a, sig);
                records.push(rec);
                stored++;
            }
            if (records.length > 20000) { history.compact(); const r = history.readAll(); records = r.records.sort((x, y) => x.t - y.t); }
            return { stored };
        } finally { sampling = false; }
    }

    function start() {
        if (timer) return;
        timer = setTimer(() => { sample().catch(() => {}); }, minutes * 60000);
        if (timer && typeof timer.unref === 'function') timer.unref();
        const first = (deps.setTimeout || setTimeout)(() => { sample().catch(() => {}); }, 5000);
        if (first && typeof first.unref === 'function') first.unref();
        firstTimer = first;
    }
    let firstTimer = null;
    start();

    function rows(range) {
        load();
        const spec = RANGES[range];
        if (!spec) throw httpError(400, 'Range must be one of: ' + Object.keys(RANGES).join(', ') + '.');
        return records.filter((r) => r.t >= now() - spec.ms);
    }

    // A cell that starts with = + - @ would run as a formula in a spreadsheet: it gets a leading apostrophe.
    const csvCell = (v) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

    async function handle({ method, route, body }) {
        load();
        const input = body && typeof body === 'object' ? body : {};

        if (route === 'state' && method === 'GET') {
            return { sampleMinutes: minutes, retentionDays: RETENTION_DAYS, ranges: Object.keys(RANGES), needsGrant, lastSampleAt, lastSampleError, damaged, records: records.length, firstRecordAt: records.length ? records[0].t : null };
        }
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'report') {
            const range = typeof input.range === 'string' ? input.range : '7d';
            if (!RANGES[range]) throw httpError(400, 'Range must be one of: ' + Object.keys(RANGES).join(', ') + '.');
            let out;
            try {
                out = report(records, { range, now: now(), labels, carryMs: Math.max(6 * HOUR, 3 * minutes * 60000), thresholds: input.thresholds && typeof input.thresholds === 'object' ? input.thresholds : null, freshHours: input.freshHours === undefined || input.freshHours === null ? null : input.freshHours, estimates: input.estimates === true });
            } catch (err) { if (err instanceof RangeError) throw httpError(400, err.message); throw err; }
            return Object.assign(out, { sampleMinutes: minutes, needsGrant, lastSampleAt, lastSampleError, damaged });
        }

        if (route === 'sample') {                                    // "look now": at most once a minute
            if (now() - lastManual < SAMPLE_NOW_GAP_MS) throw httpError(429, 'Wait a minute before looking again.');
            lastManual = now();
            const r = await sample();
            return { stored: r.stored, lastSampleAt, needsGrant, lastSampleError };
        }

        if (route === 'export') {
            const range = typeof input.range === 'string' ? input.range : '30d';
            const list = rows(range);
            const header = { app: 'VSA Core Farm Insights', exportedAt: new Date(now()).toISOString(), range, unit: 'card drops left as read by VSA Core from the Steam badges page; an empty value means no valid reading, not zero' };
            if (input.format === 'csv') {
                const lines = ['time_utc,account,account_id,drops_left,farming_on,error'].concat(list.map((r) => [new Date(r.t).toISOString(), labels[r.a] || '', r.a, r.d, r.en, r.e].map(csvCell).join(',')));
                return { text: '# ' + header.unit + '\n' + lines.join('\n') + '\n', format: 'csv', count: list.length };
            }
            return { text: JSON.stringify(Object.assign({}, header, { records: list.map((r) => ({ at: new Date(r.t).toISOString(), accountId: r.a, label: labels[r.a] || null, dropsLeft: r.d, farmingOn: r.en, error: r.e, games: r.g ? r.g.map((g) => ({ appid: g[0], dropsRemaining: g[1], hours: g[2], playing: g[3] === 1 })) : undefined })) }), null, 2) + '\n', format: 'json', count: list.length };
        }

        throw httpError(404, 'Unknown route.');
    }

    function stop() {
        if (timer) clearTimer(timer);
        if (firstTimer) (deps.clearTimeout || clearTimeout)(firstTimer);
        timer = null; firstTimer = null;
    }

    return { handle, stop, sample };
}

module.exports = { create };
