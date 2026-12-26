/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Data provenance for panel modules (spec 24.5): the same record as src/provenance.js (a test keeps the two compatible), built from a time you give.
//   { schemaVersion: 1, source, fetchedAt, staleAfter, parserVersion, status, region?, currency? }
// A module sets "verified" only for a parser that was checked against a real answer; a parser written from the documented shape and tested with invented
// fixtures reports "not-verified". effective() turns an old verified/partial record into "stale", so old data is never shown as current.

const STATUSES = Object.freeze(['verified', 'partial', 'stale', 'unavailable', 'not-verified', 'error']);

function make({ source, parserVersion, status, at, ttlMs, region, currency }) {
    if (!STATUSES.includes(status)) throw new Error('unknown status');
    if (!Number.isFinite(at) || !Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error('at and ttlMs must be numbers');
    const rec = { schemaVersion: 1, source, fetchedAt: new Date(at).toISOString(), staleAfter: new Date(at + ttlMs).toISOString(), parserVersion, status };
    if (region) rec.region = region; if (currency) rec.currency = currency;
    return rec;
}
function effective(rec, now) { if (rec && (rec.status === 'verified' || rec.status === 'partial') && Date.parse(rec.staleAfter) < now) return 'stale'; return rec ? rec.status : 'unavailable'; }

module.exports = { STATUSES, make, effective };
