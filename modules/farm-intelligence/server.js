/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Farm Intelligence Suite (spec 21.2): one dashboard over what VSA Core itself read about farming, account status and the machine it runs on.
// It LOOKS and WRITES FILES FOR YOU TO READ. Capabilities (all read-only): farmRead, accountStatusRead, resourceRead. No network, no way to change
// farming, an account or a setting. Every number was measured by VSA Core or by this module on this machine; nothing comes from a Steam profile.
// A module cannot read another module's files, so this one keeps its own history (it does not depend on Farm Insights, Account Diary or
// Resource History being switched on). A gap in its own heartbeat is shown as "unobserved", never as zero and never as "all fine".

const os = require('os');
const path = require('path');
const { readJson, writeJson, createJsonl } = require('../_shared/store');
const metrics = require('./local');
const suite = require('./suite');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const ID = /^[0-9a-f]{16}$/;
const MIN_MINUTES = 2; const DEFAULT_MINUTES = 5; const MAX_MINUTES = 30;
const RETENTION_DAYS = 90; const MAX_BYTES = 8 * 1024 * 1024; const HOUR = 3600000;
const GAMES_REFRESH_MS = 6 * HOUR; const SAMPLE_NOW_GAP_MS = 60000; const MAX_ACCOUNTS = 64;

const csvCell = (v) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const iso = (t) => (Number.isFinite(t) ? new Date(t).toISOString() : '');

