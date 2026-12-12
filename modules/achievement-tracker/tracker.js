/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Achievement Tracker (spec 22.2): progress of the games you track, from data you type or import. Nothing is read from a Steam profile, nothing is
// unlocked, changed or faked. Unlocked is true, false or null (not known). A percentage is shown as one number only when every achievement is
// known; otherwise it is a range (what is certain .. what it could be).

const { plainText, cleanLabel, parseAppId } = require('../_shared/text');
const { parseCsv, csvCell } = require('../_shared/csv');

const MAX_GAMES = 200;
const MAX_ACH = 500;
const MAX_IMPORT_BYTES = 400000;
const MAX_ROWS = 6000;
const FORMAT = 'vsa-core-achievements';
const DAY = 86400000;

class AchError extends Error {}
const fail = (m) => { throw new AchError(m); };

function cleanUnlocked(v) {
    if (v === null || v === undefined || v === '') return null;
    if (v === true || v === false) return v;
    const s = String(v).trim().toLowerCase();
    if (['1', 'true', 'yes', 'y', 'unlocked', 'tak'].includes(s)) return true;
    if (['0', 'false', 'no', 'n', 'locked', 'nie'].includes(s)) return false;
    if (['?', 'unknown', 'null'].includes(s)) return null;
    return fail('unlocked must be yes, no or empty (not known).');
}
function cleanDate(v, now) { if (v === undefined || v === null || v === '') return null; const s = String(v).trim(); const t = Date.parse(s + 'T12:00:00Z'); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(t)) fail('date must look like 2026-12-05.'); if (t > now + DAY) fail('A date in the future is not an unlock.'); return t; }
const achKey = (name) => plainText(cleanLabel(name, 120), 120).toLowerCase().replace(/\s+/g, ' ');

function newGame(appid, name, now) { return { appid, name: name || '', achievements: [], goal: null, createdAt: now, updatedAt: now, history: [] }; }

function upsertGame(existing, input, now) {
    const appid = parseAppId(input.appid);
    if (appid === null) fail('appid must be a positive whole number.');
    const g = existing ? Object.assign({}, existing) : newGame(appid, '', now);
    if (input.name !== undefined) g.name = plainText(cleanLabel(input.name, 120), 120);
    if (input.goal !== undefined) g.goal = cleanGoal(input.goal, now);
    g.updatedAt = now;
    return g;
}

// goal: { pct: 1..100, by: date|null }
function cleanGoal(v, now) {
    if (v === null || v === '') return null;
    if (!v || typeof v !== 'object') fail('A goal needs a percentage.');
    const pct = Number(v.pct);
    if (!Number.isFinite(pct) || pct < 1 || pct > 100) fail('The goal must be from 1 to 100 percent.');
    const by = v.by === null || v.by === undefined || v.by === '' ? null : (() => { const t = Date.parse(String(v.by).trim() + 'T12:00:00Z'); if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v.by).trim()) || !Number.isFinite(t)) fail('The goal date must look like 2026-12-05.'); return t; })();
    return { pct, by };
}

// updates: [{ name, unlocked, date, description }]. A new name is added; an existing one is changed. Names are the identity (case and spacing ignored).
function applyAchievements(game, updates, now, source = 'manual') {
    if (!Array.isArray(updates) || !updates.length) fail('Give at least one achievement.');
    const g = Object.assign({}, game, { achievements: game.achievements.map((a) => Object.assign({}, a)) });
    const seen = new Set();
    for (const u of updates) {
        if (!u || typeof u !== 'object') fail('An achievement must be an object.');
        const name = plainText(cleanLabel(u.name, 120), 120);
        if (!name) fail('An achievement needs a name.');
        const k = achKey(name);
        if (seen.has(k)) fail('The achievement "' + name + '" is given twice.');
        seen.add(k);
        let a = g.achievements.find((x) => achKey(x.name) === k);
        if (!a) { if (g.achievements.length >= MAX_ACH) fail('At most ' + MAX_ACH + ' achievements per game.'); a = { name, description: '', unlocked: null, unlockedAt: null, source: null, readAt: null }; g.achievements.push(a); }
        if (u.description !== undefined) a.description = plainText(String(u.description), 200);
        if (u.unlocked !== undefined) {
            const un = cleanUnlocked(u.unlocked);
            const date = u.date !== undefined && u.date !== '' ? cleanDate(u.date, now) : null;
            if (un !== a.unlocked || a.readAt === null) { a.unlocked = un; a.unlockedAt = un === true ? date : null; a.source = un === null ? null : source; a.readAt = un === null ? null : now; }
            else if (un === true && date !== null) a.unlockedAt = date;
        }
    }
    g.updatedAt = now;
    return g;
}

