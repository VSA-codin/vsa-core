/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Achievement Tracker (spec 22.2): progress from data you type or import. No capability, no network code: it cannot read a profile and it cannot
// unlock, change or fake anything on Steam.

const path = require('path');
const { readJson, writeJson, createJsonl } = require('../_shared/store');
const A = require('./tracker');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY = 600000;
const DAY = 86400000;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const file = path.join(moduleData, 'achievements.json');
    const history = createJsonl(path.join(moduleData, 'history.jsonl'), { maxBytes: 1024 * 1024, retentionMs: 3 * 365 * DAY, now });
    let games = null; let damaged = false;

    function load() {
        if (games) return games;
        const r = readJson(file, null); damaged = r.damaged; games = Object.create(null);
        for (const e of r.value && Array.isArray(r.value.games) ? r.value.games.slice(0, A.MAX_GAMES) : []) {
            try {
                let g = A.upsertGame(null, { appid: e.appid, name: e.name, goal: e.goal === undefined ? null : e.goal }, Number.isFinite(e.createdAt) ? e.createdAt : now());
                if (Array.isArray(e.achievements) && e.achievements.length) {
                    g = A.applyAchievements(g, e.achievements.slice(0, A.MAX_ACH).map((a) => ({ name: a.name, description: a.description, unlocked: a.unlocked, date: Number.isFinite(a.unlockedAt) ? new Date(a.unlockedAt).toISOString().slice(0, 10) : undefined })), Number.isFinite(e.updatedAt) ? e.updatedAt : now(), 'manual');
                    g.achievements.forEach((a, i) => { const o = e.achievements[i]; if (o && ['manual', 'csv', 'json'].includes(o.source) && a.unlocked !== null) a.source = o.source; if (o && Number.isFinite(o.readAt) && a.unlocked !== null) a.readAt = o.readAt; });
                }
                g.createdAt = Number.isFinite(e.createdAt) ? e.createdAt : g.createdAt; g.updatedAt = Number.isFinite(e.updatedAt) ? e.updatedAt : g.updatedAt;
                games[g.appid] = g;
            } catch (err) { damaged = true; }
        }
        return games;
    }
    const save = () => writeJson(file, { version: 1, games: Object.values(games) });
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof A.AchError) throw httpError(400, err.message); throw err; } };
    const sorted = () => Object.values(games).sort((a, b) => a.appid - b.appid);
    const notes = ['Typed or imported by you. Nothing is read from a Steam profile, and nothing here unlocks, changes or fakes an achievement.', 'An empty answer means not known. A percentage is one number only when every achievement is known; otherwise it is a range.', 'A goal is reached only when enough achievements are known to be unlocked.'];

    function noteSnapshot(g) {
        const s = A.snapshot(g, now());
        const prev = history.readAll().records.filter((r) => r.appid === g.appid).pop() || null;
        if (!A.sameSnapshot(prev, s)) history.append(s);
    }
    const view = (g) => Object.assign({}, g, { progress: A.progress(g), goalState: A.goalState(g, now()) });
    const getGame = (appid) => { const g = games[Number(appid)]; if (!g) throw httpError(404, 'No such game.'); return g; };

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (JSON.stringify(input).length > MAX_BODY) throw httpError(413, 'Too much data.');
        load();
        if (route === 'state' && method === 'GET') return { damaged, games: sorted().map(view), compare: A.compare(sorted()), limits: { games: A.MAX_GAMES, achievements: A.MAX_ACH }, notes };
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'game') return wrap(() => {
            const before = games[Number(input.appid)] || null;
            if (!before && Object.keys(games).length >= A.MAX_GAMES) throw httpError(400, 'At most ' + A.MAX_GAMES + ' games.');
            const g = A.upsertGame(before, input, now()); games[g.appid] = g; save(); return { game: view(g) };
        });
        if (route === 'game/delete') { getGame(input.appid); delete games[Number(input.appid)]; save(); return { ok: true }; }
        if (route === 'achievements') return wrap(() => {
            const g = A.applyAchievements(getGame(input.appid), input.achievements, now(), 'manual');
            games[g.appid] = g; save(); noteSnapshot(g); return { game: view(g) };
        });
        if (route === 'achievement/delete') return wrap(() => {
            const g0 = getGame(input.appid); const name = String(input.name || '').toLowerCase().replace(/\s+/g, ' ').trim();
            const g = Object.assign({}, g0, { achievements: g0.achievements.filter((a) => a.name.toLowerCase().replace(/\s+/g, ' ').trim() !== name), updatedAt: now() });
            if (g.achievements.length === g0.achievements.length) throw httpError(404, 'No such achievement.');
            games[g.appid] = g; save(); noteSnapshot(g); return { game: view(g) };
        });
        if (route === 'import') return wrap(() => {
            const format = input.format === 'json' ? 'json' : (input.format === 'csv' ? 'csv' : null);
            if (!format) throw httpError(400, 'format must be "csv" or "json".');
            const rows = format === 'csv' ? A.csvToRows(input.text) : A.jsonToRows(input.text);
            const next = A.applyRows(games, rows, now(), format);
            games = next; save(); Object.values(games).forEach(noteSnapshot);
            return { rows: rows.length, note: rows.length + ' achievement rows applied. Games and achievements not in the file were left as they were.' };
        });
        if (route === 'export') {
            const meta = { exportedAt: new Date(now()).toISOString() };
            return input.format === 'csv' ? { format: 'csv', text: A.exportCsv(sorted()), count: Object.keys(games).length } : { format: 'json', text: A.exportJson(sorted(), meta), count: Object.keys(games).length };
        }
        if (route === 'history') {
            const { records, skipped } = history.readAll();
            return { entries: records.filter((r) => !input.appid || r.appid === Number(input.appid)).slice(-300), skipped, note: 'Counts as you typed or imported them, with the time. A day without an entry means no reading, not no progress.' };
        }
        throw httpError(404, 'Unknown route.');
    }
    return { handle, stop() {} };
}

module.exports = { create };
