/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Farm Intelligence Suite (spec 21.2), pure functions: records in, numbers out. No files, no clock of its own.
//
// Records (one JSON line each, all measured by VSA Core / this module itself, none read from a Steam profile):
//   { t, k: 'f', a, c, d, e, en, m, g? }   what VSA Core read from the badges page for an account (same fields as Farm Insights)
//   { t, k: 's', a, s }                     the account status, written only when it changed
//   { t, k: 'r', mu, l1, cpu?, rs?, du? }   a heartbeat of this module with the host figures; it is also how "VSA was not looking" is known
//
// What the numbers are NOT: a drop that left the list is an observed change in Steam's data, not proof that a card reached an inventory.
// A gap in the heartbeat is "unobserved": it is not zero drops and not "all fine". Correlation is a count of what happened together, never a cause.

const { isValid, gameTable, errorHistory, classOf, HOUR } = require('./local');

const DAY = 24 * HOUR;
const RANGES = Object.freeze({ '7d': { ms: 7 * DAY, bucketMs: 6 * HOUR }, '30d': { ms: 30 * DAY, bucketMs: DAY }, '90d': { ms: 90 * DAY, bucketMs: 2 * DAY } });
const NOT_FROM_STEAM = 'Every number here was measured by VSA Core or by this module on this machine. Nothing is read from your Steam profile or from Steam\'s own statistics.';
const MIN_EVENTS = 5;

const avg = (v) => { const x = v.filter(Number.isFinite); return x.length ? Math.round((x.reduce((s, y) => s + y, 0) / x.length) * 10) / 10 : null; };
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : null);

function split(records) {
    const farm = []; const status = []; const res = [];
    for (const r of records) { if (r.k === 'f') farm.push(r); else if (r.k === 's') status.push(r); else if (r.k === 'r') res.push(r); }
    const by = (x, y) => x.t - y.t;
    return { farm: farm.sort(by), status: status.sort(by), res: res.sort(by) };
}
function groupBy(list, key) {
    const m = new Map();
    for (const r of list) { if (!m.has(r[key])) m.set(r[key], []); m.get(r[key]).push(r); }
    return m;
}

// Gaps in the heartbeat inside [from, to]. Before the first heartbeat is "no record yet", after the last one is "not looking now".
function observation(res, { from, to, intervalMs }) {
    if (!res.length) return { firstAt: null, lastAt: null, gaps: [], observedMs: 0, unobservedMs: 0, coveragePct: null, ofRangePct: null, from, to };
    const first = res[0].t; const last = res[res.length - 1].t;
    const start = Math.max(from, first);
    const lim = 3 * intervalMs;
    const gaps = [];
    for (let i = 1; i < res.length; i++) {
        if (res[i].t - res[i - 1].t > lim) { const a = Math.max(res[i - 1].t, start); const b = Math.min(res[i].t, to); if (b > a) gaps.push({ from: a, to: b, ongoing: false }); }
    }
    if (to - last > lim && to > start) gaps.push({ from: Math.max(last, start), to, ongoing: true });
    const span = Math.max(0, to - start);
    const unobserved = Math.min(span, gaps.reduce((s, g) => s + (g.to - g.from), 0));
    return { firstAt: first, lastAt: last, gaps: gaps.slice(-50), observedMs: span - unobserved, unobservedMs: unobserved, coveragePct: span > 0 ? Math.round(((span - unobserved) / span) * 100) : null, ofRangePct: to > from ? Math.round(((span - unobserved) / (to - from)) * 100) : null, from: start, to };
}

// Per account and game: how much "drops remaining" went DOWN between consecutive lists (a decrease seen in the data), how much went up, and
// which games left the list. Lists are only compared with the one before them for the same account.
function dropFlow(farm, from) {
    const perGame = new Map(); const perAccount = new Map();
    const game = (appid) => { let g = perGame.get(appid); if (!g) { g = { appid, observedDecrease: 0, increases: 0, leftList: 0, leftDrops: 0 }; perGame.set(appid, g); } return g; };
    for (const [a, list] of groupBy(farm.filter((r) => Array.isArray(r.g)), 'a')) {
        let prev = null;
        for (const r of list) {
            const cur = new Map(r.g.map((g) => [g[0], g[1]]));
            if (prev && r.t >= from) {
                for (const [appid, was] of prev) {
                    if (!cur.has(appid)) { if (was > 0) { const g = game(appid); g.leftList++; g.leftDrops += was; } continue; }
                    const now = cur.get(appid);
                    if (now < was) {
                        game(appid).observedDecrease += was - now;
                        const pa = perAccount.get(a) || { observedDecrease: 0 }; pa.observedDecrease += was - now; perAccount.set(a, pa);
                    } else if (now > was) game(appid).increases += now - was;
                }
            }
            prev = cur;
        }
    }
    return { perGame, perAccount };
}

