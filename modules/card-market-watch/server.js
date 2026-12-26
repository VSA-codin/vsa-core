/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Card Market Watch (experimental): look at the public lowest price of a few cards you list. Read only: no account, no cookie, no login,
// and nothing here buys, sells, lists or trades. The price is a hint from the last successful reading, always shown with its currency and time.
// Requests: one at a time, spaced out, a per-card cool-down, an hourly cap, and a "429" pauses everything for a long while.

const path = require('path');
const crypto = require('crypto');
const { readJson, writeJson } = require('../_shared/store');
const { createBrokerClient } = require('../_shared/broker');
const { parseAppId, cleanLabel } = require('../_shared/text');
const watch = require('./watch');
const { CURRENCIES, parseCurrency, parseMarketName, parseOverview, createProvider } = require('./provider');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_ITEMS = 20;
const MAX_HISTORY = 300;
const ITEM_COOLDOWN_MS = 15 * 60000;
const HOURLY_LIMIT = 40;
const DEFAULT_MINUTES = 60;

function create({ options = {}, log = null, moduleData = null, network = null, events = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const fetcher = deps.fetcher || createBrokerClient({ network, now });
    const provider = deps.provider || createProvider({ fetcher });
    const file = path.join(moduleData, 'market.json');
    let db = null; let damaged = false; let timer = null; let firstTimer = null; let busy = false;
    const requestTimes = [];

    const idOf = (appid, currency, name) => crypto.createHash('sha256').update(appid + '|' + currency + '|' + name).digest('hex').slice(0, 12);
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

    function sanitiseThreshold(t) {
        if (!t || typeof t !== 'object' || (t.dir !== 'below' && t.dir !== 'above') || !(typeof t.value === 'number' && Number.isFinite(t.value) && t.value > 0 && t.value < 1e9)) return null;
        return { dir: t.dir, value: t.value };
    }

    function load() {
        if (db) return db;
        const read = readJson(file, {}, { maxBytes: 4 * 1024 * 1024 });
        damaged = read.damaged;
        const v = read.value && typeof read.value === 'object' ? read.value : {};
        const minutes = Number.isInteger(v.pollMinutes) ? v.pollMinutes : (Number.isInteger(options.pollMinutes) ? options.pollMinutes : DEFAULT_MINUTES);
        db = { pollMinutes: Math.min(1440, Math.max(15, minutes)), items: [], collections: [], alertLog: [] };
        for (const it of (Array.isArray(v.items) ? v.items : []).slice(0, MAX_ITEMS)) {
            const appid = parseAppId(it && it.appid); const currency = parseCurrency(it && it.currency); const name = parseMarketName(it && it.name);
            if (!appid || !currency || !name) continue;
            const history = (Array.isArray(it.history) ? it.history : []).slice(-MAX_HISTORY).filter((h) => h && Number.isFinite(h.t)).map((h) => ({ t: h.t, lowest: num(h.lowest), lowestText: typeof h.lowestText === 'string' ? cleanLabel(h.lowestText, 40) : null, volume: Number.isSafeInteger(h.volume) ? h.volume : null, noData: h.noData === true }));
            db.items.push({ id: idOf(appid, currency, name), appid, currency, name, game: cleanLabel(it.game, 80), threshold: sanitiseThreshold(it.threshold), history, error: typeof it.error === 'string' ? it.error.slice(0, 160) : null, lastTry: Number.isFinite(it.lastTry) ? it.lastTry : null, daily: watch.cleanDaily(it.daily), alertActive: it.alertActive === true });
        }
        const known = new Set(db.items.map((i) => i.id));
        for (const c of (Array.isArray(v.collections) ? v.collections : []).slice(0, watch.MAX_COLLECTIONS)) {
            try { if (typeof c.id === 'string' && /^c-[0-9a-f]{8}$/.test(c.id)) db.collections.push(Object.assign({ id: c.id }, watch.cleanCollection({ name: c.name, cardIds: (Array.isArray(c.cardIds) ? c.cardIds : []).filter((x) => known.has(x)) }, known))); } catch (e) { /* dropped */ }
        }
        for (const a of (Array.isArray(v.alertLog) ? v.alertLog : []).slice(-watch.MAX_ALERT_LOG)) {
            if (a && Number.isFinite(a.t) && typeof a.id === 'string' && Number.isFinite(a.price) && (a.dir === 'below' || a.dir === 'above')) db.alertLog.push({ t: a.t, id: a.id, name: cleanLabel(a.name, 200), price: a.price, threshold: num(a.threshold), dir: a.dir, currency: parseCurrency(a.currency) || 1 });
        }
        return db;
    }
    const save = () => writeJson(file, db);
    const find = (id) => load().items.find((i) => i.id === id) || null;

    function allowed(item) {
        const t = now();
        while (requestTimes.length && t - requestTimes[0] > 3600000) requestTimes.shift();
        if (item.lastTry && t - item.lastTry < ITEM_COOLDOWN_MS) return { ok: false, reason: 'cooldown', retryAt: item.lastTry + ITEM_COOLDOWN_MS };
        if (requestTimes.length >= HOURLY_LIMIT) return { ok: false, reason: 'hourly', retryAt: requestTimes[0] + 3600000 };
        const until = fetcher.blockedUntil ? fetcher.blockedUntil() : 0;
        if (until > t) return { ok: false, reason: 'paused', retryAt: until };
        return { ok: true };
    }

    // One alert per crossing (spec 23.8): written to a short local log, not sent anywhere from here.
    // Tells Core's event bus (Notification Center listens there). Needs the "events" grant; without it, or when the bus refuses, nothing happens.
    function announce(type, data) { const ev = deps.events || events; if (!ev) return; try { Promise.resolve(ev.publish(type, data)).catch(() => {}); } catch (e) { /* not granted or refused: the module works without it */ } }

    function checkAlert(item) {
        const p = present(item);
        const step = watch.alertStep({ active: item.alertActive }, { hit: p.alert, stale: p.stale });
        item.alertActive = step.state.active;
        if (step.fire) announce('market.price.threshold.crossed', { appid: item.appid, direction: item.threshold.dir === 'above' ? 'above' : 'below' });
        if (step.fire) load().alertLog = watch.pushAlert(load().alertLog, { t: now(), id: item.id, name: item.name, price: p.last.lowest, threshold: item.threshold.value, dir: item.threshold.dir, currency: item.currency });
    }

    async function refreshOne(item) {
        const gate = allowed(item);
        if (!gate.ok) return { id: item.id, skipped: gate.reason, retryAt: gate.retryAt };
        requestTimes.push(now());
        item.lastTry = now();
        try {
            const r = await provider.fetch(item.appid, item.currency, item.name);
            item.history.push({ t: now(), lowest: r.noData ? null : num(r.lowest), lowestText: r.noData ? null : r.lowestText, volume: r.noData ? null : (Number.isSafeInteger(r.volume) ? r.volume : null), noData: r.noData === true });
            if (item.history.length > MAX_HISTORY) item.history = item.history.slice(-MAX_HISTORY);
            item.daily = watch.rollup(item.daily || [], now(), r.noData ? null : num(r.lowest));      // outlives the raw readings
            item.error = null;
            checkAlert(item);
            save();
            return { id: item.id, noData: r.noData === true };
        } catch (err) {
            item.error = String(err && err.message ? err.message : 'failed').slice(0, 160);          // an error is never recorded as a price
            save();
            return { id: item.id, error: item.error, status: err && err.status, retryAt: err && err.retryAt || null };
        }
    }

    async function refreshAll() {
        if (busy) return [];
        busy = true;
        const results = [];
        try {
            for (const item of load().items.slice()) {
                const r = await refreshOne(item);
                results.push(r);
                if (r.status === 429) break;
            }
        } finally { busy = false; }
        return results;
    }

    function startTimers() {
        const ms = () => load().pollMinutes * 60000;
        timer = (deps.setInterval || setInterval)(() => { refreshAll().catch(() => {}); }, ms());
        if (timer && typeof timer.unref === 'function') timer.unref();
        firstTimer = (deps.setTimeout || setTimeout)(() => {
            const due = load().items.some((i) => !i.history.length || now() - i.history[i.history.length - 1].t > ms());
            if (due) refreshAll().catch(() => {});
        }, 45000);
        if (firstTimer && typeof firstTimer.unref === 'function') firstTimer.unref();
    }
    startTimers();

    // One card as the page sees it. "last" is the last successful reading; a failed or empty one never replaces it silently.
    function present(item) {
        const d = load();
        const readings = item.history.filter((h) => !h.noData && h.lowest !== null);
        const last = readings.length ? readings[readings.length - 1] : null;
        const previous = readings.length > 1 ? readings[readings.length - 2] : null;
        const latest = item.history.length ? item.history[item.history.length - 1] : null;
        const stale = !last || now() - last.t > Math.max(3 * 3600000, 3 * d.pollMinutes * 60000);
        const hit = Boolean(last && item.threshold && !stale && (item.threshold.dir === 'below' ? last.lowest <= item.threshold.value : last.lowest >= item.threshold.value));
        return {
            id: item.id, appid: item.appid, name: item.name, game: item.game, currency: item.currency, currencyName: CURRENCIES[item.currency][0],
            threshold: item.threshold, last, previous, change: last && previous ? Math.round((last.lowest - previous.lowest) * 100) / 100 : null,
            noData: Boolean(latest && latest.noData), readings: readings.length, stale, alert: hit, error: item.error, lastTry: item.lastTry,
            spark: readings.slice(-60).map((h) => ({ t: h.t, v: h.lowest }))
        };
    }

    const view = () => {
        const d = load();
        const items = d.items.map(present);
        return {
            experimental: true, pollMinutes: d.pollMinutes, damaged, alerts: items.filter((i) => i.alert).length, items,
            collections: d.collections.map((c) => watch.summarise(c, items)), sets: watch.groupByGame(items),
            source: 'Steam Community Market, public price overview (unofficial); each reading has its currency and the time it was taken (UTC)',
            currencies: Object.entries(CURRENCIES).map(([code, [iso]]) => ({ code: Number(code), iso })),
            limits: { items: MAX_ITEMS, cooldownMinutes: ITEM_COOLDOWN_MS / 60000, hourly: HOURLY_LIMIT },
            pausedUntil: fetcher.blockedUntil && fetcher.blockedUntil() > now() ? fetcher.blockedUntil() : null
        };
    };

    const csvCell = (v) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

    async function handle({ method, route, body }) {
        const input = body && typeof body === 'object' ? body : {};
        const d = load();
        if (route === 'state' && method === 'GET') return view();
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'add') {
            const appid = parseAppId(input.appid); const currency = parseCurrency(input.currency); const name = parseMarketName(input.name);
            if (appid === null) throw httpError(400, 'AppID must be a positive whole number.');
            if (currency === null) throw httpError(400, 'Choose a currency from the list.');
            if (name === null) throw httpError(400, 'Give the exact market name (1 to 200 characters, no control characters).');
            const id = idOf(appid, currency, name);
            if (d.items.some((i) => i.id === id)) throw httpError(409, 'This card is already on the list.');
            if (d.items.length >= MAX_ITEMS) throw httpError(409, 'You can watch at most ' + MAX_ITEMS + ' cards.');
            const item = { id, appid, currency, name, game: cleanLabel(input.game, 80), threshold: null, history: [], error: null, lastTry: null, daily: [], alertActive: false };
            d.items.push(item); save();
            const r = await refreshOne(item);
            return Object.assign(view(), { refreshed: r });
        }
        if (route === 'collection') {
            const clean = watch.cleanCollection(input.collection, new Set(d.items.map((i) => i.id)));
            if (typeof input.id === 'string' && input.id) {
                const at = d.collections.findIndex((c) => c.id === input.id);
                if (at === -1) throw httpError(404, 'No such collection.');
                d.collections[at] = Object.assign({ id: input.id }, clean);
            } else {
                if (d.collections.length >= watch.MAX_COLLECTIONS) throw httpError(409, 'There are ' + watch.MAX_COLLECTIONS + ' collections; delete one first.');
                d.collections.push(Object.assign({ id: (deps.newId || (() => 'c-' + crypto.randomBytes(4).toString('hex')))() }, clean));
            }
            save(); return view();
        }
        if (route === 'collection/delete') {
            const at = d.collections.findIndex((c) => c.id === input.id);
            if (at === -1) throw httpError(404, 'No such collection.');
            d.collections.splice(at, 1); save(); return view();
        }
        if (route === 'alerts') return { alerts: d.alertLog.slice().reverse(), note: 'One entry per crossing of a threshold; nothing is sent from this module.' };
        if (route === 'daily') {
            const item = find(input.id);
            if (!item) throw httpError(404, 'This card is not on your list.');
            return { id: item.id, currency: item.currency, currencyName: CURRENCIES[item.currency][0], days: item.daily, note: 'Lowest, highest and last price seen per UTC day; days without a price reading are absent, not zero.' };
        }
        if (route === 'remove') {
            const item = find(input.id);
            if (!item) throw httpError(404, 'This card is not on your list.');
            d.items = d.items.filter((i) => i !== item);
            d.collections.forEach((c) => { c.cardIds = c.cardIds.filter((x) => x !== item.id); });
            d.collections = d.collections.filter((c) => c.cardIds.length > 0);
            d.alertLog = d.alertLog.filter((a) => a.id !== item.id); save();
            return view();
        }
        if (route === 'threshold') {
            const item = find(input.id);
            if (!item) throw httpError(404, 'This card is not on your list.');
            if (input.clear === true) { item.threshold = null; item.alertActive = false; }
            else {
                const t = sanitiseThreshold(input);
                if (!t) throw httpError(400, 'Give a direction (below or above) and a price above zero.');
                item.threshold = t;
                item.alertActive = false;                       // a new threshold is judged afresh
            }
            save();
            return view();
        }
        if (route === 'refresh') {
            const only = input.id === undefined ? null : find(input.id);
            if (input.id !== undefined && !only) throw httpError(404, 'This card is not on your list.');
            const results = only ? [await refreshOne(only)] : await refreshAll();
            return Object.assign(view(), { results });
        }
        if (route === 'history') {
            const item = find(input.id);
            if (!item) throw httpError(404, 'This card is not on your list.');
            return { id: item.id, currency: item.currency, currencyName: CURRENCIES[item.currency][0], points: item.history.map((h) => ({ t: h.t, v: h.noData ? null : h.lowest, volume: h.volume })) };
        }
        if (route === 'settings') {
            if (!Number.isInteger(input.pollMinutes) || input.pollMinutes < 15 || input.pollMinutes > 1440) throw httpError(400, 'The interval must be a whole number of minutes from 15 to 1440.');
            d.pollMinutes = input.pollMinutes; save();
            if (timer) (deps.clearInterval || clearInterval)(timer);
            timer = (deps.setInterval || setInterval)(() => { refreshAll().catch(() => {}); }, d.pollMinutes * 60000);
            if (timer && typeof timer.unref === 'function') timer.unref();
            return view();
        }
        if (route === 'export') {
            const format = input.format === 'json' ? 'json' : 'csv';
            const rows = [];
            for (const i of d.items) for (const h of i.history) rows.push({ time_utc: new Date(h.t).toISOString(), appid: i.appid, game: i.game, name: i.name, currency: CURRENCIES[i.currency][0], lowest: h.noData ? null : h.lowest, lowest_text: h.noData ? null : h.lowestText, volume_24h: h.volume, no_data: h.noData });
            rows.sort((a, b) => (a.time_utc < b.time_utc ? -1 : 1));
            const note = 'Unofficial readings of the public Steam Community Market; indicative only, not a quote. An empty price means no data, not zero.';
            if (format === 'json') return { format, count: rows.length, text: JSON.stringify({ note, watchlist: d.items.map((i) => ({ appid: i.appid, name: i.name, game: i.game, currency: CURRENCIES[i.currency][0], threshold: i.threshold })), readings: rows }, null, 2) + '\n' };
            const cols = ['time_utc', 'appid', 'game', 'name', 'currency', 'lowest', 'lowest_text', 'volume_24h', 'no_data'];
            return { format, count: rows.length, text: '# ' + note + '\n' + cols.join(',') + '\n' + rows.map((r) => cols.map((c) => csvCell(r[c])).join(',')).join('\n') + (rows.length ? '\n' : '') };
        }
        if (route === 'check') {
            const appid = parseAppId(input.appid) || 753; const currency = parseCurrency(input.currency) || 1; const name = parseMarketName(input.name) || '753-Sack of Gems';
            const t = now(); while (requestTimes.length && t - requestTimes[0] > 3600000) requestTimes.shift();
            if (requestTimes.length >= HOURLY_LIMIT) return { ok: false, message: 'The hourly limit of requests has been reached.', retryAt: requestTimes[0] + 3600000 };
            requestTimes.push(t);
            try { const out = await fetcher.get('market.priceoverview', { appid, currency, market_hash_name: name }); const r = parseOverview(out.body, currency); return { ok: !r.noData, message: r.noData ? 'The source answered, but it has no price for this item.' : 'The source answered and the price could be read: ' + r.lowestText + '.', retryAt: null }; } catch (err) { return { ok: false, message: err.message, retryAt: err.retryAt || null }; }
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
