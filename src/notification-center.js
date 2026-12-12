/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Notification Center (spec 21.5): ONE inbox in Core, fed by the local event bus and by code that posts through it. It is not a second
// notification mechanism: outward delivery goes through the existing broker (src/notification-broker.js), which uses the channels the owner
// already configured (src/notify-channels.js: retry with backoff, hourly cap, delivery history). A panel module never gets a token or an address.
//
// What it adds: a stored inbox with category, priority, read state, search and filters; deduplication (the same source, kind and key inside a
// window raises a counter instead of adding a line); quiet hours; mutes per source, kind or account; and a rule that decides which priority
// is sent outward at all. Text is plain, short, and refused when it looks like a secret (same checks as the broker).
//
// Honest limits: the inbox keeps the last 200 entries. Quiet hours use the clock of this machine in the time zone set in config.json. The
// event bus carries only 3 of its 10 event types today, so only those reach the inbox. Not done here: the panel screen, a read-only view for modules.

const path = require('path');
const fs = require('fs');
const { writeAtomic } = require('./atomic-write');
const nc = require('./notify-channels');

const FILE = 'notification-inbox.json';
const MAX_ENTRIES = 200;
const MAX_TEXT = 300;
const MAX_MUTES = 30;
const DEDUPE_MS = 3600000;
const PRIORITIES = Object.freeze(['low', 'normal', 'high']);
const CATEGORIES = Object.freeze(['farm', 'account', 'module', 'host', 'news', 'market', 'security', 'system']);
const SOURCE_RE = /^[a-z][a-z0-9-]{1,31}$/;
const KIND_RE = /^[a-z][a-z0-9._-]{1,47}$/;
const KEY_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const SECRETISH = /(?:[A-Za-z0-9+\/_-]{40,}|eyJ[A-Za-z0-9_-]{10,}|bearer\s+\S|password\s*[:=]|token\s*[:=]|cookie\s*[:=])/i;
// the channels know six kinds of message (src/notify-channels.js EVENTS); each category goes out under the closest one
const CHANNEL_EVENT = Object.freeze({ 'farm': 'farm', 'account': 'problems', 'module': 'problems', 'host': 'problems', 'security': 'problems', 'system': 'system', 'news': 'summary', 'market': 'summary' });
const DEFAULTS = Object.freeze({ deliverFrom: 'high', dedupeMinutes: 60, quiet: null, mutes: [] });
const reserved = (v) => typeof v === 'string' && v in Object.prototype;

const fail = (m) => { throw Object.assign(new RangeError(m)); };

function cleanSettings(input, base = DEFAULTS) {
    const s = input && typeof input === 'object' && !Array.isArray(input) ? input : fail('settings must be an object');
    const extra = Object.keys(s).filter((k) => !['deliverFrom', 'dedupeMinutes', 'quiet', 'mutes'].includes(k));
    if (extra.length) fail('unknown setting "' + String(extra[0]).slice(0, 30) + '"');
    const out = { deliverFrom: base.deliverFrom, dedupeMinutes: base.dedupeMinutes, quiet: base.quiet, mutes: base.mutes.slice() };
    if (s.deliverFrom !== undefined) { if (s.deliverFrom !== 'never' && !PRIORITIES.includes(s.deliverFrom)) fail('deliverFrom must be never, low, normal or high'); out.deliverFrom = s.deliverFrom; }
    if (s.dedupeMinutes !== undefined) { if (!Number.isInteger(s.dedupeMinutes) || s.dedupeMinutes < 1 || s.dedupeMinutes > 1440) fail('dedupeMinutes must be a whole number from 1 to 1440'); out.dedupeMinutes = s.dedupeMinutes; }
    if (s.quiet !== undefined) {
        if (s.quiet === null) out.quiet = null;
        else {
            const q = s.quiet;
            if (!q || typeof q !== 'object' || Array.isArray(q) || Object.keys(q).some((k) => !['from', 'to', 'allowHigh'].includes(k))) fail('quiet is { "from": "22:00", "to": "07:00", "allowHigh": true } or null');
            if (typeof q.from !== 'string' || typeof q.to !== 'string' || !TIME_RE.test(q.from) || !TIME_RE.test(q.to) || q.from === q.to) fail('quiet needs "from" and "to" as different HH:MM times');
            if (q.allowHigh !== undefined && typeof q.allowHigh !== 'boolean') fail('quiet.allowHigh must be true or false');
            out.quiet = { from: q.from, to: q.to, allowHigh: q.allowHigh === true };
        }
    }
    if (s.mutes !== undefined) {
        if (!Array.isArray(s.mutes) || s.mutes.length > MAX_MUTES) fail('mutes is a list of at most ' + MAX_MUTES + ' rules');
        out.mutes = s.mutes.map((m) => {
            if (!m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).some((k) => !['source', 'kind', 'account', 'until'].includes(k))) fail('a mute is { source?, kind?, account?, until? }');
            const r = {};
            if (m.source !== undefined) { if (typeof m.source !== 'string' || !SOURCE_RE.test(m.source) || reserved(m.source)) fail('mute source must be a short lowercase id'); r.source = m.source; }
            if (m.kind !== undefined) { if (typeof m.kind !== 'string' || !KIND_RE.test(m.kind) || reserved(m.kind)) fail('mute kind must be a short id'); r.kind = m.kind; }
            if (m.account !== undefined) { if (typeof m.account !== 'string' || !m.account || m.account.length > 40 || /[\u0000-\u001f]/.test(m.account)) fail('mute account must be the masked label'); r.account = m.account; }
            if (m.until !== undefined) { if (!Number.isInteger(m.until) || m.until <= 0) fail('mute until must be a time in milliseconds'); r.until = m.until; }
            if (!r.source && !r.kind && !r.account) fail('a mute needs a source, a kind or an account');
            return r;
        });
    }
    return out;
}

