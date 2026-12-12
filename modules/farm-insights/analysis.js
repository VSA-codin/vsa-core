/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Pure functions: history records in, numbers out. No files, no clock of their own (the time is passed in), so they are checked without the program.
//
// A record: { t: when this module looked, a: opaque account id, c: when VSA Core last read the badges page (ms) or null,
//             d: card drops left or null, e: error text or null, en: farming switched on, m: mode, g?: [[appid, dropsRemaining, hours, playing 0/1]] }
// A VALID reading has no error, a number for d, and farming switched on. Everything else is "no reading": it is never counted as zero drops.

const HOUR = 3600000;
const RANGES = Object.freeze({ '24h': { ms: 24 * HOUR, buckets: 48 }, '7d': { ms: 7 * 24 * HOUR, buckets: 56 }, '30d': { ms: 30 * 24 * HOUR, buckets: 60 } });

const isValid = (r) => r.e === null && Number.isInteger(r.d) && r.d >= 0 && r.en === true;

function byAccount(records) {
    const map = new Map();
    for (const r of records) { if (!map.has(r.a)) map.set(r.a, []); map.get(r.a).push(r); }
    for (const list of map.values()) list.sort((x, y) => x.t - y.t);
    return map;
}

// Latest games list at or before `until`, taken from the records that carry one.
function gamesAt(list, until) {
    for (let i = list.length - 1; i >= 0; i--) if (list[i].t <= until && Array.isArray(list[i].g)) return { at: list[i].t, games: list[i].g };
    return null;
}

function gameTable(list, from, now) {
    const latest = gamesAt(list, now);
    const rows = [];
    const seen = new Set();
    if (latest) {
        for (const [appid, drops, hours, playing] of latest.games) { seen.add(appid); rows.push({ appid, dropsRemaining: drops, hours, status: playing ? 'farming' : (drops > 0 ? 'waiting' : 'done'), since: null }); }
    }
    // games that were in an earlier list of the range and are no longer in the latest one: finished (or removed from the list by Steam)
    const earlier = list.filter((r) => Array.isArray(r.g) && r.t >= from && (!latest || r.t < latest.at));
    const finished = new Map();
    for (const r of earlier) for (const [appid, drops] of r.g) if (!seen.has(appid) && drops > 0) finished.set(appid, r.t);
    if (latest) for (const [appid, t] of finished) rows.push({ appid, dropsRemaining: 0, hours: null, status: 'done', since: t });
    return rows.sort((a, b) => (a.status === 'farming' ? 0 : a.status === 'waiting' ? 1 : 2) - (b.status === 'farming' ? 0 : b.status === 'waiting' ? 1 : 2) || b.dropsRemaining - a.dropsRemaining || a.appid - b.appid);
}

function anomalies(list, now, { staleMs = 3 * HOUR, stallMs = 24 * HOUR, jump = 10, errorRun = 3 } = {}) {
    const out = [];
    if (!list.length) return out;
    const last = list[list.length - 1];
    if (last.en === true) {
        const lastRead = last.c;
        if (!Number.isFinite(lastRead)) out.push({ kind: 'never-read', since: last.t });
        else if (now - lastRead > staleMs) out.push({ kind: 'stale', since: lastRead });
    }
    let run = 0; let runStart = null;
    for (let i = list.length - 1; i >= 0 && list[i].e !== null && list[i].en === true; i--) { run++; runStart = list[i].t; }
    if (run >= errorRun) out.push({ kind: 'errors', count: run, since: runStart, error: last.e });
    const valid = list.filter(isValid);
    for (let i = valid.length - 1; i > 0; i--) {
        if (valid[i].d - valid[i - 1].d >= jump) { out.push({ kind: 'jump', from: valid[i - 1].d, to: valid[i].d, at: valid[i].t }); break; }
    }
    if (valid.length >= 2) {
        const tail = valid[valid.length - 1];
        let i = valid.length - 1;
        while (i > 0 && valid[i - 1].d === tail.d) i--;
        const since = valid[i].t;
        if (tail.d > 0 && last.en === true && tail.t - since >= stallMs && last.e === null) out.push({ kind: 'stalled', drops: tail.d, since });
    }
    return out;
}