// Events that look like trouble: the account status entered a problem state, or a farm reading began to fail.
function problemEvents(farm, status, from, to) {
    const out = [];
    for (const r of status) if (r.t >= from && r.t <= to && classOf(r.s) === 'problem') out.push({ t: r.t, a: r.a, kind: 'status:' + r.s });
    for (const [a, list] of groupBy(farm, 'a')) {
        let failing = false;
        for (const r of list) {
            const bad = r.en === true && r.e !== null;
            if (bad && !failing && r.t >= from && r.t <= to) out.push({ t: r.t, a, kind: 'read-error' });
            if (r.e === null || r.en !== true) failing = false; else if (bad) failing = true;
        }
    }
    return out.sort((x, y) => x.t - y.t);
}

// How often trouble began while the host was busy, next to how often the host was busy at all. A co-occurrence, not a cause.
function correlate(events, res, { memLimit = 85, loadLimit = null, windowMs = 10 * 60000 } = {}) {
    const high = (r) => (Number.isFinite(r.mu) && r.mu >= memLimit) || (loadLimit !== null && Number.isFinite(r.l1) && r.l1 >= loadLimit);
    const samples = res.filter((r) => Number.isFinite(r.mu) || Number.isFinite(r.l1));
    let withSample = 0; let highAtEvent = 0; let j = 0; let nearest = null;
    for (const e of events) {
        while (j < samples.length && samples[j].t <= e.t) { nearest = samples[j]; j++; }
        if (nearest && e.t - nearest.t <= windowMs) { withSample++; if (high(nearest)) highAtEvent++; }
    }
    const baseline = samples.length ? pct(samples.filter(high).length, samples.length) : null;
    const enough = withSample >= MIN_EVENTS;
    return {
        enough, events: events.length, withSample, memLimit, loadLimit,
        highAtEventPct: enough ? pct(highAtEvent, withSample) : null, highShareOfSamplesPct: baseline,
        note: enough ? 'Compare the two percentages: if they are close, the host load says little about these events. This counts what happened together; it does not show a cause.' : 'Fewer than ' + MIN_EVENTS + ' events with a host sample nearby (' + withSample + '): not enough to say anything.'
    };
}

function buckets(spec, to) {
    const n = Math.round(spec.ms / spec.bucketMs);
    return Array.from({ length: n }, (_, i) => ({ from: to - spec.ms + i * spec.bucketMs, to: to - spec.ms + (i + 1) * spec.bucketMs }));
}

// Series for the charts. A bucket without any data is null, never 0.
function series(farm, status, res, events, spec, to) {
    const bs = buckets(spec, to);
    const byAcc = groupBy(farm.filter(isValid), 'a');
    return bs.map((b) => {
        let total = 0; let all = byAcc.size > 0;
        for (const list of byAcc.values()) { let pick = null; for (let i = list.length - 1; i >= 0; i--) if (list[i].t < b.to) { pick = list[i]; break; } if (pick && b.to - pick.t <= Math.max(6 * HOUR, spec.bucketMs)) total += pick.d; else all = false; }
        const reads = farm.filter((r) => r.t >= b.from && r.t < b.to && r.en === true);
        const rs = res.filter((r) => r.t >= b.from && r.t < b.to);
        return {
            from: b.from, to: b.to,
            dropsLeftTotal: all ? total : null,
            validReadPct: reads.length ? pct(reads.filter(isValid).length, reads.length) : null,
            problems: rs.length || reads.length ? events.filter((e) => e.t >= b.from && e.t < b.to).length : null,
            memUsedPct: avg(rs.map((r) => r.mu)), load1: avg(rs.map((r) => r.l1)), cpuPct: avg(rs.map((r) => r.cpu)),
            observed: rs.length > 0
        };
    });
}

function accountRow(id, label, list, statusList, { from, to, staleMs, flow }) {
    const inRange = list.filter((r) => r.t >= from && r.t <= to && r.en === true);
    const valid = inRange.filter(isValid);
    const lastRec = list[list.length - 1] || null;
    const lastValid = [...list].reverse().find(isValid) || null;
    const errors = new Map();
    for (const r of inRange) if (r.e !== null) errors.set(r.e, (errors.get(r.e) || 0) + 1);
    let run = 0; for (let i = list.length - 1; i >= 0 && list[i].en === true && list[i].e !== null; i--) run++;
    const lastStatus = statusList.length ? statusList[statusList.length - 1] : null;
    const age = lastValid ? to - lastValid.t : null;
    const reliability = !lastValid ? 'unknown' : (run >= 3 ? 'failing' : (age > staleMs ? 'stale' : 'good'));
    const probs = {}; for (const r of statusList) if (r.t >= from && r.t <= to && classOf(r.s) === 'problem') probs[r.s] = (probs[r.s] || 0) + 1;
    const f = flow.perAccount.get(id);
    return {
        accountId: id, label: label || null, farming: lastRec ? lastRec.en === true : null, status: lastStatus ? lastStatus.s : null,
        dropsLeft: lastValid ? lastValid.d : null, lastValidAt: lastValid ? lastValid.t : null, lastValidAgeMs: age, reliability,
        readings: { total: inRange.length, valid: valid.length, failed: inRange.length - valid.length, validPct: pct(valid.length, inRange.length) },
        errors: [...errors].sort((x, y) => y[1] - x[1]).slice(0, 5).map(([text, count]) => ({ text, count })),
        errorRuns: errorHistory(list.filter((r) => r.t >= from), 10),
        problemStatuses: probs,
        observedDecrease: f ? f.observedDecrease : 0,
        games: gameTable(list, from, to)
    };
}

