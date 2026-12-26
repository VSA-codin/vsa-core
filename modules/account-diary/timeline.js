/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Pure functions: events in, time segments and totals out.
//
// Events (one JSON line each):  { t, a, k: 's', s: status }   the account's status as VSA Core reported it, written only when it changed
//                               { t, k: 'g', u }              a gap in the observation from t to u (this module or VSA was not running)
// Time covered by a gap is "unobserved": it is not online and not offline. The status 'absent' means VSA Core did not list the account;
// that is neither "logged out" nor a problem.

const MINUTE = 60000;
const PROBLEM = Object.freeze(['reconnecting', 'blocked', 'needs-login']);
const NEUTRAL = Object.freeze(['queued', 'connecting', 'paused', 'stopped']);
const RANGES = Object.freeze({ '24h': 24 * 3600000, '7d': 7 * 24 * 3600000, '30d': 30 * 24 * 3600000, '90d': 90 * 24 * 3600000 });

function classOf(status) {
    if (status === 'online') return 'ok';
    if (PROBLEM.includes(status)) return 'problem';
    if (status === 'absent') return 'absent';
    if (status === 'unobserved') return 'unobserved';
    return 'neutral';
}

// Cuts [from, to) by the gaps and returns [{ from, to, gap }] in order.
function splitByGaps(from, to, gaps) {
    const out = [];
    let at = from;
    for (const g of gaps) {
        if (g.u <= at || g.t >= to) continue;
        if (g.t > at) out.push({ from: at, to: Math.min(g.t, to), gap: false });
        out.push({ from: Math.max(g.t, at), to: Math.min(g.u, to), gap: true });
        at = Math.min(g.u, to);
        if (at >= to) break;
    }
    if (at < to) out.push({ from: at, to, gap: false });
    return out.filter((s) => s.to > s.from);
}

// events: all stored events; range: key of RANGES; lastSeen: when the module last looked (the end of the last segment)
function build(events, { range, now, lastSeen }) {
    const span = RANGES[range];
    if (!span) throw new Error('unknown range');
    const to = Math.min(now, Number.isFinite(lastSeen) ? Math.max(lastSeen, 0) : now);
    const from = now - span;
    const gaps = events.filter((e) => e.k === 'g' && Number.isFinite(e.u) && e.u > e.t).sort((a, b) => a.t - b.t);
    const byAccount = new Map();
    for (const e of events) if (e.k === 's' && typeof e.a === 'string') { if (!byAccount.has(e.a)) byAccount.set(e.a, []); byAccount.get(e.a).push(e); }

    const accounts = [];
    for (const [id, list] of byAccount) {
        list.sort((a, b) => a.t - b.t);
        const segments = [];
        for (let i = 0; i < list.length; i++) {
            const start = list[i].t; const end = i + 1 < list.length ? list[i + 1].t : to;
            const a = Math.max(start, from); const b = Math.min(end, to);
            if (b <= a) continue;
            for (const part of splitByGaps(a, b, gaps)) segments.push({ from: part.from, to: part.to, status: part.gap ? 'unobserved' : list[i].s, cls: part.gap ? 'unobserved' : classOf(list[i].s) });
        }
        const totals = { observedMs: 0, onlineMs: 0, problemMs: 0, neutralMs: 0, absentMs: 0, unobservedMs: 0 };
        for (const s of segments) {
            const d = s.to - s.from;
            if (s.cls === 'unobserved') totals.unobservedMs += d;
            else if (s.cls === 'absent') totals.absentMs += d;
            else { totals.observedMs += d; if (s.cls === 'ok') totals.onlineMs += d; else if (s.cls === 'problem') totals.problemMs += d; else totals.neutralMs += d; }
        }
        // changes INTO a problem status, counted from the events themselves (only those inside the range and not the first look after a gap)
        const transitions = { reconnecting: 0, blocked: 0, 'needs-login': 0 };
        let prev = null;
        for (const e of list) {
            if (e.t >= from && e.t <= to && prev && prev.s !== e.s && !e.r && PROBLEM.includes(e.s)) transitions[e.s]++;
            prev = e;
        }
        // the longest stretch in problem statuses (they may change between each other), never across a gap
        let longest = 0; let run = 0;
        for (const s of segments) {
            if (s.cls === 'problem') { run += s.to - s.from; if (run > longest) longest = run; } else run = 0;
        }
        let last = null;
        for (const e of list) if (e.t <= now) last = e;
        accounts.push({
            accountId: id, current: last ? last.s : null, currentSince: last ? last.t : null,
            segments, totals, transitions, longestProblemMs: longest,
            // share of the OBSERVED time the account was online; null when nothing was observed
            uptimePct: totals.observedMs > 0 ? Math.round((totals.onlineMs / totals.observedMs) * 1000) / 10 : null,
            disconnects: transitions.reconnecting + transitions.blocked + transitions['needs-login'],
            events: list.filter((e) => e.t >= from).slice(-60).map((e) => ({ t: e.t, status: e.s, resumed: Boolean(e.r) }))
        });
    }
    return { range, from, to, gaps: gaps.filter((g) => g.u > from && g.t < to).map((g) => ({ from: Math.max(g.t, from), to: Math.min(g.u, to) })), accounts };
}