// Rough speed of the observed decrease over the last 24 hours. An estimate, labelled as such by the page; null when it cannot be told.
function estimate(list, now) {
    const pts = list.filter(isValid).filter((r) => r.t >= now - 24 * HOUR);
    if (pts.length < 3) return null;
    const first = pts[0]; const last = pts[pts.length - 1];
    const hours = (last.t - first.t) / HOUR;
    if (hours < 1 || last.d >= first.d) return null;
    const perHour = (first.d - last.d) / hours;
    if (!(perHour > 0.01)) return null;
    const left = last.d / perHour;
    return left > 24 * 90 ? null : { perHour: Math.round(perHour * 100) / 100, hoursLeft: Math.round(left * 10) / 10 };
}

// The alert thresholds the owner may change (hours for stale/stalled, a number of drops for a jump, a count of errors in a row).
const THRESHOLD_LIMITS = Object.freeze({ staleHours: [1, 72, 3], stallHours: [6, 240, 24], jump: [1, 1000, 10], errorRun: [2, 50, 3] });
function cleanThresholds(input) {
    const out = {};
    for (const [key, [min, max, def]] of Object.entries(THRESHOLD_LIMITS)) {
        const v = input && Object.prototype.hasOwnProperty.call(input, key) ? input[key] : def;
        if (!Number.isFinite(v) || v < min || v > max) throw new RangeError(key + ' must be a number from ' + min + ' to ' + max);
        out[key] = v;
    }
    return { staleMs: out.staleHours * HOUR, stallMs: out.stallHours * HOUR, jump: out.jump, errorRun: out.errorRun, values: out };
}

// Runs of readings that failed, oldest first (the last `limit` runs). A run ends at the next reading without an error.
function errorHistory(list, limit = 20) {
    const runs = []; let cur = null;
    for (const r of list) {
        if (r.en === true && r.e !== null) { if (!cur) { cur = { from: r.t, to: r.t, count: 0, error: r.e }; runs.push(cur); } cur.to = r.t; cur.count++; cur.error = r.e; }
        else if (r.e === null) cur = null;
    }
    return runs.slice(-limit);
}

// Changes of the drop count between two valid readings (never a change that involves a missing reading).
function dropChanges(list, from, limit = 50) {
    const valid = list.filter(isValid); const out = [];
    for (let i = 1; i < valid.length; i++) if (valid[i].t >= from && valid[i].d !== valid[i - 1].d) out.push({ at: valid[i].t, from: valid[i - 1].d, to: valid[i].d });
    return out.slice(-limit);
}

// What the last stored reading said about the parser (record field p: s status, v validation, pv parser version, sc structure change suspected, f failures in a row).
function parserStatus(last) {
    const p = last && last.p;
    if (!p || typeof p !== 'object') return null;
    return { status: p.s || null, validation: p.v || null, parserVersion: Number.isFinite(p.pv) ? p.pv : null, structureChangeSuspected: p.sc === true, failuresInARow: Number.isFinite(p.f) ? p.f : null };
}