// minutes since local midnight -> is it inside "from..to" (the window may cross midnight)
function inQuiet(quiet, minutes) {
    if (!quiet) return false;
    const m = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
    const a = m(quiet.from); const b = m(quiet.to);
    return a < b ? minutes >= a && minutes < b : minutes >= a || minutes < b;
}

function createNotificationCenter({ dir = null, broker = null, now = Date.now, localMinutes = null, idFn = null } = {}) {
    const file = dir ? path.join(dir, FILE) : null;
    let state = null; let damaged = false; let seq = 0;
    const newId = idFn || (() => 'n' + now().toString(36) + (seq++).toString(36));
    const minutesNow = localMinutes || (() => { const d = new Date(now()); return d.getHours() * 60 + d.getMinutes(); });

    function load() {
        if (state) return state;
        state = { settings: Object.assign({}, DEFAULTS, { mutes: [] }), entries: [] };
        if (!file) return state;
        let raw = null;
        try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { return state; }
        try {
            const v = JSON.parse(raw);
            try { state.settings = cleanSettings(v.settings || {}); } catch (e) { damaged = true; }
            for (const e of (Array.isArray(v.entries) ? v.entries : []).slice(-MAX_ENTRIES)) {
                if (!e || typeof e.id !== 'string' || !Number.isFinite(e.t) || !SOURCE_RE.test(e.source) || !KIND_RE.test(e.kind) || !PRIORITIES.includes(e.priority) || !CATEGORIES.includes(e.category) || typeof e.text !== 'string') { damaged = true; continue; }
                state.entries.push({ id: e.id.slice(0, 24), t: e.t, lastAt: Number.isFinite(e.lastAt) ? e.lastAt : e.t, source: e.source, kind: e.kind, priority: e.priority, category: e.category, account: typeof e.account === 'string' ? e.account.slice(0, 40) : null, key: typeof e.key === 'string' && KEY_RE.test(e.key) ? e.key : null, text: nc.plainText(e.text).slice(0, MAX_TEXT), count: Number.isInteger(e.count) && e.count > 0 ? e.count : 1, read: e.read === true, outward: ['sent', 'muted', 'quiet', 'below-threshold', 'no-channel', 'failed', 'off'].includes(e.outward) ? e.outward : 'off' });
            }
        } catch (e) { damaged = true; }
        return state;
    }
    const save = () => { if (file) writeAtomic(file, JSON.stringify({ version: 1, settings: state.settings, entries: state.entries }) + '\n'); };

    const muted = (s, e) => s.settings.mutes.some((m) => (m.until === undefined || m.until > now()) && (!m.source || m.source === e.source) && (!m.kind || m.kind === e.kind) && (!m.account || m.account === e.account));

    // input: { source, kind, category, priority?, text, account?, key? } -> { ok, entry, deduped } or { ok:false, error }
    async function post(input) {
        const s = load();
        const i = input && typeof input === 'object' ? input : {};
        if (typeof i.source !== 'string' || !SOURCE_RE.test(i.source)) return { ok: false, error: 'source must be a short lowercase id' };
        if (typeof i.kind !== 'string' || !KIND_RE.test(i.kind) || reserved(i.kind)) return { ok: false, error: 'kind must be a short id' };
        if (!CATEGORIES.includes(i.category)) return { ok: false, error: 'category must be one of ' + CATEGORIES.join(', ') };
        const priority = i.priority === undefined ? 'normal' : i.priority;
        if (!PRIORITIES.includes(priority)) return { ok: false, error: 'priority must be low, normal or high' };
        if (typeof i.text !== 'string') return { ok: false, error: 'text must be a string' };
        const text = nc.plainText(i.text).slice(0, MAX_TEXT);
        if (!text) return { ok: false, error: 'the message is empty' };
        if (SECRETISH.test(text)) return { ok: false, error: 'the message looks like it holds a secret and was not stored' };
        if (i.account !== undefined && i.account !== null && (typeof i.account !== 'string' || !i.account || i.account.length > 40 || /[\u0000-\u001f]/.test(i.account))) return { ok: false, error: 'account must be the masked label' };
        if (i.key !== undefined && i.key !== null && (typeof i.key !== 'string' || !KEY_RE.test(i.key))) return { ok: false, error: 'key must be a short token' };
        const t = now();
        const account = i.account || null; const key = i.key || null;
        const window = s.settings.dedupeMinutes * 60000;
        const same = s.entries.slice().reverse().find((e) => e.source === i.source && e.kind === i.kind && e.account === account && e.key === key && t - e.lastAt < window);
        if (same) { same.count++; same.lastAt = t; same.read = false; if (priorityRank(priority) > priorityRank(same.priority)) same.priority = priority; save(); return { ok: true, entry: same, deduped: true }; }
        const entry = { id: newId(), t, lastAt: t, source: i.source, kind: i.kind, priority, category: i.category, account, key, text, count: 1, read: false, outward: 'off' };
        entry.outward = await decide(s, entry);
        s.entries.push(entry);
        if (s.entries.length > MAX_ENTRIES) s.entries.splice(0, s.entries.length - MAX_ENTRIES);
        save();
        return { ok: true, entry, deduped: false };
    }
    const priorityRank = (p) => PRIORITIES.indexOf(p);

    // What happens outside the panel: only when the owner turned it on, the priority is high enough, nothing is muted and it is not quiet time.
    async function decide(s, e) {
        if (s.settings.deliverFrom === 'never') return 'off';
        if (priorityRank(e.priority) < priorityRank(s.settings.deliverFrom)) return 'below-threshold';
        if (muted(s, e)) return 'muted';
        if (inQuiet(s.settings.quiet, minutesNow()) && !(s.settings.quiet.allowHigh && e.priority === 'high')) return 'quiet';
        if (!broker) return 'no-channel';
        try {
            const r = await broker.send({ source: e.source, kind: CHANNEL_EVENT[e.category], text: e.text });
            return r.ok && r.delivered && r.delivered.length ? 'sent' : (r.ok ? 'no-channel' : 'failed');
        } catch (err) { return 'failed'; }
    }

    function list({ category = null, priority = null, unread = false, q = null, source = null, limit = 50 } = {}) {
        const s = load();
        if (category !== null && !CATEGORIES.includes(category)) fail('unknown category');
        if (priority !== null && !PRIORITIES.includes(priority)) fail('unknown priority');
        if (source !== null && (typeof source !== 'string' || !SOURCE_RE.test(source))) fail('unknown source');
        if (q !== null && (typeof q !== 'string' || q.length > 60)) fail('the search text is at most 60 characters');
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_ENTRIES) fail('limit must be 1 to ' + MAX_ENTRIES);
        const needle = q ? q.toLowerCase() : null;
        return s.entries.filter((e) => (!category || e.category === category) && (!priority || e.priority === priority) && (!unread || !e.read) && (!source || e.source === source) && (!needle || e.text.toLowerCase().includes(needle) || (e.account || '').toLowerCase().includes(needle)))
            .slice().reverse().slice(0, limit);
    }
    function markRead(id) { const s = load(); let n = 0; for (const e of s.entries) if ((id === null || e.id === id) && !e.read) { e.read = true; n++; } if (id !== null && n === 0 && !s.entries.some((e) => e.id === id)) fail('no such notification'); if (n) save(); return n; }
    function remove(id) { const s = load(); const at = s.entries.findIndex((e) => e.id === id); if (at === -1) fail('no such notification'); s.entries.splice(at, 1); save(); }
    function clear() { const s = load(); const n = s.entries.length; s.entries = []; save(); return n; }
    function settings() { return load().settings; }
    function setSettings(input) { const s = load(); s.settings = cleanSettings(input, s.settings); save(); return s.settings; }
    const status = () => { const s = load(); return { entries: s.entries.length, unread: s.entries.filter((e) => !e.read).length, damaged, settings: s.settings, inQuietNow: inQuiet(s.settings.quiet, minutesNow()), limits: { entries: MAX_ENTRIES, mutes: MAX_MUTES } }; };

    return { post, list, markRead, remove, clear, settings, setSettings, status };
}