function create({ options = {}, log = null, moduleData = null, farmRead = null, accountStatusRead = null, resourceRead = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const say = log || { info() {}, warn() {} };
    const now = deps.now || Date.now;
    const osApi = deps.os || os;
    const platform = deps.platform || process.platform;
    const minutes = Number.isFinite(options.sampleMinutes) ? Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(options.sampleMinutes))) : DEFAULT_MINUTES;
    const intervalMs = minutes * 60000;
    const history = createJsonl(path.join(moduleData, 'samples.jsonl'), { maxBytes: MAX_BYTES, retentionMs: RETENTION_DAYS * 24 * HOUR, now });
    const labelsFile = path.join(moduleData, 'labels.json');
    let records = null; let labels = {}; let damaged = false;
    const lastSig = new Map(); const lastGames = new Map(); const lastStatus = new Map();
    let prevCpu = null; let lastSampleAt = null; let sampling = false; let lastManual = 0; let timer = null; let firstTimer = null;
    const grants = { farm: farmRead ? 'unknown' : 'not-asked', status: accountStatusRead ? 'unknown' : 'not-asked', resource: resourceRead ? 'unknown' : 'not-asked' };

    function load() {
        if (records) return;
        const read = history.readAll();
        records = read.records.filter((r) => ['f', 's', 'r'].includes(r.k) && Number.isFinite(r.t)).sort((x, y) => x.t - y.t);
        damaged = read.skipped > 0 || Boolean(read.tooLarge);
        const lab = readJson(labelsFile, {});
        labels = lab.value && typeof lab.value === 'object' && !Array.isArray(lab.value) ? Object.assign(Object.create(null), lab.value) : Object.create(null);
        for (const r of records) {
            if (r.k === 'f' && ID.test(r.a)) { lastSig.set(r.a, sigOf(r)); if (Array.isArray(r.g)) lastGames.set(r.a, { sig: gsigOf(r.g), at: r.t }); }
            if (r.k === 's' && ID.test(r.a)) lastStatus.set(r.a, r.s);
        }
        const rs = records.filter((r) => r.k === 'r'); if (rs.length) lastSampleAt = rs[rs.length - 1].t;
    }
    const sigOf = (r) => JSON.stringify([r.c, r.d, r.e, r.en, r.m]);
    const gsigOf = (g) => JSON.stringify(g.map((x) => [x[0], x[1], x[3]]));

    function toFarmRecord(item, t) {
        if (!item || typeof item.accountId !== 'string' || !ID.test(item.accountId)) return null;
        const games = Array.isArray(item.games) ? item.games.filter((g) => g && Number.isInteger(g.appid)).slice(0, 400).map((g) => [g.appid, Number.isInteger(g.dropsRemaining) ? g.dropsRemaining : 0, Number.isFinite(g.hours) ? g.hours : null, g.playing ? 1 : 0]) : [];
        return { t, k: 'f', a: item.accountId, c: Number.isFinite(item.checkedAt) ? item.checkedAt : null, d: Number.isInteger(item.dropsLeft) && item.dropsLeft >= 0 ? item.dropsLeft : null, e: typeof item.error === 'string' && item.error ? item.error.slice(0, 120) : null, en: Boolean(item.enabled), m: typeof item.mode === 'string' ? item.mode.slice(0, 16) : null, g: games };
    }
    function put(rec) { history.append(rec); records.push(rec); }
    async function ask(fn, which) {
        try { const v = await fn(); grants[which] = 'ok'; return v; } catch (err) {
            grants[which] = err && err.status === 403 ? 'not-granted' : 'failed';
            if (grants[which] === 'failed') say.warn('could not read ' + which + ': ' + String(err && err.message ? err.message : 'failed').slice(0, 120));
            return null;
        }
    }

    async function sample() {
        load();
        if (sampling) return { stored: 0 };
        sampling = true;
        try {
            const t = now(); let stored = 0;
            const farm = farmRead ? await ask(() => farmRead.list(), 'farm') : null;
            for (const item of Array.isArray(farm) ? farm.slice(0, MAX_ACCOUNTS) : []) {
                const rec = toFarmRecord(item, t); if (!rec) continue;
                if (typeof item.label === 'string' && item.label && labels[rec.a] !== item.label.slice(0, 64)) { labels[rec.a] = item.label.slice(0, 64); try { writeJson(labelsFile, labels); } catch (e) { /* cosmetic */ } }
                const same = lastSig.get(rec.a) === sigOf(rec); const gs = gsigOf(rec.g); const prev = lastGames.get(rec.a);
                const gamesChanged = !prev || prev.sig !== gs || t - prev.at >= GAMES_REFRESH_MS;
                if (same && !gamesChanged) continue;
                if (!gamesChanged) delete rec.g; else lastGames.set(rec.a, { sig: gs, at: t });
                put(rec); lastSig.set(rec.a, sigOf(rec)); stored++;
            }
            const st = accountStatusRead ? await ask(() => accountStatusRead.list(), 'status') : null;
            for (const item of Array.isArray(st) ? st.slice(0, MAX_ACCOUNTS) : []) {
                if (!item || typeof item.accountId !== 'string' || !ID.test(item.accountId) || typeof item.status !== 'string') continue;
                const s = item.status.slice(0, 24);
                if (lastStatus.get(item.accountId) === s) continue;
                put({ t, k: 's', a: item.accountId, s }); lastStatus.set(item.accountId, s); stored++;
            }
            // the heartbeat: always written, so a missing stretch means "not looking"
            const { rec, cpuState } = metrics.takeSample(osApi, platform, lastSampleAt !== null && t - lastSampleAt <= 3 * intervalMs ? prevCpu : null, t);
            const hb = { t, k: 'r', mu: rec.mu, l1: rec.l1, cpu: rec.cpu };
            const extra = resourceRead ? await ask(() => resourceRead.snapshot(), 'resource') : null;
            if (extra && extra.process && Number.isFinite(extra.process.rssBytes)) hb.rs = Math.round(extra.process.rssBytes / 104857.6) / 10;
            if (extra && extra.disk && Number.isFinite(extra.disk.totalBytes) && extra.disk.totalBytes > 0 && Number.isFinite(extra.disk.freeBytes)) hb.du = Math.round(((extra.disk.totalBytes - extra.disk.freeBytes) / extra.disk.totalBytes) * 1000) / 10;
            put(hb); prevCpu = cpuState; lastSampleAt = t; stored++;
            if (records.length > 60000) { history.compact(); records = history.readAll().records.sort((x, y) => x.t - y.t); }
            return { stored };
        } finally { sampling = false; }
    }

    function start() {
        timer = (deps.setInterval || setInterval)(() => { sample().catch(() => {}); }, intervalMs);
        if (timer && typeof timer.unref === 'function') timer.unref();
        firstTimer = (deps.setTimeout || setTimeout)(() => { sample().catch(() => {}); }, 5000);
        if (firstTimer && typeof firstTimer.unref === 'function') firstTimer.unref();
    }
    start();

    function cleanQuery(input) {
        const range = typeof input.range === 'string' ? input.range : '7d';
        if (!suite.RANGES[range]) throw httpError(400, 'Range must be one of: ' + Object.keys(suite.RANGES).join(', ') + '.');
        let accounts = null;
        if (input.accounts !== undefined && input.accounts !== null) {
            if (!Array.isArray(input.accounts) || !input.accounts.length || input.accounts.length > MAX_ACCOUNTS || input.accounts.some((a) => typeof a !== 'string' || !ID.test(a))) throw httpError(400, '"accounts" must be a list of 1 to ' + MAX_ACCOUNTS + ' account ids.');
            accounts = input.accounts;
        }
        const num = (v, d) => (v === undefined || v === null ? d : v);
        return { range, accounts, staleHours: num(input.staleHours, 3), memLimit: num(input.memLimit, 85), loadLimit: num(input.loadLimit, null) };
    }
    function overview(q) {
        load();
        try { return suite.overview(records, { range: q.range, now: now(), labels, intervalMs, accounts: q.accounts, staleHours: q.staleHours, memLimit: q.memLimit, loadLimit: q.loadLimit }); } catch (err) { if (err instanceof RangeError) throw httpError(400, err.message); throw err; }
    }

    async function handle({ method, route, body }) {
        load();
        const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
        if (route === 'state' && method === 'GET') {
            const rs = records.filter((r) => r.k === 'r');
            return { sampleMinutes: minutes, retentionDays: RETENTION_DAYS, ranges: Object.keys(suite.RANGES), grants, lastSampleAt, damaged, records: records.length, firstRecordAt: rs.length ? rs[0].t : null, origin: suite.NOT_FROM_STEAM, notes: ['This page only looks. It cannot change farming, an account or a setting.', 'A stretch where this page was not running shows as "unobserved", not as zero.'] };
        }
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'overview') return overview(cleanQuery(input));
        if (route === 'sample') {
            if (now() - lastManual < SAMPLE_NOW_GAP_MS) throw httpError(429, 'Wait a minute before looking again.');
            lastManual = now(); const r = await sample(); return { stored: r.stored, lastSampleAt, grants };
        }
        if (route === 'report') {
            const q = cleanQuery(input);
            const kind = input.kind;
            let doc;
            if (kind === 'account') {
                if (typeof input.id !== 'string' || !ID.test(input.id)) throw httpError(400, '"id" must be an account id.');
                const o = overview(Object.assign(q, { accounts: [input.id] }));
                if (!o.accounts.length) throw httpError(404, 'No readings for this account in this history.');
                doc = { kind, title: 'Account report', subject: o.accounts[0].label || o.accounts[0].accountId, overview: o };
            } else if (kind === 'group') {
                if (!q.accounts || q.accounts.length < 2) throw httpError(400, 'A group report needs "accounts": at least 2 account ids you choose (VSA groups are not readable by a module).');
                doc = { kind, title: 'Group report', subject: q.accounts.length + ' accounts', overview: overview(q) };
            } else if (kind === 'game') {
                const appid = input.appid;
                if (!Number.isInteger(appid) || appid < 1 || appid > 2147483647) throw httpError(400, '"appid" must be a positive whole number.');
                const o = overview(q);
                const row = o.games.find((g) => g.appid === appid);
                if (!row) throw httpError(404, 'This game is not in the latest lists of any account.');
                doc = { kind, title: 'Game report', subject: 'AppID ' + appid, game: row, accounts: o.accounts.filter((a) => a.games.some((g) => g.appid === appid)).map((a) => ({ accountId: a.accountId, label: a.label, game: a.games.find((g) => g.appid === appid), reliability: a.reliability })), origin: o.origin, reliability: o.reliability, range: o.range, from: o.from, to: o.to };
            } else throw httpError(400, 'kind must be "account", "group" or "game".');
            doc.generatedAt = now();
            if (input.format === 'json') return { format: 'json', text: JSON.stringify(doc, null, 2) + '\n' };
            return doc;
        }
        if (route === 'export') {
            const q = cleanQuery(input); const o = overview(q);
            const header = '# ' + suite.NOT_FROM_STEAM + ' Empty value = no valid reading, not zero. Exported ' + iso(now()) + ', range ' + q.range + '.';
            if (input.format === 'csv') {
                const lines = input.what === 'accounts'
                    ? ['account,account_id,drops_left,last_valid_utc,reliability,valid_pct,failed_reads,observed_decrease'].concat(o.accounts.map((a) => [a.label, a.accountId, a.dropsLeft, iso(a.lastValidAt), a.reliability, a.readings.validPct, a.readings.failed, a.observedDecrease].map(csvCell).join(',')))
                    : ['from_utc,to_utc,drops_left_total,valid_read_pct,problem_events,mem_used_pct,load1,cpu_pct,observed'].concat(o.series.map((b) => [iso(b.from), iso(b.to), b.dropsLeftTotal, b.validReadPct, b.problems, b.memUsedPct, b.load1, b.cpuPct, b.observed].map(csvCell).join(',')));
                return { format: 'csv', text: header + '\n' + lines.join('\n') + '\n', count: lines.length - 1 };
            }
            return { format: 'json', text: JSON.stringify(Object.assign({ exportedAt: iso(now()) }, o), null, 2) + '\n', count: o.accounts.length };
        }
        throw httpError(404, 'Unknown route.');
    }

    function stop() {
        if (timer) (deps.clearInterval || clearInterval)(timer);
        if (firstTimer) (deps.clearTimeout || clearTimeout)(firstTimer);
        timer = null; firstTimer = null;
    }
    return { handle, stop, sample };
}

module.exports = { create };