// report(records, { range, now, labels, carryMs, thresholds, freshHours, estimates })
function report(records, { range = '7d', now, labels = {}, carryMs = 6 * HOUR, thresholds = null, freshHours = null, estimates = false }) {
    const spec = RANGES[range];
    if (!spec) throw new Error('unknown range');
    const th = cleanThresholds(thresholds);
    if (freshHours !== null && (!Number.isFinite(freshHours) || freshHours < 1 || freshHours > 24 * 90)) throw new RangeError('freshHours must be a number from 1 to 2160');
    const from = now - spec.ms;
    const accounts = byAccount(records);
    const step = spec.ms / spec.buckets;
    const stamps = Array.from({ length: spec.buckets }, (_, i) => from + step * (i + 1));

    const rows = [];
    const perAccount = [];
    for (const [id, list] of accounts) {
        const inRange = list.filter((r) => r.t >= from && r.t <= now);
        const valids = list.filter(isValid);
        const lastValid = valids.length ? valids[valids.length - 1] : null;
        const lastRecord = list[list.length - 1];
        const rangeValid = inRange.filter(isValid);
        // value of this account at the end of each slice: its last valid reading, if it is not older than carryMs
        const values = stamps.map((end) => {
            let pick = null;
            for (let i = valids.length - 1; i >= 0; i--) if (valids[i].t <= end) { pick = valids[i]; break; }
            return pick && end - pick.t <= carryMs ? pick.d : null;
        });
        perAccount.push({ id, values });
        rows.push({
            accountId: id,
            label: labels[id] || null,
            farming: lastRecord.en === true,
            mode: lastRecord.m,
            dropsLeft: lastValid ? lastValid.d : null,
            lastValidAt: lastValid ? lastValid.t : null,
            lastCoreReadAt: Number.isFinite(lastRecord.c) ? lastRecord.c : null,
            lastError: lastRecord.e,
            errorSince: lastRecord.e !== null ? (() => { let t = lastRecord.t; for (let i = list.length - 1; i >= 0 && list[i].e !== null; i--) t = list[i].t; return t; })() : null,
            observedChange: rangeValid.length >= 2 ? rangeValid[rangeValid.length - 1].d - rangeValid[0].d : null,
            readingsInRange: rangeValid.length,
            estimate: estimates ? estimate(list, now) : null,
            anomalies: anomalies(list, now, { staleMs: th.staleMs, stallMs: th.stallMs, jump: th.jump, errorRun: th.errorRun }),
            parser: parserStatus(lastRecord),
            errorHistory: errorHistory(list.filter((r) => r.t >= from)),
            dropChanges: dropChanges(list, from),
            validShare: inRange.length ? Math.round((rangeValid.length / inRange.length) * 100) : null,
            games: gameTable(list, from, now)
        });
    }
    // The total only exists for a slice where EVERY account has a value; a missing reading is not counted as zero.
    const total = stamps.map((_, i) => (perAccount.length && perAccount.every((p) => p.values[i] !== null) ? perAccount.reduce((s, p) => s + p.values[i], 0) : null));
    const knownTotal = rows.every((r) => r.dropsLeft !== null) && rows.length ? rows.reduce((s, r) => s + r.dropsLeft, 0) : null;
    let shown = rows;
    let hiddenStale = 0;
    if (freshHours !== null) { shown = rows.filter((r) => r.lastValidAt !== null && now - r.lastValidAt <= freshHours * HOUR); hiddenStale = rows.length - shown.length; }
    // Completion: only what the readings show. An account without a valid reading is "unknown", never "done".
    const completion = {
        accounts: rows.length,
        done: rows.filter((r) => r.dropsLeft === 0 && r.farming).length,
        stillFarming: rows.filter((r) => r.dropsLeft !== null && r.dropsLeft > 0).length,
        unknown: rows.filter((r) => r.dropsLeft === null).length,
        gamesFinishedInRange: rows.reduce((n, r) => n + r.games.filter((g) => g.status === 'done').length, 0)
    };
    const comparison = rows.map((r) => ({ accountId: r.accountId, label: r.label, dropsLeft: r.dropsLeft, observedChange: r.observedChange, validShare: r.validShare, readingsInRange: r.readingsInRange })).sort((a, b) => (a.observedChange === null) - (b.observedChange === null) || (a.observedChange || 0) - (b.observedChange || 0));
    return {
        thresholds: th.values, freshHours, hiddenStale, completion, comparison,
        range, from, to: now,
        stamps,
        total,
        series: perAccount.map((p) => ({ accountId: p.id, label: labels[p.id] || null, values: p.values })),
        totalNow: knownTotal,
        lastValidAt: rows.length && rows.every((r) => r.lastValidAt !== null) ? Math.min(...rows.map((r) => r.lastValidAt)) : null,
        accounts: shown.sort((a, b) => String(a.label || a.accountId).localeCompare(String(b.label || b.accountId))),
        hasData: records.length > 0
    };
}

module.exports = { report, anomalies, estimate, cleanThresholds, errorHistory, dropChanges, parserStatus, THRESHOLD_LIMITS, gameTable, isValid, RANGES, HOUR };
