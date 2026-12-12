/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Farm history (spec 13.1, 13.3): what each reading of the badge page gave, and how the number of drops left changed between two good readings.
// Keyed by the same masked account label the panel and stats.json use (never the login). Only counts and app ids are stored: no names, no cookies, no ids of accounts.
//
// Honest limits:
//  - A drop of "drops left" between two readings means the page now says fewer drops are left. It is not proof that a card was received (a card may have been
//    used up, a page may be stale), so the change is recorded as "drops-left decreased" and nothing claims "you got a card".
//  - No forecast of when farming will finish is made anywhere: card drops are random, and no measurement here supports one.
//  - A reading that was not understood is a failed reading with its own entry. It never becomes "0 drops" and never replaces the last good reading.
//  - "Structure change suspected" is a heuristic: the last good reading had several rows and the newest one has none, or none understood.

const fs = require('fs');
const path = require('path');
const { writeAtomic } = require('./atomic-write');

const FILE = 'farm-history.json';
const MAX_READINGS = 100;
const MAX_CHANGES = 300;
const MAX_ACCOUNTS = 64;
const MAX_GAMES = 2000;

const safeLabel = (l) => String(l).replace(/[\u0000-\u001f]/g, ' ').slice(0, 40);

function emptyAccount() { return { readings: [], changes: [], last: null }; }

function sanitize(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || !raw.accounts || typeof raw.accounts !== 'object') return out;
    for (const [label, a] of Object.entries(raw.accounts).slice(0, MAX_ACCOUNTS)) {
        if (!a || typeof a !== 'object') continue;
        const acc = emptyAccount();
        acc.readings = (Array.isArray(a.readings) ? a.readings : []).filter((r) => r && Number.isFinite(r.at) && typeof r.kind === 'string').slice(-MAX_READINGS);
        acc.changes = (Array.isArray(a.changes) ? a.changes : []).filter((c) => c && Number.isFinite(c.at) && Number.isInteger(c.appid)).slice(-MAX_CHANGES);
        if (a.last && typeof a.last === 'object' && a.last.drops && typeof a.last.drops === 'object' && Number.isFinite(a.last.at)) {
            const drops = {}; for (const [k, v] of Object.entries(a.last.drops).slice(0, MAX_GAMES)) if (/^\d+$/.test(k) && Number.isInteger(v) && v >= 0) drops[k] = v;
            acc.last = { at: a.last.at, rows: Number.isInteger(a.last.rows) ? a.last.rows : Object.keys(drops).length, drops, unknown: Array.isArray(a.last.unknown) ? a.last.unknown.filter(Number.isInteger).slice(0, MAX_GAMES) : [] };
        }
        out[safeLabel(label)] = acc;
    }
    return out;
}

