/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Review Pulse (spec 22.13). The only network request is "store.reviews" through the Network Broker, made when you press Refresh on one game.

const path = require('path');
const { readJson, writeJson } = require('../_shared/store');
const { createBrokerClient } = require('../_shared/broker');
const { cleanLabel, plainText } = require('../_shared/text');
const P = require('./pulse');
const prov = require('../_shared/provenance');
const DAY = 86400000;

const httpError = (status, message) => Object.assign(new Error(message), { status });
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, network = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const fetcher = deps.fetcher || (network ? createBrokerClient({ network, now }) : null);
    const file = path.join(moduleData, 'pulse.json');
    let games = Object.create(null); let damaged = false;
    { const r = readJson(file, null, { maxBytes: 4 * 1024 * 1024 }); damaged = r.damaged;
      for (const g of isObj(r.value) && Array.isArray(r.value.games) ? r.value.games.slice(0, P.MAX_GAMES) : []) {
        const appid = P.parseAppId(g && g.appid); if (appid === null) { damaged = true; continue; }
        games[appid] = { appid, name: plainText(cleanLabel(g.name || '', 120), 120), addedAt: Number.isFinite(g.addedAt) ? g.addedAt : null, language: P.LANGUAGES.includes(g.language) ? g.language : 'all',
          snapshots: (Array.isArray(g.snapshots) ? g.snapshots : []).slice(-P.MAX_SNAPSHOTS).filter((s) => isObj(s) && Number.isFinite(s.at) && Number.isInteger(s.total)).map((s) => ({ at: s.at, positive: s.positive, negative: s.negative, total: s.total, positivePct: Number.isFinite(s.positivePct) ? s.positivePct : null, label: typeof s.label === 'string' ? s.label.slice(0, 40) : null })),
          reviews: (Array.isArray(g.reviews) ? g.reviews : []).slice(0, P.KEEP_REVIEWS).filter((x) => isObj(x) && typeof x.up === 'boolean').map((x) => ({ up: x.up, at: Number.isFinite(x.at) ? x.at : null, language: typeof x.language === 'string' ? x.language.slice(0, 20) : null, hours: Number.isFinite(x.hours) ? x.hours : null, text: plainText(String(x.text || ''), 300), votesUp: Number.isInteger(x.votesUp) ? x.votesUp : null })), refreshedAt: Number.isFinite(g.refreshedAt) ? g.refreshedAt : null };
      } }
    const save = () => writeJson(file, { version: 1, games: Object.values(games) });
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof P.PulseError) throw httpError(400, err.message); throw err; } };
    const get = (appid) => { const id = P.parseAppId(appid); if (id === null) throw httpError(400, 'AppID must be a positive whole number.'); const g = games[id]; if (!g) throw httpError(404, 'This game is not on the list.'); return g; };
    const view = (g) => { const last = g.snapshots[g.snapshots.length - 1] || null; return { appid: g.appid, name: g.name || null, language: g.language, latest: last, provenance: last ? prov.make({ source: 'store.reviews', parserVersion: '1.0.0', status: 'not-verified', at: g.refreshedAt || last.at, ttlMs: DAY }) : null, refreshedAt: g.refreshedAt, change: P.change(g.snapshots), notice: last ? P.dropNotice(last, g.reviews) : null, snapshots: g.snapshots.length }; };
    const info = ['Review counts and reviews are public Steam data, read only when you press Refresh, one game at a time. Author names and ids are never kept.', 'The notice about a sudden drop is a rule on counts. It does not say why the reviews changed.', 'A count that was never refreshed is not known; it is shown as not known, not as zero.'];

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (route === 'state' && method === 'GET') return { networkGranted: Boolean(fetcher), pausedUntil: fetcher && fetcher.blockedUntil ? fetcher.blockedUntil() || null : null, damaged, languages: P.LANGUAGES, limits: { games: P.MAX_GAMES, snapshots: P.MAX_SNAPSHOTS }, games: Object.values(games).sort((a, b) => a.appid - b.appid).map(view), notes: info };
        if (method !== 'POST') throw httpError(405, 'Use POST.');
        if (route === 'add') return wrap(() => {
            const id = P.parseAppId(input.appid); if (id === null) throw httpError(400, 'AppID must be a positive whole number.');
            if (games[id]) throw httpError(409, 'This game is already on the list.'); if (Object.keys(games).length >= P.MAX_GAMES) throw httpError(400, 'At most ' + P.MAX_GAMES + ' games.');
            const language = input.language === undefined ? 'all' : input.language; if (!P.LANGUAGES.includes(language)) throw httpError(400, 'language must be ' + P.LANGUAGES.join(', ') + '.');
            games[id] = { appid: id, name: plainText(cleanLabel(input.name || '', 120), 120), addedAt: now(), language, snapshots: [], reviews: [], refreshedAt: null }; save(); return { game: view(games[id]) };
        });
        if (route === 'remove') { const g = get(input.appid); delete games[g.appid]; save(); return { ok: true }; }
        if (route === 'refresh') {
            if (!fetcher) throw httpError(503, 'This module was not granted the network capability.');
            const g = get(input.appid);
            let out; try { out = await fetcher.get('store.reviews', { appid: g.appid, language: g.language, filter: 'recent', num_per_page: P.KEEP_REVIEWS }); } catch (err) { throw httpError(err && err.status >= 400 && err.status < 600 ? err.status : 502, String(err && err.message ? err.message : 'request failed').slice(0, 300)); }
            let parsed; try { parsed = P.parseReviews(out.body); } catch (err) { throw httpError(502, err.message); }
            const s = parsed.summary; g.snapshots.push({ at: now(), positive: s.positive, negative: s.negative, total: s.total, positivePct: s.positivePct, label: s.label });
            if (g.snapshots.length > P.MAX_SNAPSHOTS) g.snapshots.splice(0, g.snapshots.length - P.MAX_SNAPSHOTS);
            g.reviews = parsed.reviews; g.refreshedAt = now(); save(); return { game: view(g) };
        }
        if (route === 'game') { const g = get(input.appid); return { game: view(g), snapshots: g.snapshots, reviews: g.reviews }; }
        if (route === 'export') {
            const rows = ['appid,name,at,positive,negative,total,positive_pct,label']; const { csvCell } = require('../_shared/csv');
            for (const g of Object.values(games).sort((a, b) => a.appid - b.appid)) for (const s of g.snapshots) rows.push([g.appid, g.name, new Date(s.at).toISOString(), s.positive, s.negative, s.total, s.positivePct === null ? '' : s.positivePct, s.label || ''].map(csvCell).join(','));
            return { format: 'csv', text: rows.join('\n') + '\n' };
        }
        throw httpError(404, 'Unknown route.');
    }
    function stop() { /* no timers */ }
    return { handle, stop };
}

module.exports = { create };
