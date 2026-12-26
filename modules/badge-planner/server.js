/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Badge Planner (spec 21.3, and the register part of 22.4): your own card counts, what a set still needs, what that would cost from prices YOU entered,
// an XP plan on assumptions you can read and change, a booster register, watched sets with a local price comparison, a history and a report.
// It has no capability and no network code: it cannot reach Steam, an inventory, a Market or an account. It does not buy, sell, trade, craft or open
// anything. If Inventory Manager or Card Market Watch is ever to feed it, that is a later, separate step; today the numbers come from the owner
// (typed, or imported from a CSV/JSON file) and every number keeps its source and the time it was entered.

const path = require('path');
const { readJson, writeJson, createJsonl } = require('../_shared/store');
const P = require('./planner');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY = 600000;

function create({ moduleData = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const file = path.join(moduleData, 'badge-planner.json');
    const history = createJsonl(path.join(moduleData, 'history.jsonl'), { maxBytes: 1024 * 1024, retentionMs: 3 * 365 * P.DAY, now });
    let state = null; let damaged = false;

    function load() {
        if (state) return state;
        const r = readJson(file, null);
        damaged = r.damaged;
        const v = isObj(r.value) ? r.value : {};
        state = { version: 1, sets: Object.create(null), boosters: [], watches: [], assumptions: P.DEFAULT_ASSUMPTIONS, nextBoosterId: Number.isInteger(v.nextBoosterId) && v.nextBoosterId > 0 ? v.nextBoosterId : 1 };
        try { state.assumptions = P.cleanAssumptions(v.assumptions); } catch (e) { damaged = true; }
        for (const s of Array.isArray(v.sets) ? v.sets.slice(0, P.MAX_SETS) : []) {
            try {
                let set = P.upsertSet(null, { appid: s.appid, kind: s.kind, name: s.name, size: Array.isArray(s.cards) ? s.cards.length : 0 }, Number.isFinite(s.createdAt) ? s.createdAt : now());
                set = P.applyCards(set, s.cards.map((c, i) => Object.assign({ index: i, name: c.name, owned: c.owned, ownedSource: c.ownedSource || 'manual' }, c.price !== null && c.price !== undefined ? { price: c.price, currency: c.currency, priceSource: c.priceSource, priceAt: c.priceAt } : {})), Number.isFinite(s.updatedAt) ? s.updatedAt : now());
                set.createdAt = Number.isFinite(s.createdAt) ? s.createdAt : set.createdAt; set.updatedAt = Number.isFinite(s.updatedAt) ? s.updatedAt : set.updatedAt;
                set.badgeLevel = Number.isInteger(s.badgeLevel) ? s.badgeLevel : null;
                // the stored times of the counts are kept as they were entered
                s.cards.forEach((c, i) => { set.cards[i].ownedAt = Number.isFinite(c.ownedAt) ? c.ownedAt : null; set.cards[i].ownedSource = c.owned === null ? null : (['manual', 'csv', 'json'].includes(c.ownedSource) ? c.ownedSource : 'manual'); });
                state.sets[set.key] = set;
            } catch (e) { damaged = true; }
        }
        for (const b of Array.isArray(v.boosters) ? v.boosters.slice(0, P.MAX_BOOSTERS) : []) { try { state.boosters.push(Object.assign(P.cleanBooster(b, String(b.id).slice(0, 16), Number.isFinite(b.addedAt) ? b.addedAt : now()), { addedAt: Number.isFinite(b.addedAt) ? b.addedAt : now() })); } catch (e) { damaged = true; } }
        for (const w of Array.isArray(v.watches) ? v.watches.slice(0, P.MAX_WATCHES) : []) { try { state.watches.push(P.cleanWatch(w, Number.isFinite(w.since) ? w.since : now())); } catch (e) { damaged = true; } }
        return state;
    }
    const save = () => writeJson(file, { version: 1, sets: Object.values(state.sets), boosters: state.boosters, watches: state.watches, assumptions: state.assumptions, nextBoosterId: state.nextBoosterId });
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof P.PlannerError) throw httpError(400, err.message); throw err; } };
    const sorted = () => Object.values(state.sets).sort((a, b) => a.appid - b.appid || (a.kind < b.kind ? -1 : 1));
    const getSet = (key) => { const s = typeof key === 'string' ? state.sets[key] : null; if (!s) throw httpError(404, 'No such set.'); return s; };

    function noteHistory(set) {
        const entry = P.historyEntry(set, now());
        const list = history.readAll().records.filter((r) => r.key === set.key);
        const prev = list.length ? list[list.length - 1] : null;
        if (!P.sameHistory(prev, entry)) history.append(entry);
    }

    function view(set) {
        const w = state.watches.find((x) => x.key === set.key);
        return Object.assign({}, set, { status: P.status(set), cost: P.cost(set, 1), watch: w ? Object.assign({}, w, { result: P.watchState(set, w, now()) }) : null });
    }

    async function handle({ method, route, body }) {
        const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
        if (JSON.stringify(input).length > MAX_BODY) throw httpError(413, 'Too much data.');
        const s = load();

        if (route === 'state' && method === 'GET') {
            return {
                damaged, sets: sorted().map(view), boosters: s.boosters, boosterSummary: P.boosterSummary(s.boosters), watches: s.watches, assumptions: s.assumptions, assumptionNote: P.ASSUMPTION_NOTE,
                limits: { sets: P.MAX_SETS, cards: P.MAX_CARDS, boosters: P.MAX_BOOSTERS, watches: P.MAX_WATCHES },
                notes: ['Numbers here come from you: typed or imported. Nothing is read from Steam, an inventory or the Market.', 'An empty count means unknown, not zero. A cost is shown as a total only when every needed card has a count and a price in one currency.', 'Nothing here buys, sells, trades, crafts or opens anything.']
            };
        }
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'set') {
            const appid = Number(input.appid); const kind = input.kind === undefined ? 'regular' : input.kind;
            const existing = s.sets[P.keyOf(appid, kind)] || null;
            if (!existing && Object.keys(s.sets).length >= P.MAX_SETS) throw httpError(400, 'At most ' + P.MAX_SETS + ' sets.');
            const set = wrap(() => P.upsertSet(existing, input, now()));
            s.sets[set.key] = set; save(); noteHistory(set);
            return { ok: true, set: view(set) };
        }
        if (route === 'set/delete') {
            const set = getSet(input.key); delete s.sets[set.key]; s.watches = s.watches.filter((w) => w.key !== set.key); save();
            return { ok: true };
        }
        if (route === 'cards') {
            const set = getSet(input.key);
            const next = wrap(() => P.applyCards(set, input.cards, now(), 'manual'));
            s.sets[next.key] = next; save(); noteHistory(next);
            return { ok: true, set: view(next) };
        }
        if (route === 'level') {
            const set = getSet(input.key);
            const level = wrap(() => P.cleanLevel(set, input.level, s.assumptions));
            const next = Object.assign({}, set, { badgeLevel: level, updatedAt: now() }); s.sets[next.key] = next; save();
            return { ok: true, set: view(next) };
        }
        if (route === 'cost') {
            const set = getSet(input.key);
            return wrap(() => P.cost(set, input.n === undefined ? 1 : input.n, input.currency === undefined ? null : String(input.currency).toUpperCase()));
        }
        if (route === 'import') {
            if (input.format !== 'csv' && input.format !== 'json') throw httpError(400, 'format must be "csv" or "json".');
            const at = now();
            const merged = wrap(() => P.mergeImport(s.sets, input.format === 'csv' ? P.csvToSets(input.text, at) : P.jsonToSets(input.text, at), at, input.format));
            const before = Object.keys(s.sets).length;
            s.sets = merged; save();
            for (const set of Object.values(merged)) noteHistory(set);
            return { ok: true, sets: Object.keys(merged).length, added: Object.keys(merged).length - before, note: 'Counts and prices were set from the file; cards the file does not list were left as they were.' };
        }
        if (route === 'export') {
            const list = input.key ? [getSet(input.key)] : sorted();
            if (input.format === 'csv') return { format: 'csv', text: P.exportCsv(list), count: list.length };
            return { format: 'json', text: P.exportJson(list, { exportedAt: new Date(now()).toISOString() }), count: list.length };
        }
        if (route === 'boosters/add') {
            if (s.boosters.length >= P.MAX_BOOSTERS) throw httpError(400, 'At most ' + P.MAX_BOOSTERS + ' entries.');
            const b = wrap(() => P.cleanBooster(input.booster, 'b' + s.nextBoosterId, now()));
            s.boosters.push(b); s.nextBoosterId++; save();
            return { ok: true, booster: b, summary: P.boosterSummary(s.boosters) };
        }
        if (route === 'boosters/delete') {
            const n = s.boosters.length; s.boosters = s.boosters.filter((b) => b.id !== String(input.id));
            if (s.boosters.length === n) throw httpError(404, 'No such entry.');
            save(); return { ok: true, summary: P.boosterSummary(s.boosters) };
        }
        if (route === 'watch') {
            const w = wrap(() => P.cleanWatch(input.watch, now()));
            getSet(w.key);
            const i = s.watches.findIndex((x) => x.key === w.key);
            if (i < 0 && s.watches.length >= P.MAX_WATCHES) throw httpError(400, 'At most ' + P.MAX_WATCHES + ' watched sets.');
            if (i >= 0) s.watches[i] = Object.assign(w, { since: s.watches[i].since }); else s.watches.push(w);
            save();
            return { ok: true, watch: w, result: P.watchState(s.sets[w.key], w, now()), note: 'A local comparison with the prices you entered. It does not look anything up and sends nothing anywhere.' };
        }
        if (route === 'watch/delete') {
            const n = s.watches.length; s.watches = s.watches.filter((w) => w.key !== String(input.key));
            if (s.watches.length === n) throw httpError(404, 'This set is not watched.');
            save(); return { ok: true };
        }
        if (route === 'assumptions') {
            s.assumptions = wrap(() => P.cleanAssumptions(input.assumptions, s.assumptions)); save();
            return { ok: true, assumptions: s.assumptions, note: P.ASSUMPTION_NOTE };
        }
        if (route === 'plan') return wrap(() => P.xpPlan(sorted(), { targetXp: input.targetXp, currency: input.currency, assumptions: s.assumptions }));
        if (route === 'history') {
            const set = getSet(input.key);
            const list = history.readAll().records.filter((r) => r.key === set.key).sort((a, b) => a.t - b.t).slice(-P.MAX_HISTORY);
            return { key: set.key, entries: list, note: 'One entry per change of the counts. A time without an entry means nothing was entered then, not that nothing happened.' };
        }
        if (route === 'report') {
            const cur = input.currency === undefined || input.currency === null || input.currency === '' ? null : String(input.currency).toUpperCase();
            const rep = wrap(() => P.report(sorted(), { now: now(), currency: cur, assumptions: s.assumptions }));
            rep.watches = s.watches.map((w) => ({ key: w.key, target: w.target, currency: w.currency, result: s.sets[w.key] ? P.watchState(s.sets[w.key], w, now()).state : 'unknown' }));
            rep.boosters = P.boosterSummary(s.boosters);
            if (input.format === 'json') return { format: 'json', text: JSON.stringify(rep, null, 2) + '\n' };
            return rep;
        }
        throw httpError(404, 'Unknown route.');
    }

    function stop() { /* no timers, no handles */ }
    return { handle, stop };
}

function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

module.exports = { create };