function createFarmHistory({ dir = null, now = Date.now } = {}) {
    const file = dir ? path.join(dir, FILE) : null;
    let accounts = {}; let dirty = false;
    if (file) { try { accounts = sanitize(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (err) { /* first run or unreadable: start empty (the file is only history) */ } }
    const get = (label) => { const l = safeLabel(label); if (!accounts[l]) { if (Object.keys(accounts).length >= MAX_ACCOUNTS) return null; accounts[l] = emptyAccount(); } return accounts[l]; };

    // result: what fetchBadges returned; error: text when the reading failed (a thrown error). parserVersion: badges.PARSER_VERSION.
    function record(label, { result = null, error = null, parserVersion = null } = {}) {
        const a = get(label); if (!a) return null;
        const at = now();
        let reading;
        if (!result) reading = { at, kind: 'error', note: String(error || 'not read').replace(/[A-Za-z0-9_+/=-]{24,}/g, '[hidden]').slice(0, 120), parserVersion };
        else {
            const list = Array.isArray(result.badges) ? result.badges : [];
            const rows = Number.isInteger(result.rows) ? result.rows : list.length;
            const unrecognized = Number.isInteger(result.unrecognized) ? result.unrecognized : 0;
            const understood = list.filter((b) => b && Number.isInteger(b.appid) && Number.isInteger(b.dropsRemaining));
            if (rows === 0 || list.length === 0) reading = { at, kind: 'unreadable', rows, games: 0, unrecognized, note: 'no game rows', parserVersion };
            else if (understood.length === 0) reading = { at, kind: 'unreadable', rows, games: 0, unrecognized, note: 'no row understood', parserVersion };
            else reading = { at, kind: unrecognized > 0 ? 'partial' : 'ok', rows, games: understood.length, unrecognized, dropsLeft: understood.reduce((s, b) => s + Math.max(0, b.dropsRemaining), 0), parserVersion };
            if (reading.kind === 'ok' || reading.kind === 'partial') {
                const drops = {}; for (const b of understood.slice(0, MAX_GAMES)) drops[b.appid] = Math.max(0, b.dropsRemaining);
                const unknown = list.filter((b) => b && Number.isInteger(b.appid) && !Number.isInteger(b.dropsRemaining)).map((b) => b.appid).slice(0, MAX_GAMES);
                if (a.last) {
                    for (const [k, v] of Object.entries(drops)) {
                        const before = a.last.drops[k];
                        if (before === undefined) a.changes.push({ at, appid: Number(k), type: 'appeared', from: null, to: v });
                        else if (v < before) a.changes.push({ at, appid: Number(k), type: 'drops-left-decreased', from: before, to: v });
                        else if (v > before) a.changes.push({ at, appid: Number(k), type: 'drops-left-increased', from: before, to: v });
                    }
                    for (const [k, v] of Object.entries(a.last.drops)) if (drops[k] === undefined && !unknown.includes(Number(k))) a.changes.push({ at, appid: Number(k), type: 'not-listed-any-more', from: v, to: null });
                }
                a.last = { at, rows, drops, unknown };
                a.changes = a.changes.slice(-MAX_CHANGES);
            }
        }
        a.readings.push(reading); a.readings = a.readings.slice(-MAX_READINGS);
        dirty = true;
        return reading;
    }

    // -> what the panel and CLI show for one account. Everything here is derived from recorded readings.
    function status(label) {
        const a = accounts[safeLabel(label)];
        if (!a || !a.readings.length) return { known: false, lastReadingAt: null, lastGoodAt: null, consecutiveFailures: 0, successRate: null, structureChangeSuspected: false, note: 'no reading recorded yet' };
        const good = a.readings.filter((r) => r.kind === 'ok' || r.kind === 'partial');
        let fails = 0; for (let i = a.readings.length - 1; i >= 0 && !(a.readings[i].kind === 'ok' || a.readings[i].kind === 'partial'); i--) fails++;
        const newest = a.readings[a.readings.length - 1];
        const lastGood = good.length ? good[good.length - 1] : null;
        const structure = Boolean(newest.kind === 'unreadable' && lastGood && lastGood.rows >= 3);
        const parsers = [...new Set(a.readings.map((r) => r.parserVersion).filter((v) => v !== null && v !== undefined))];
        return {
            known: true, lastReadingAt: newest.at, lastGoodAt: lastGood ? lastGood.at : null, lastKind: newest.kind, consecutiveFailures: fails,
            successRate: Math.round((good.length / a.readings.length) * 100), readingsKept: a.readings.length,
            structureChangeSuspected: structure, parserVersions: parsers,
            note: structure ? 'the last good reading had ' + lastGood.rows + ' rows and the newest has none that can be read: Steam may have changed the page (or the profile became private)' : (fails ? fails + ' failed reading(s) in a row; the numbers shown are from the last good reading' : 'last reading understood')
        };
    }

    // Completion report from the last GOOD reading. No forecast.
    function completion(label) {
        const a = accounts[safeLabel(label)];
        if (!a || !a.last) return { known: false, note: 'no good reading recorded: completion is UNKNOWN, not 0' };
        const entries = Object.entries(a.last.drops);
        const withDrops = entries.filter(([, v]) => v > 0);
        return {
            known: true, basedOn: a.last.at, games: entries.length + a.last.unknown.length, gamesWithDrops: withDrops.length, gamesFinished: entries.length - withDrops.length,
            gamesUnknown: a.last.unknown.length, dropsLeft: withDrops.reduce((s, [, v]) => s + v, 0),
            decreasesRecorded: a.changes.filter((c) => c.type === 'drops-left-decreased').length,
            note: 'Counts come from the page as read at the time shown. Unknown games are not counted as finished. No finishing time is estimated: drops are random.'
        };
    }

    function changesOf(label, { limit = 50, appid = null } = {}) {
        const a = accounts[safeLabel(label)]; if (!a) return [];
        return a.changes.filter((c) => appid === null || c.appid === appid).slice(-limit);
    }
    function readingsOf(label, { limit = 50 } = {}) { const a = accounts[safeLabel(label)]; return a ? a.readings.slice(-limit) : []; }
    function labels() { return Object.keys(accounts); }

    // Export without secrets: only labels (masked as everywhere), app ids, counts and times.
    function exportData({ label = null, format = 'json' } = {}) {
        const names = label ? [safeLabel(label)] : labels();
        const rows = [];
        for (const l of names) { const a = accounts[l]; if (!a) continue; for (const c of a.changes) rows.push({ account: l, at: new Date(c.at).toISOString(), appid: c.appid, type: c.type, from: c.from, to: c.to }); }
        if (format === 'csv') return ['account,at,appid,type,from,to'].concat(rows.map((r) => [r.account, r.at, r.appid, r.type, r.from === null ? '' : r.from, r.to === null ? '' : r.to].map((x) => (/[",\n]/.test(String(x)) ? '"' + String(x).replace(/"/g, '""') + '"' : x)).join(','))).join('\n') + '\n';
        return JSON.stringify({ note: 'Changes in "drops left" between readings of the badge page. Not proof that a card was received.', changes: rows }, null, 2) + '\n';
    }

    function forget(label) { const l = safeLabel(label); if (accounts[l]) { delete accounts[l]; dirty = true; return true; } return false; }
    function save() {
        if (!dirty || !file) return;
        writeAtomic(file, JSON.stringify({ version: 1, accounts }) + '\n', { mode: 0o600 });
        dirty = false;
    }
    return { record, status, completion, changesOf, readingsOf, labels, exportData, forget, save };
}

module.exports = { createFarmHistory, FILE, MAX_READINGS, MAX_CHANGES };
