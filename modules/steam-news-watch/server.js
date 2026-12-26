/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Steam News Watch: follow news and update posts of games you list by AppID. Public data only; nothing about your accounts.
// Informational: it does not change accounts or games and sends no notifications outside the panel.
// Requests: one request per game, at most one at a time, spaced out; a per-game cool-down applies to manual and automatic refreshes alike;
// a "429" pauses everything. A failed refresh keeps the last good posts.

const path = require('path');
const { readJson, writeJson } = require('../_shared/store');
const { createBrokerClient } = require('../_shared/broker');
const { parseAppId, cleanLabel } = require('../_shared/text');
const { createProvider } = require('./provider');
const tools = require('./tools');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_APPS = 30;
const MAX_ITEMS = 30;
const APP_COOLDOWN_MS = 30 * 60000;
const HOURLY_LIMIT = 60;
const DEFAULT_REFRESH_HOURS = 4;

function create({ options = {}, log = null, moduleData = null, network = null, events = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const say = log || { info() {}, warn() {} };
    const now = deps.now || Date.now;
    const fetcher = deps.fetcher || createBrokerClient({ network, now });
    const provider = deps.provider || createProvider({ fetcher });
    const file = path.join(moduleData, 'news.json');
    let db = null; let damaged = false; let timer = null; let firstTimer = null; let busy = false;
    const requestTimes = [];

    function load() {
        if (db) return db;
        const read = readJson(file, {}, { maxBytes: 4 * 1024 * 1024 });
        damaged = read.damaged;
        const v = read.value && typeof read.value === 'object' ? read.value : {};
        db = { refreshHours: Number.isFinite(v.refreshHours) && v.refreshHours >= 1 && v.refreshHours <= 24 ? Math.round(v.refreshHours) : (Number.isFinite(options.refreshHours) ? Math.min(24, Math.max(1, Math.round(options.refreshHours))) : DEFAULT_REFRESH_HOURS), apps: {} };
        for (const [key, a] of Object.entries(v.apps && typeof v.apps === 'object' ? v.apps : {}).slice(0, MAX_APPS)) {
            const appid = parseAppId(key);
            if (!appid || !a || typeof a !== 'object') continue;
            const seen = new Set();
            const items = (Array.isArray(a.items) ? a.items : []).slice(0, MAX_ITEMS).filter((i) => i && typeof i.gid === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(i.gid) && !seen.has(i.gid) && seen.add(i.gid) && typeof i.title === 'string' && Number.isFinite(i.at)).map((i) => ({
                gid: i.gid, appid, title: cleanLabel(i.title, 200), at: i.at, feed: i.feed ? cleanLabel(i.feed, 40) : null, author: i.author ? cleanLabel(i.author, 60) : null, text: cleanLabel(i.text, 500),
                link: typeof i.link === 'string' && require('./provider').steamLink(i.link, appid) ? i.link : 'https://store.steampowered.com/news/app/' + appid, external: i.external === true, externalHost: typeof i.externalHost === 'string' ? i.externalHost.slice(0, 80) : null, read: i.read === true }));
            db.apps[appid] = { name: cleanLabel(a.name, 80), items, fetchedAt: Number.isFinite(a.fetchedAt) ? a.fetchedAt : null, error: typeof a.error === 'string' ? a.error.slice(0, 160) : null, lastTry: Number.isFinite(a.lastTry) ? a.lastTry : null };
        }
        db.filter = (() => { try { return tools.cleanFilter(v.filter); } catch (e) { return tools.cleanFilter(null); } })();
        const followed = new Set(Object.keys(db.apps).map(Number));
        db.groups = [];
        for (const g of (Array.isArray(v.groups) ? v.groups : []).slice(0, tools.MAX_GROUPS)) {
            try { if (typeof g.id === 'string' && /^g-[0-9a-f]{8}$/.test(g.id)) db.groups.push(Object.assign({ id: g.id }, tools.cleanGroup({ name: g.name, appids: (Array.isArray(g.appids) ? g.appids : []).filter((a) => followed.has(a)) }, followed))); } catch (e) { /* dropped */ }
        }
        db.reminders = [];
        for (const r of (Array.isArray(v.reminders) ? v.reminders : []).slice(0, tools.MAX_REMINDERS)) {
            if (r && typeof r.gid === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(r.gid) && Number.isInteger(r.remindAt) && r.remindAt > 0) db.reminders.push({ gid: r.gid, remindAt: r.remindAt, note: typeof r.note === 'string' ? cleanLabel(r.note, 120) : '' });
        }
        db.changes = [];
        for (const c of (Array.isArray(v.changes) ? v.changes : []).slice(-tools.MAX_CHANGES)) {
            if (c && Number.isFinite(c.t) && parseAppId(c.appid) && typeof c.gid === 'string' && ['new', 'title-changed', 'text-changed'].includes(c.kind)) db.changes.push({ t: c.t, appid: c.appid, gid: c.gid, kind: c.kind, title: cleanLabel(c.title, 200) });
        }
        return db;
    }
    const save = () => writeJson(file, db);
    const unread = () => Object.values(load().apps).reduce((n, a) => n + a.items.filter((i) => !i.read).length, 0);

    // The limit shared by manual and automatic refreshes.
    function allowed(appid) {
        const t = now();
        while (requestTimes.length && t - requestTimes[0] > 3600000) requestTimes.shift();
        const a = load().apps[appid];
        if (a && a.lastTry && t - a.lastTry < APP_COOLDOWN_MS) return { ok: false, reason: 'cooldown', retryAt: a.lastTry + APP_COOLDOWN_MS };
        if (requestTimes.length >= HOURLY_LIMIT) return { ok: false, reason: 'hourly', retryAt: requestTimes[0] + 3600000 };
        return { ok: true };
    }

    // Tells Core's event bus (Notification Center listens there). Needs the "events" grant; without it, or when the bus refuses, nothing happens.
    function announce(type, data) { const ev = deps.events || events; if (!ev) return; try { Promise.resolve(ev.publish(type, data)).catch(() => {}); } catch (e) { /* not granted or refused: the module works without it */ } }

    async function refreshOne(appid) {
        const a = load().apps[appid];
        const gate = allowed(appid);
        if (!gate.ok) return { appid, skipped: gate.reason, retryAt: gate.retryAt };
        requestTimes.push(now());
        a.lastTry = now();
        try {
            const out = await provider.fetch(appid, 15);
            const known = new Map(a.items.map((i) => [i.gid, i]));
            let added = 0;
            for (const item of out.items) {
                if (!known.has(item.gid)) { known.set(item.gid, Object.assign(item, { read: false })); added++; load().changes = tools.pushChange(load().changes, { t: now(), appid, gid: item.gid, kind: 'new', title: item.title }); continue; }
                const before = known.get(item.gid);
                const ch = tools.changeOf(before, item);
                if (ch) {                                                   // the post was edited after we saw it: keep the new text, mark it unread, remember the change
                    Object.assign(before, { title: item.title, text: item.text, read: false });
                    load().changes = tools.pushChange(load().changes, { t: now(), appid, gid: item.gid, kind: ch.kind, title: item.title });
                }
            }
            a.items = [...known.values()].sort((x, y) => y.at - x.at).slice(0, MAX_ITEMS);
            a.fetchedAt = now(); a.error = null;
            save();
            if (added > 0) announce('steam.news.item.detected', { appid });
            return { appid, added, dropped: out.dropped };
        } catch (err) {
            a.error = String(err && err.message ? err.message : 'failed').slice(0, 160);     // the last good posts stay
            save();
            return { appid, error: a.error, retryAt: err && err.retryAt || null, status: err && err.status };
        }
    }

    async function refreshAll() {
        if (busy) return [];
        busy = true;
        const results = [];
        try {
            for (const appid of Object.keys(load().apps).map(Number)) {
                const r = await refreshOne(appid);
                results.push(r);
                if (r.status === 429) break;                          // Steam asked to slow down: stop the round
            }
        } finally { busy = false; }
        return results;
    }

    function schedule() {
        timer = (deps.setInterval || setInterval)(() => { refreshAll().catch(() => {}); }, load().refreshHours * 3600000);
        if (timer && typeof timer.unref === 'function') timer.unref();
        // a first look half a minute after the start, only for games that were never read or are older than the interval
        firstTimer = (deps.setTimeout || setTimeout)(() => {
            const due = Object.values(load().apps).some((a) => !a.fetchedAt || now() - a.fetchedAt > load().refreshHours * 3600000);
            if (due) refreshAll().catch(() => {});
        }, 30000);
        if (firstTimer && typeof firstTimer.unref === 'function') firstTimer.unref();
    }
    schedule();

    const view = () => {
        const d = load();
        return {
            refreshHours: d.refreshHours, damaged, unread: unread(), limits: { apps: MAX_APPS, items: MAX_ITEMS, cooldownMinutes: APP_COOLDOWN_MS / 60000 },
            apps: Object.entries(d.apps).map(([id, a]) => ({ appid: Number(id), name: a.name, fetchedAt: a.fetchedAt, error: a.error, unread: a.items.filter((i) => !i.read).length, count: a.items.length })).sort((x, y) => x.appid - y.appid),
            items: Object.values(d.apps).flatMap((a) => a.items).sort((x, y) => y.at - x.at).slice(0, 150).map((i) => Object.assign({}, i, { category: tools.categorize(i), match: tools.passes(i, d.filter) })),
            filter: d.filter, groups: d.groups, categories: tools.CATEGORIES,
            dueReminders: d.reminders.filter((r) => r.remindAt <= now()).map((r) => Object.assign({}, r, { title: (Object.values(d.apps).flatMap((a) => a.items).find((i) => i.gid === r.gid) || {}).title || null })),
            reminders: d.reminders.length,
            pausedUntil: fetcher.blockedUntil && fetcher.blockedUntil() > now() ? fetcher.blockedUntil() : null
        };
    };

    async function handle({ method, route, body }) {
        const input = body && typeof body === 'object' ? body : {};
        const d = load();
        if (route === 'state' && method === 'GET') return view();
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'watch') {
            const appid = parseAppId(input.appid);
            if (appid === null) throw httpError(400, 'AppID must be a positive whole number.');
            if (!d.apps[appid]) {
                if (Object.keys(d.apps).length >= MAX_APPS) throw httpError(409, 'You can follow at most ' + MAX_APPS + ' games.');
                d.apps[appid] = { name: '', items: [], fetchedAt: null, error: null, lastTry: null };
            }
            if (typeof input.name === 'string') d.apps[appid].name = cleanLabel(input.name, 80);
            save();
            const r = await refreshOne(appid);
            return Object.assign(view(), { refreshed: r });
        }
        if (route === 'filter') {                                         // keyword and category filter, saved
            d.filter = tools.cleanFilter(input.filter); save(); return view();
        }
        if (route === 'group') {
            const clean = tools.cleanGroup(input.group, new Set(Object.keys(d.apps).map(Number)));
            if (typeof input.id === 'string' && input.id) {
                const at = d.groups.findIndex((g) => g.id === input.id);
                if (at === -1) throw httpError(404, 'No such group.');
                d.groups[at] = Object.assign({ id: input.id }, clean);
            } else {
                if (d.groups.length >= tools.MAX_GROUPS) throw httpError(409, 'There are ' + tools.MAX_GROUPS + ' groups; delete one first.');
                d.groups.push(Object.assign({ id: (deps.newId || (() => 'g-' + require('crypto').randomBytes(4).toString('hex')))() }, clean));
            }
            save(); return view();
        }
        if (route === 'group/delete') {
            const at = d.groups.findIndex((g) => g.id === input.id);
            if (at === -1) throw httpError(404, 'No such group.');
            d.groups.splice(at, 1); save(); return view();
        }
        if (route === 'remind') {
            const r = tools.cleanReminder(input.reminder, { now: now(), known: (gid) => Object.values(d.apps).some((a) => a.items.some((i) => i.gid === gid)) });
            if (d.reminders.length >= tools.MAX_REMINDERS) throw httpError(409, 'There are ' + tools.MAX_REMINDERS + ' reminders; dismiss some first.');
            d.reminders.push(r); save(); return view();
        }
        if (route === 'remind/dismiss') {
            const at = d.reminders.findIndex((r) => r.gid === input.gid && r.remindAt === input.remindAt);
            if (at === -1) throw httpError(404, 'No such reminder.');
            d.reminders.splice(at, 1); save(); return view();
        }
        if (route === 'changes') return { changes: d.changes.slice().reverse(), note: 'New posts and posts whose title or text changed after this module first saw them.' };
        if (route === 'calendar') {
            const cats = input.categories === undefined ? ['event', 'release'] : input.categories;
            if (!Array.isArray(cats) || cats.some((c) => !tools.CATEGORIES.includes(c))) throw httpError(400, 'categories must be from: ' + tools.CATEGORIES.join(', ') + '.');
            const group = input.groupId === undefined ? null : d.groups.find((g) => g.id === input.groupId);
            if (input.groupId !== undefined && !group) throw httpError(404, 'No such group.');
            const items = Object.values(d.apps).flatMap((a) => a.items).filter((i) => !group || group.appids.includes(i.appid));
            return { days: tools.calendar(items, { categories: cats }), note: 'Days are the UTC day a post was published. The calendar does not say when an event or sale runs; open the post for that.' };
        }
        if (route === 'unwatch') {
            const appid = parseAppId(input.appid);
            if (appid === null || !d.apps[appid]) throw httpError(404, 'This game is not on your list.');
            delete d.apps[appid];
            d.groups.forEach((g) => { g.appids = g.appids.filter((a) => a !== appid); });
            d.groups = d.groups.filter((g) => g.appids.length > 0);
            save();
            return view();
        }
        if (route === 'refresh') {                                       // same limits as the automatic refresh
            const only = input.appid === undefined ? null : parseAppId(input.appid);
            if (input.appid !== undefined && (only === null || !d.apps[only])) throw httpError(404, 'This game is not on your list.');
            const results = only ? [await refreshOne(only)] : await refreshAll();
            return Object.assign(view(), { results });
        }
        if (route === 'read') {
            const gid = typeof input.gid === 'string' ? input.gid : null;
            let n = 0;
            for (const a of Object.values(d.apps)) for (const i of a.items) if ((input.all === true || i.gid === gid) && !i.read) { i.read = true; n++; }
            if (input.all !== true && gid === null) throw httpError(400, 'Give a post id, or all: true.');
            save();
            return Object.assign(view(), { marked: n });
        }
        if (route === 'settings') {
            if (!Number.isInteger(input.refreshHours) || input.refreshHours < 1 || input.refreshHours > 24) throw httpError(400, 'The interval must be a whole number of hours from 1 to 24.');
            d.refreshHours = input.refreshHours; save();
            if (timer) (deps.clearInterval || clearInterval)(timer);
            timer = (deps.setInterval || setInterval)(() => { refreshAll().catch(() => {}); }, d.refreshHours * 3600000);
            if (timer && typeof timer.unref === 'function') timer.unref();
            return view();
        }
        if (route === 'check') {
            const probe = parseAppId(input.appid) || 440;
            try { const out = await fetcher.get('news.app', { appid: probe, count: 3 }); const r = require('./provider').parseNews(out.body, probe); return { ok: r.items.length > 0, items: r.items.length, dropped: r.dropped, message: r.items.length ? 'The source answered and the posts could be read.' : 'The source answered, but no post could be read.' }; } catch (err) { return { ok: false, items: 0, dropped: 0, message: err.message, retryAt: err.retryAt || null }; }
        }
        throw httpError(404, 'Unknown route.');
    }

    function stop() {
        if (timer) (deps.clearInterval || clearInterval)(timer);
        if (firstTimer) (deps.clearTimeout || clearTimeout)(firstTimer);
        timer = null; firstTimer = null;
    }

    return { handle, stop, refreshAll };
}

module.exports = { create };
