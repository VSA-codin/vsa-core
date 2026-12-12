/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Steam Deck & Linux Explorer (spec 22.3). Two kinds of information, kept apart:
//  - "store lists Linux": a yes/no printed on the public store page (read when you press Refresh). It says the store page lists the platform, nothing about how well the game runs.
//  - your entries: Deck and Linux status YOU typed or imported, each with a source class (official / community / user), a source text and a date.
// Nothing here is a guarantee. Old entries are marked stale, and "unknown" is a status of its own.

const { plainText, cleanLabel, parseAppId } = require('../_shared/text');

const DECK = Object.freeze(['verified', 'playable', 'unsupported', 'unknown']);
const LINUX = Object.freeze(['native', 'proton', 'unsupported', 'unknown']);
const CLASSES = Object.freeze(['official', 'community', 'user']);
const MAX_GAMES = 400;
const STALE_DAYS = 180;
const DAY = 86400000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

class CompatError extends Error {}
const fail = (m) => { throw new CompatError(m); };
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function cleanEntry(e, allowed, what) {
    if (e === null) return null;
    if (!isObj(e)) fail(what + ': an object or null is expected.');
    if (!allowed.includes(e.status)) fail(what + ' status must be ' + allowed.join(', ') + '.');
    if (!CLASSES.includes(e.sourceClass)) fail(what + ': the source class must be ' + CLASSES.join(', ') + '.');
    const source = plainText(cleanLabel(e.source || '', 120), 120); if (!source) fail(what + ': say where this came from (the source).');
    if (typeof e.date !== 'string' || !DATE.test(e.date) || Number.isNaN(Date.parse(e.date + 'T00:00:00Z'))) fail(what + ': the date must be YYYY-MM-DD.');
    return { status: e.status, sourceClass: e.sourceClass, source, date: e.date };
}

// Public store answer -> { name, linux, mac, windows } (booleans, or null when the field is missing). Throws BAD_FORMAT on a shape that cannot be read.
function parsePlatforms(body, appid) {
    const bad = (m) => Object.assign(new Error(m), { status: 502, code: 'BAD_FORMAT' });
    let d; try { d = JSON.parse(body); } catch (e) { throw bad('The store answered something that is not JSON.'); }
    if (!isObj(d) || !isObj(d[String(appid)])) throw bad('The store answer does not mention this AppID (the format may have changed).');
    const e = d[String(appid)]; if (e.success !== true || !isObj(e.data)) return null;
    const pl = isObj(e.data.platforms) ? e.data.platforms : null;
    const b = (k) => (pl && typeof pl[k] === 'boolean' ? pl[k] : null);
    return { name: plainText(typeof e.data.name === 'string' ? e.data.name : '', 120) || null, linux: b('linux'), mac: b('mac'), windows: b('windows') };
}

const ageDays = (date, now) => Math.floor((now - Date.parse(date + 'T00:00:00Z')) / DAY);

// Notes that need your attention: a stale entry, or an entry that disagrees with what the store page lists.
function review(game, now) {
    const out = [];
    for (const k of ['deck', 'linux']) if (game[k] && ageDays(game[k].date, now) > STALE_DAYS) out.push({ kind: 'stale', field: k, note: 'The ' + k + ' entry is ' + ageDays(game[k].date, now) + ' days old; check it again.' });
    if (game.store && game.store.linux !== null && game.linux) {
        if (game.store.linux === false && game.linux.status === 'native') out.push({ kind: 'disagree', field: 'linux', note: 'You entered "native", but the store page does not list Linux.' });
        if (game.store.linux === true && game.linux.status === 'unsupported') out.push({ kind: 'disagree', field: 'linux', note: 'You entered "unsupported", but the store page lists Linux.' });
    }
    return out;
}

const prov = require('../_shared/provenance');
function view(game, now) { return { provenance: game.store ? prov.make({ source: 'store.details', parserVersion: '1.0.0', status: 'not-verified', at: game.store.at, ttlMs: 7 * DAY }) : null, appid: game.appid, name: game.name || (game.store && game.store.name) || null, deck: game.deck, linux: game.linux, store: game.store, review: review(game, now) }; }

module.exports = { CompatError, DECK, LINUX, CLASSES, MAX_GAMES, STALE_DAYS, cleanEntry, parsePlatforms, review, view, parseAppId, fail };
