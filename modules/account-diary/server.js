/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Account Diary: a local history of the status VSA Core reports for each account (online, reconnecting, blocked, needs-login, ...).
// It watches only: its single capability is accountStatusRead.list() (read-only). It cannot renew a session or change anything.
// Time when nobody was watching (this module or VSA was stopped) is recorded as a gap and is never counted as offline.

const path = require('path');
const { readJson, writeJson, createJsonl } = require('../_shared/store');
const { build, RANGES, cleanNote, activeNotes, patterns, coveragePct, CATEGORIES } = require('./timeline');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const RETENTION_MS = 90 * 24 * 3600000;
const MAX_BYTES = 6 * 1024 * 1024;

function create({ options = {}, log = null, moduleData = null, accountStatusRead = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const say = log || { info() {}, warn() {} };
    const now = deps.now || Date.now;
    const seconds = Number.isFinite(options.pollSeconds) ? Math.min(60, Math.max(30, Math.round(options.pollSeconds))) : 45;
    const events = createJsonl(path.join(moduleData, 'events.jsonl'), { maxBytes: MAX_BYTES, retentionMs: RETENTION_MS, now });
    const seenFile = path.join(moduleData, 'observed.json');
    const labelsFile = path.join(moduleData, 'labels.json');

    let list = null; let labels = {}; let damaged = false;
    const current = new Map();          // account -> status as last written (or last seen after a gap)
    let lastSeen = null; let lastPollAt = null; let lastError = null; let needsGrant = false;
    let polling = false; let timer = null; let firstTimer = null;

    function load() {
        if (list) return;
        const read = events.readAll();
        list = read.records.sort((a, b) => a.t - b.t);
        damaged = read.skipped > 0 || Boolean(read.tooLarge);
        const lab = readJson(labelsFile, {});
        labels = lab.value && typeof lab.value === 'object' && !Array.isArray(lab.value) ? lab.value : {};
        const seen = readJson(seenFile, {});
        lastSeen = Number.isFinite(seen.value && seen.value.t) ? seen.value.t : null;
        // a quick restart continues the same timeline; after a long stop every account gets a fresh first status
        const gapOnStart = lastSeen !== null && now() - lastSeen > 3 * seconds * 1000;
        if (gapOnStart) {
            const gap = { t: lastSeen, k: 'g', u: now() };
            events.append(gap); list.push(gap);
        } else {
            for (const e of list) if (e.k === 's') current.set(e.a, e.s);
        }
    }

    function add(rec) { events.append(rec); list.push(rec); }

    async function poll() {
        load();
        if (polling) return;
        polling = true;
        try {
            let items;
            try { items = await accountStatusRead.list(); } catch (err) {
                if (err && err.status === 403) { needsGrant = true; lastError = 'not-granted'; return; }
                lastError = String(err && err.message ? err.message : 'failed').slice(0, 120);
                return;
            }
            needsGrant = false; lastError = null;
            const t = now();
            // the module itself was paused for a long time (a suspended machine, a stopped process): that time was not watched
            if (lastSeen !== null && t - lastSeen > 3 * seconds * 1000 && !list.some((e) => e.k === 'g' && e.t === lastSeen)) {
                add({ t: lastSeen, k: 'g', u: t });
                current.clear();
            }
            const present = new Set();
            for (const it of Array.isArray(items) ? items.slice(0, 64) : []) {
                if (!it || typeof it.accountId !== 'string' || !/^[0-9a-f]{16}$/.test(it.accountId) || typeof it.status !== 'string') continue;
                const status = /^[a-z][a-z-]{0,23}$/.test(it.status) ? it.status : 'unknown';   // anything else is shown as "unknown", never stored as typed
                present.add(it.accountId);
                if (typeof it.label === 'string' && it.label && labels[it.accountId] !== it.label.slice(0, 64)) { labels[it.accountId] = it.label.slice(0, 64); try { writeJson(labelsFile, labels); } catch (e) { /* cosmetic */ } }
                const prev = current.get(it.accountId);
                if (prev !== status) { add(prev === undefined || prev === 'absent' ? { t, a: it.accountId, k: 's', s: status, r: 1 } : { t, a: it.accountId, k: 's', s: status }); current.set(it.accountId, status); }
            }
            // an account that is no longer listed is "absent": not offline, not logged out, simply not reported
            for (const [id, status] of current) if (!present.has(id) && status !== 'absent') { add({ t, a: id, k: 's', s: 'absent' }); current.set(id, 'absent'); }
            lastSeen = t; lastPollAt = t;
            try { writeJson(seenFile, { t }); } catch (e) { /* the next poll tries again */ }
        } finally { polling = false; }
    }

    function start() {
        timer = (deps.setInterval || setInterval)(() => { poll().catch(() => {}); }, seconds * 1000);
        if (timer && typeof timer.unref === 'function') timer.unref();
        firstTimer = (deps.setTimeout || setTimeout)(() => { poll().catch(() => {}); }, 3000);
        if (firstTimer && typeof firstTimer.unref === 'function') firstTimer.unref();
    }
    start();

    const csvCell = (v) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

    async function handle({ method, route, body }) {
        load();
        const input = body && typeof body === 'object' ? body : {};
        if (route === 'state' && method === 'GET') return { pollSeconds: seconds, retentionDays: 90, needsGrant, lastPollAt, lastError, damaged, events: list.length, ranges: Object.keys(RANGES) };
        if (method !== 'POST') throw httpError(405, 'Use POST.');
        const range = typeof input.range === 'string' ? input.range : '7d';
        if (!RANGES[range]) throw httpError(400, 'Range must be one of: ' + Object.keys(RANGES).join(', ') + '.');

        if (route === 'report') {
            const out = build(list, { range, now: now(), lastSeen });
            out.accounts.forEach((a) => { a.label = labels[a.accountId] || null; });
            out.accounts.sort((x, y) => String(x.label || x.accountId).localeCompare(String(y.label || y.accountId)));
            out.accounts.forEach((a) => { a.coveragePct = coveragePct(a, out.from, out.to); });
            const notes = activeNotes(list, { from: out.from, to: out.to + 1 });
            out.accounts.forEach((a) => { a.notes = notes.filter((n) => n.accountId === a.accountId).slice(-20); });
            return Object.assign(out, { patterns: patterns(list, { from: out.from, to: out.to }), categories: CATEGORIES, needsGrant, lastPollAt, lastError, damaged, observingSince: list.length ? list[0].t : null });
        }
        if (route === 'note') {                                      // write a note about an account (what happened, in the owner's words)
            let clean;
            try { clean = cleanNote(input); } catch (err) { throw httpError(400, err.message); }
            const known = new Set(list.filter((e) => e.k === 's').map((e) => e.a));
            if (typeof input.accountId !== 'string' || !known.has(input.accountId)) throw httpError(404, 'No such account in the diary.');
            if (activeNotes(list).length >= 500) throw httpError(409, 'There are 500 notes; remove some first.');
            let t = now(); while (list.some((e) => (e.k === 'n' || e.k === 'x') && e.t === t)) t++;   // the time is the note's id
            add({ t, k: 'n', a: input.accountId, c: clean.category, x: clean.text });
            return { id: t };
        }
        if (route === 'note-remove') {
            const ok = Number.isInteger(input.id) && activeNotes(list).some((n) => n.id === input.id);
            if (!ok) throw httpError(404, 'No such note.');
            let t = now(); while (list.some((e) => (e.k === 'n' || e.k === 'x') && e.t === t)) t++;
            add({ t, k: 'x', ref: input.id });
            return { removed: true };
        }
        if (route === 'notes') {
            const from = now() - RANGES[range];
            const category = typeof input.category === 'string' ? input.category : null;
            if (category && !CATEGORIES.includes(category)) throw httpError(400, 'Unknown category.');
            return { notes: activeNotes(list, { from, accountId: typeof input.accountId === 'string' ? input.accountId : null, category }).map((n) => Object.assign(n, { label: labels[n.accountId] || null })), categories: CATEGORIES };
        }
        if (route === 'export') {
            const from = now() - RANGES[range];
            const rows = list.filter((e) => e.t >= from && (e.k === 's' || e.k === 'g'));
            const lines = ['time_utc,kind,account,account_id,status,until_utc'].concat(rows.map((e) => [new Date(e.t).toISOString(), e.k === 'g' ? 'observation-gap' : (e.r ? 'status-first-look' : 'status-change'), e.a ? labels[e.a] || '' : '', e.a || '', e.s || '', e.u ? new Date(e.u).toISOString() : ''].map(csvCell).join(',')));
            return { text: '# VSA Core Account Diary. status = what VSA Core reported; an observation-gap is time nobody was watching, it is not offline time\n' + lines.join('\n') + '\n', count: rows.length };
        }
        throw httpError(404, 'Unknown route.');
    }

    function stop() {
        if (timer) (deps.clearInterval || clearInterval)(timer);
        if (firstTimer) (deps.clearTimeout || clearTimeout)(firstTimer);
        timer = null; firstTimer = null;
    }

    return { handle, stop, poll };
}

module.exports = { create };