// Event bus -> inbox. Fixed templates only: nothing from the event carries free text, and an account appears as the masked label.
const TEMPLATES = Object.freeze({
    'account.status.changed': (e) => ({ category: 'account', kind: 'account-status', priority: ['online', 'idle', 'farming'].includes(e.data.to) ? 'low' : 'normal', text: 'Account ' + (e.account || '?') + ': status ' + (e.data.from || '?') + ' to ' + (e.data.to || '?') + '.', key: 'to-' + (e.data.to || 'x') }),
    'farm.read.failed': (e) => ({ category: 'farm', kind: 'farm-read-failed', priority: 'normal', text: 'Account ' + (e.account || '?') + ': the card drop page could not be read (' + (e.data.kind || 'unknown') + ').', key: 'k-' + (e.data.kind || 'x') }),
    'module.crashed': (e) => ({ category: 'module', kind: 'module-crashed', priority: 'high', text: 'Module ' + (e.data.moduleId || '?') + ' stopped unexpectedly.', key: 'm-' + (e.data.moduleId || 'x') }),
    'module.permission.revoked': (e) => ({ category: 'module', kind: 'module-revoked', priority: 'normal', text: 'Module ' + (e.data.moduleId || '?') + ': permission ' + (e.data.capability || '?') + ' was withdrawn.', key: 'm-' + (e.data.moduleId || 'x') }),
    'resource.threshold.exceeded': (e) => ({ category: 'host', kind: 'resource-threshold', priority: 'high', text: 'Host: ' + (e.data.metric || '?') + ' went above its limit (' + (e.data.level || '?') + ').', key: 'r-' + (e.data.metric || 'x') }),
    'backup.verification.completed': (e) => ({ category: 'system', kind: 'backup-verified', priority: e.data.ok ? 'low' : 'high', text: e.data.ok ? 'The backup check passed.' : 'The backup check failed.', key: e.data.ok ? 'ok' : 'bad' }),
    'steam.news.item.detected': (e) => ({ category: 'news', kind: 'news-item', priority: 'low', text: 'New news post for app ' + e.data.appid + '.', key: 'a-' + e.data.appid }),
    'market.price.threshold.crossed': (e) => ({ category: 'market', kind: 'market-threshold', priority: 'normal', text: 'A card price for app ' + e.data.appid + ' crossed your threshold (' + (e.data.direction || '?') + ').', key: 'a-' + e.data.appid })
});

// Subscribes the center to the bus; returns the unsubscribe function. A failing post never reaches the publisher.
function attachToEventBus(center, bus) {
    return bus.subscribe(Object.keys(TEMPLATES), (e) => {
        const t = TEMPLATES[e.type](e);
        center.post({ source: e.source, kind: t.kind, category: t.category, priority: t.priority, text: t.text, account: e.account || null, key: t.key }).catch(() => {});
    });
}

module.exports = { createNotificationCenter, attachToEventBus, cleanSettings, inQuiet, FILE, PRIORITIES, CATEGORIES, TEMPLATES, DEFAULTS };