function progress(game) {
    const total = game.achievements.length;
    const unlocked = game.achievements.filter((a) => a.unlocked === true).length;
    const locked = game.achievements.filter((a) => a.unlocked === false).length;
    const unknown = total - unlocked - locked;
    const r = (n) => Math.round(n * 1000) / 10;
    return {
        total, unlocked, locked, unknown,
        pct: total === 0 || unknown > 0 ? null : r(unlocked / total),
        pctRange: total === 0 ? null : [r(unlocked / total), r((unlocked + unknown) / total)],
        complete: total === 0 ? null : (unknown > 0 ? (locked > 0 ? false : null) : locked === 0),
        missing: game.achievements.filter((a) => a.unlocked === false).map((a) => a.name),
        unknownNames: game.achievements.filter((a) => a.unlocked === null).map((a) => a.name)
    };
}

// How many more are needed for the goal: certain only when everything is known.
function goalState(game, now) {
    if (!game.goal) return null;
    const p = progress(game);
    if (p.total === 0) return { state: 'unknown', reason: 'no achievements entered yet', needed: null };
    const need = Math.ceil(game.goal.pct / 100 * p.total - 1e-9);
    const state = p.unlocked >= need ? 'reached' : (p.unknown > 0 && p.unlocked + p.unknown >= need ? 'unknown' : 'open');
    const late = game.goal.by !== null && now > game.goal.by + DAY && state !== 'reached';
    return { state, needed: Math.max(0, need - p.unlocked), by: game.goal.by, overdue: late, reason: state === 'unknown' ? 'some achievements are not known, so the goal cannot be confirmed' : null };
}

function snapshot(game, now) { const p = progress(game); return { t: now, appid: game.appid, total: p.total, unlocked: p.unlocked, unknown: p.unknown }; }
const sameSnapshot = (a, b) => a && b && ['appid', 'total', 'unlocked', 'unknown'].every((k) => a[k] === b[k]);

// Games side by side: numbers as they are; a game with nothing entered has no percentage.
function compare(games) {
    return games.map((g) => { const p = progress(g); return { appid: g.appid, name: g.name, total: p.total, unlocked: p.unlocked, unknown: p.unknown, pct: p.pct, pctRange: p.pctRange, complete: p.complete }; }).sort((a, b) => (b.pctRange ? b.pctRange[0] : -1) - (a.pctRange ? a.pctRange[0] : -1) || a.appid - b.appid);
}

