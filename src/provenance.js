/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Data provenance and freshness (spec 24.5): one record that says where a piece of data came from and how far it can be trusted.
// Schema version 1:
//   { schemaVersion: 1, source, fetchedAt, staleAfter, parserVersion, status, region?, currency? }
// status is one of verified | partial | stale | unavailable | not-verified | error. "verified" is only a claim the producer makes about a
// documented source; effectiveStatus() turns a verified/partial record into "stale" once its staleAfter has passed, so a consumer never shows
// old data as current.

const SCHEMA_VERSION = 1;
const STATUSES = Object.freeze(['verified', 'partial', 'stale', 'unavailable', 'not-verified', 'error']);
const SOURCE_RE = /^[a-z][a-z0-9.-]{1,47}$/;
const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const REGION_RE = /^[A-Za-z]{2}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

const isIso = (s) => typeof s === 'string' && ISO_RE.test(s) && Number.isFinite(Date.parse(s));

// Returns { ok: true, value } or { ok: false, errors: [...] }.
function validate(rec) {
    const errors = [];
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return { ok: false, errors: ['not an object'] };
    const allowed = new Set(['schemaVersion', 'source', 'fetchedAt', 'staleAfter', 'parserVersion', 'status', 'region', 'currency']);
    for (const k of Object.keys(rec)) if (!allowed.has(k)) errors.push('unknown field "' + k + '"');
    if (rec.schemaVersion !== undefined && rec.schemaVersion !== SCHEMA_VERSION) errors.push('unsupported schemaVersion');
    if (typeof rec.source !== 'string' || !SOURCE_RE.test(rec.source)) errors.push('"source" must be a documented source id');
    if (!isIso(rec.fetchedAt)) errors.push('"fetchedAt" must be an ISO-8601 UTC time');
    if (!isIso(rec.staleAfter)) errors.push('"staleAfter" must be an ISO-8601 UTC time');
    if (isIso(rec.fetchedAt) && isIso(rec.staleAfter) && Date.parse(rec.staleAfter) < Date.parse(rec.fetchedAt)) errors.push('"staleAfter" is before "fetchedAt"');
    if (typeof rec.parserVersion !== 'string' || !VERSION_RE.test(rec.parserVersion)) errors.push('"parserVersion" must look like 1.0.0');
    if (!STATUSES.includes(rec.status)) errors.push('"status" must be one of ' + STATUSES.join(', '));
    if (rec.region !== undefined && !(typeof rec.region === 'string' && REGION_RE.test(rec.region))) errors.push('"region" must be a two-letter code');
    if (rec.currency !== undefined && !(typeof rec.currency === 'string' && CURRENCY_RE.test(rec.currency))) errors.push('"currency" must be a three-letter code');
    if (errors.length) return { ok: false, errors };
    return { ok: true, value: { schemaVersion: SCHEMA_VERSION, ...rec } };
}

function make({ source, parserVersion, status, now = Date.now(), ttlMs, region, currency }) {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error('ttlMs must be a positive number');
    const rec = { schemaVersion: SCHEMA_VERSION, source, fetchedAt: new Date(now).toISOString(), staleAfter: new Date(now + ttlMs).toISOString(), parserVersion, status };
    if (region !== undefined) rec.region = region;
    if (currency !== undefined) rec.currency = currency;
    const v = validate(rec);
    if (!v.ok) throw new Error('invalid provenance: ' + v.errors.join('; '));
    return v.value;
}

// What a reader should treat the data as right now.
function effectiveStatus(rec, now = Date.now()) {
    const v = validate(rec);
    if (!v.ok) return 'error';
    if ((v.value.status === 'verified' || v.value.status === 'partial') && now > Date.parse(v.value.staleAfter)) return 'stale';
    return v.value.status;
}

// Age in whole seconds, or null when the record is invalid.
function ageSeconds(rec, now = Date.now()) {
    const v = validate(rec);
    return v.ok ? Math.max(0, Math.floor((now - Date.parse(v.value.fetchedAt)) / 1000)) : null;
}

module.exports = { validate, make, effectiveStatus, ageSeconds, STATUSES, SCHEMA_VERSION };
