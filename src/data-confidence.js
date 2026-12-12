/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Data Confidence (spec 12.38): every fact read from Steam carries where it came from, when, which parser read it, whether the answer had the
// shape the parser expects, how old it is, and whether it is CONFIRMED (read from an answer that matched), ESTIMATED (computed by us from
// confirmed data; the program makes no completion-time forecasts, so nothing uses this today) or UNKNOWN (not read, or not understood).
// The rule behind it: an answer that was not understood is UNKNOWN, never "0 drops" and never an empty list.

const badges = require('./badges');
const freegames = require('./freegames');

const STATUS = Object.freeze(['confirmed', 'estimated', 'unknown']);
const VALIDATION = Object.freeze(['valid', 'partial', 'invalid', 'none']);
const DEFAULT_MAX_AGE_S = 6 * 3600;

function make({ domain, source, parser, parserVersion, fetchedAt = null, validation, status, note = '', now = Date.now(), maxAgeSeconds = DEFAULT_MAX_AGE_S }) {
    if (!STATUS.includes(status)) throw new Error('unknown status');
    if (!VALIDATION.includes(validation)) throw new Error('unknown validation');
    const ageSeconds = Number.isFinite(fetchedAt) ? Math.max(0, Math.round((now - fetchedAt) / 1000)) : null;
    return { domain, source, parser, parserVersion, fetchedAt: Number.isFinite(fetchedAt) ? fetchedAt : null, ageSeconds, stale: ageSeconds === null ? null : ageSeconds > maxAgeSeconds, validation, status, note: String(note).slice(0, 240) };
}

// result: what fetchBadges returned, or null when it failed / was not run. error: text of the failure, if any.
function fromBadges({ result = null, error = null, fetchedAt = null, now = Date.now() } = {}) {
    const base = { domain: 'card-drops', source: 'steamcommunity.com badges page', parser: 'badges.parseBadgesPage', parserVersion: badges.PARSER_VERSION, fetchedAt, now };
    if (!result) return make(Object.assign(base, { validation: 'none', status: 'unknown', note: error ? 'not read: ' + error : 'not read yet' }));
    const total = Array.isArray(result.badges) ? result.badges.length : 0;
    const unrecognized = Number.isInteger(result.unrecognized) ? result.unrecognized : 0;
    if (result.rows === 0 || total === 0) return make(Object.assign(base, { validation: 'invalid', status: 'unknown', note: 'the page had no game rows: drops are UNKNOWN, not zero (private profile, empty list or the page changed)' }));
    if (unrecognized === total) return make(Object.assign(base, { validation: 'invalid', status: 'unknown', note: 'the drops text of every row was not understood: drops are UNKNOWN, not zero' }));
    if (unrecognized > 0) return make(Object.assign(base, { validation: 'partial', status: 'confirmed', note: unrecognized + ' of ' + total + ' row(s) not understood: those games are UNKNOWN; the other rows are confirmed' }));
    return make(Object.assign(base, { validation: 'valid', status: 'confirmed', note: total + ' game(s) read' }));
}

// parsed: what freegames.parseSpecials returned.
function fromSpecials({ parsed = null, error = null, fetchedAt = null, now = Date.now() } = {}) {
    const base = { domain: 'free-games', source: 'store.steampowered.com featured categories', parser: 'freegames.parseSpecials', parserVersion: freegames.PARSER_VERSION, fetchedAt, now };
    if (!parsed) return make(Object.assign(base, { validation: 'none', status: 'unknown', note: error ? 'not read: ' + error : 'not read yet' }));
    if (!parsed.ok) return make(Object.assign(base, { validation: 'invalid', status: 'unknown', note: String(parsed.error || 'unexpected answer') }));
    return make(Object.assign(base, { validation: 'valid', status: 'confirmed', note: parsed.games.length + ' offer(s)' }));
}

// One line for people: "confirmed (valid), 5 min old, parser badges.parseBadgesPage v1"
function explain(c) {
    const age = c.ageSeconds === null ? 'never read' : c.ageSeconds < 90 ? c.ageSeconds + ' s old' : c.ageSeconds < 5400 ? Math.round(c.ageSeconds / 60) + ' min old' : Math.round(c.ageSeconds / 3600) + ' h old';
    return c.domain + ': ' + c.status.toUpperCase() + ' (' + c.validation + '), ' + age + (c.stale ? ', STALE' : '') + ', ' + c.source + ', parser ' + c.parser + (c.parserVersion ? ' v' + c.parserVersion : '') + (c.note ? ' - ' + c.note : '');
}

module.exports = { make, fromBadges, fromSpecials, explain, STATUS, VALIDATION };