// range: '7d' | '30d' | '90d'. accounts (optional): a list of account ids (a "group" chosen by you; VSA groups are not readable by modules).
function overview(records, { range = '7d', now, labels = {}, intervalMs = 5 * 60000, accounts = null, staleHours = 3, memLimit = 85, loadLimit = null }) {
    const spec = RANGES[range];
    if (!spec) throw new RangeError('range must be one of ' + Object.keys(RANGES).join(', '));
    if (!Number.isFinite(staleHours) || staleHours < 1 || staleHours > 720) throw new RangeError('staleHours must be from 1 to 720');
    if (!Number.isFinite(memLimit) || memLimit < 1 || memLimit > 100) throw new RangeError('memLimit must be from 1 to 100');
    if (loadLimit !== null && (!Number.isFinite(loadLimit) || loadLimit <= 0 || loadLimit > 1000)) throw new RangeError('loadLimit must be a positive number');
    const from = now - spec.ms;
    const want = accounts ? new Set(accounts) : null;
    const s = split(records);
    const farm = want ? s.farm.filter((r) => want.has(r.a)) : s.farm;
    const status = want ? s.status.filter((r) => want.has(r.a)) : s.status;
    const flow = dropFlow(farm, from);
    const obs = observation(s.res, { from, to: now, intervalMs });
    const events = problemEvents(farm, status, from, now);
    const farmBy = groupBy(farm, 'a'); const statBy = groupBy(status, 'a');
    const rows = [...farmBy].map(([id, list]) => accountRow(id, labels[id], list, statBy.get(id) || [], { from, to: now, staleMs: staleHours * HOUR, flow }))
        .sort((a, b) => String(a.label || a.accountId).localeCompare(String(b.label || b.accountId)));
    // per game across accounts, from each account's latest list
    const games = new Map();
    for (const r of rows) for (const g of r.games) {
        const x = games.get(g.appid) || { appid: g.appid, accounts: 0, farming: 0, dropsRemaining: 0, unknown: 0, done: 0 };
        x.accounts++; if (g.status === 'farming') x.farming++; if (g.status === 'done') x.done++; if (Number.isInteger(g.dropsRemaining)) x.dropsRemaining += g.dropsRemaining; else x.unknown++;
        games.set(g.appid, x);
    }
    for (const g of games.values()) { const f = flow.perGame.get(g.appid); g.observedDecrease = f ? f.observedDecrease : 0; g.leftList = f ? f.leftList : 0; g.leftDrops = f ? f.leftDrops : 0; g.increases = f ? f.increases : 0; }
    const known = rows.length > 0 && rows.every((r) => r.dropsLeft !== null);
    const lastSample = s.res.length ? s.res[s.res.length - 1].t : null;
    const reasons = [];
    let level = 'ok';
    if (!records.length || !s.res.length) { level = 'no-data'; reasons.push('nothing recorded yet'); }
    else {
        if (now - lastSample > 3 * intervalMs) { level = 'stale'; reasons.push('the last look was ' + Math.round((now - lastSample) / 60000) + ' min ago'); }
        if (obs.ofRangePct !== null && obs.ofRangePct < 80) { if (level === 'ok') level = 'partial'; reasons.push('only ' + obs.ofRangePct + '% of the range was observed' + (obs.coveragePct !== null && obs.coveragePct >= 80 ? ' (the history is shorter than the range)' : '')); }
        if (rows.some((r) => r.reliability === 'unknown')) { if (level === 'ok') level = 'partial'; reasons.push('some accounts have no valid reading yet'); }
    }
    return {
        range, from, to: now, origin: NOT_FROM_STEAM,
        reliability: { level, reasons, lastLookAt: lastSample, ageMinutes: lastSample ? Math.round((now - lastSample) / 60000) : null },
        observation: obs,
        totals: { accounts: rows.length, dropsLeft: known ? rows.reduce((n, r) => n + r.dropsLeft, 0) : null, dropsLeftNote: known ? null : 'Not every account has a valid reading, so there is no total (a missing reading is not zero).', observedDecrease: rows.reduce((n, r) => n + r.observedDecrease, 0), problemEvents: events.length, observedDecreaseNote: 'Drops remaining that went down between two lists. A change in Steam\'s data: it does not prove that a card reached an inventory.' },
        accounts: rows,
        games: [...games.values()].sort((a, b) => b.dropsRemaining - a.dropsRemaining || a.appid - b.appid).slice(0, 300),
        correlation: correlate(events, s.res, { memLimit, loadLimit }),
        series: series(farm, status, s.res, events, spec, now),
        hasData: records.length > 0
    };
}

module.exports = { RANGES, NOT_FROM_STEAM, MIN_EVENTS, split, observation, dropFlow, problemEvents, correlate, series, overview, groupBy };