// ---- import / export -------------------------------------------------------------------------------------------------------------------
// CSV columns: appid, game, achievement, unlocked, date, description. One row per achievement. A bad row refuses the whole file.
function csvToRows(text) {
    let rows; try { rows = parseCsv(text, { maxBytes: MAX_IMPORT_BYTES, maxRows: MAX_ROWS }); } catch (e) { fail(e.message); }
    if (rows.length < 2) fail('import: a header row and at least one row are expected.');
    const head = rows[0].map((h) => h.trim().toLowerCase());
    for (const need of ['appid', 'achievement']) if (!head.includes(need)) fail('import: the header needs a "' + need + '" column.');
    const known = ['appid', 'game', 'achievement', 'unlocked', 'date', 'description'];
    for (const h of head) if (h && !known.includes(h)) fail('import: unknown column "' + plainText(h, 30) + '".');
    return rows.slice(1).map((r) => { const get = (k) => { const x = head.indexOf(k); return x < 0 || r[x] === undefined ? '' : r[x].trim(); }; return { appid: get('appid'), game: get('game'), name: get('achievement'), unlocked: get('unlocked'), date: get('date'), description: get('description') }; });
}
function jsonToRows(text) {
    if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_IMPORT_BYTES) fail('import: at most ' + MAX_IMPORT_BYTES + ' bytes of text.');
    let v; try { v = JSON.parse(text); } catch (e) { fail('import: this is not valid JSON.'); }
    if (!v || v.format !== FORMAT || !Array.isArray(v.games)) fail('import: not a "' + FORMAT + '" file.');
    const rows = [];
    for (const g of v.games.slice(0, MAX_GAMES + 1)) {
        if (!g || typeof g !== 'object' || !Array.isArray(g.achievements)) fail('import: a game entry is not valid.');
        if (!g.achievements.length) rows.push({ appid: g.appid, game: g.name, gameOnly: true, goal: g.goal });
        for (const a of g.achievements) { if (!a || typeof a !== 'object') fail('import: an achievement is not valid.'); rows.push({ appid: g.appid, game: g.name, goal: g.goal, name: a.name, unlocked: a.unlocked, date: Number.isFinite(a.unlockedAt) ? new Date(a.unlockedAt).toISOString().slice(0, 10) : '', description: a.description }); }
        if (rows.length > MAX_ROWS) fail('import: at most ' + MAX_ROWS + ' achievements.');
    }
    return rows;
}

// -> a new map of games; throws (and the old map stays) on any bad row. A row without a game name keeps the name already known.
function applyRows(games, rows, now, source) {
    const next = Object.assign(Object.create(null), games);
    const byGame = new Map();
    rows.forEach((r, i) => {
        const appid = parseAppId(r.appid);
        if (appid === null) fail('import: row ' + (i + 2) + ': appid must be a positive whole number. (nothing was changed)');
        if (!byGame.has(appid)) byGame.set(appid, { name: r.game, list: [] });
        const e = byGame.get(appid); if (r.game && !e.name) e.name = r.game;
        if (r.goal !== undefined && r.goal !== null) e.goal = r.goal;
        if (r.gameOnly) return;
        e.list.push({ name: r.name, unlocked: r.unlocked, date: r.date, description: r.description });
    });
    if (Object.keys(next).length + [...byGame.keys()].filter((a) => !next[a]).length > MAX_GAMES) fail('At most ' + MAX_GAMES + ' games.');
    let rowNo = 2;
    for (const [appid, e] of byGame) {
        try {
            let g = upsertGame(next[appid] || null, Object.assign({ appid, name: e.name || undefined }, e.goal ? { goal: e.goal } : {}), now);
            if (e.list.length) g = applyAchievements(g, e.list, now, source);
            next[appid] = g;
        } catch (err) { if (err instanceof AchError) fail('import: game ' + appid + ': ' + err.message + ' (nothing was changed)'); throw err; }
        rowNo += e.list.length;
    }
    return next;
}

function exportCsv(games) {
    const lines = ['appid,game,achievement,unlocked,date,description'];
    for (const g of games) for (const a of g.achievements) lines.push([g.appid, g.name, a.name, a.unlocked === null ? '' : (a.unlocked ? 'yes' : 'no'), a.unlockedAt ? new Date(a.unlockedAt).toISOString().slice(0, 10) : '', a.description].map(csvCell).join(','));
    return lines.join('\n') + '\n';
}
function exportJson(games, meta) {
    return JSON.stringify(Object.assign({ format: FORMAT, unit: 'unlocked: true, false or null (not known). Typed or imported by the owner.' }, meta, { games: games.map((g) => ({ appid: g.appid, name: g.name, goal: g.goal, achievements: g.achievements.map((a) => ({ name: a.name, description: a.description, unlocked: a.unlocked, unlockedAt: a.unlockedAt, source: a.source, readAt: a.readAt })) })) }), null, 2) + '\n';
}

module.exports = { AchError, MAX_GAMES, MAX_ACH, FORMAT, upsertGame, applyAchievements, progress, goalState, snapshot, sameSnapshot, compare, csvToRows, jsonToRows, applyRows, exportCsv, exportJson, cleanGoal };