// ---- notes by the owner (spec 23.3) ----
// { t, k: 'n', a, c: category, x: text } is a note; { t, k: 'x', ref: noteTime } removes the note written at that time (the file is append-only).
const CATEGORIES = Object.freeze(['login', 'network', 'steam-outage', 'host', 'maintenance', 'other']);
const MAX_NOTE = 200;

function cleanNote(input) {
    if (!input || typeof input !== 'object') throw new RangeError('give a note');
    if (!CATEGORIES.includes(input.category)) throw new RangeError('category must be one of ' + CATEGORIES.join(', '));
    if (typeof input.text !== 'string') throw new RangeError('text must be a string');
    const text = input.text.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text || text.length > MAX_NOTE) throw new RangeError('text must be 1 to ' + MAX_NOTE + ' characters');
    return { category: input.category, text };
}

// Notes that were not removed, oldest first. filter: { accountId, category, from, to }.
function activeNotes(events, { accountId = null, category = null, from = -Infinity, to = Infinity } = {}) {
    const removed = new Set(events.filter((e) => e.k === 'x').map((e) => e.ref));
    return events.filter((e) => e.k === 'n' && !removed.has(e.t) && e.t >= from && e.t <= to && (!accountId || e.a === accountId) && (!category || e.c === category))
        .sort((a, b) => a.t - b.t).map((e) => ({ id: e.t, at: e.t, accountId: e.a, category: e.c, text: e.x }));
}

// Descriptive only: at which UTC hour of the day the changes INTO a problem status happened most often. Needs at least 3 such changes at
// the same hour; it says what was seen, it does not predict anything.
function patterns(events, { from, to, minCount = 3 }) {
    const per = new Map();
    const byAcc = new Map();
    for (const e of events) if (e.k === 's' && typeof e.a === 'string') { if (!byAcc.has(e.a)) byAcc.set(e.a, []); byAcc.get(e.a).push(e); }
    for (const [id, list] of byAcc) {
        list.sort((a, b) => a.t - b.t);
        let prev = null;
        for (const e of list) {
            if (e.t >= from && e.t <= to && prev && prev.s !== e.s && !e.r && PROBLEM.includes(e.s)) {
                const h = new Date(e.t).getUTCHours();
                const m = per.get(id) || { total: 0, hours: new Array(24).fill(0) };
                m.total++; m.hours[h]++; per.set(id, m);
            }
            prev = e;
        }
    }
    const out = [];
    for (const [accountId, m] of per) {
        const top = Math.max(...m.hours);
        if (top >= minCount) out.push({ accountId, kind: 'hour-of-day-utc', hour: m.hours.indexOf(top), count: top, of: m.total });
    }
    return out;
}

// Share of the range that was watched at all (observed or reported absent). The rest is gap: unknown, not offline.
function coveragePct(account, from, to) {
    const span = to - from;
    if (!(span > 0)) return null;
    const t = account.totals;
    return Math.max(0, Math.min(100, Math.round(((t.observedMs + t.absentMs) / span) * 1000) / 10));
}

module.exports = { cleanNote, activeNotes, patterns, coveragePct, CATEGORIES, MAX_NOTE, build, classOf, splitByGaps, RANGES, PROBLEM, NEUTRAL, MINUTE };
