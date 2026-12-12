/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Community Game Database (spec 22.15): datasets of facts about games (Deck/Linux status, tags, notes) that someone else compiled, imported from a file you
// choose. Every entry carries its source, status, date and the dataset's license. A dataset can be signed (Ed25519); the signature is checked against a
// public key YOU added, using Node's own crypto. A dataset without a valid signature from one of your keys is shown as "unsigned" and never as verified.
// Nothing is downloaded by this module; there is no server and no account.

const crypto = require('crypto');
const { plainText, cleanLabel, parseAppId } = require('../_shared/text');

const FORMAT = 'vsa-core-game-dataset';
const FIELDS = Object.freeze(['deck', 'linux', 'tag', 'note']);
const STATUSES = Object.freeze(['verified', 'community', 'disputed', 'unknown']);
const DECK_VALUES = ['verified', 'playable', 'unsupported', 'unknown'];
const LINUX_VALUES = ['native', 'proton', 'unsupported', 'unknown'];
const MAX_ENTRIES = 5000;
const MAX_IMPORT_BYTES = 1500000;
const MAX_DATASETS = 10;
const MAX_KEYS = 10;

class DbError extends Error {}
const fail = (m) => { throw new DbError(m); };
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function cleanDate(d, where) { if (d === null || d === undefined || d === '') return null; if (typeof d !== 'string' || !DATE.test(d) || Number.isNaN(Date.parse(d + 'T00:00:00Z'))) fail(where + ': the date must be YYYY-MM-DD.'); return d; }

function cleanEntry(e, i) {
    const w = 'entry ' + (i + 1);
    if (!isObj(e)) fail(w + ' is not an object.');
    const appid = parseAppId(e.appid); if (appid === null) fail(w + ': "appid" is not valid.');
    if (!FIELDS.includes(e.field)) fail(w + ': field must be ' + FIELDS.join(', ') + '.');
    const value = plainText(cleanLabel(e.value, e.field === 'note' ? 400 : 60), e.field === 'note' ? 400 : 60); if (!value) fail(w + ': the value is empty.');
    if (e.field === 'deck' && !DECK_VALUES.includes(value)) fail(w + ': Deck value must be ' + DECK_VALUES.join(', ') + '.');
    if (e.field === 'linux' && !LINUX_VALUES.includes(value)) fail(w + ': Linux value must be ' + LINUX_VALUES.join(', ') + '.');
    const status = e.status === undefined ? 'unknown' : e.status; if (!STATUSES.includes(status)) fail(w + ': status must be ' + STATUSES.join(', ') + '.');
    const source = plainText(cleanLabel(e.source || '', 120), 120); if (!source) fail(w + ': every entry needs a source.');
    return { appid, field: e.field, value, status, source, date: cleanDate(e.date, w) };
}

// Canonical text that is signed: fixed key order, entries in the order given.
function canonical(ds) { return JSON.stringify({ format: FORMAT, name: ds.name, version: ds.version, license: ds.license, publisher: ds.publisher, entries: ds.entries.map((e) => ({ appid: e.appid, field: e.field, value: e.value, status: e.status, source: e.source, date: e.date })) }); }

function parseDataset(text) {
    if (typeof text !== 'string') fail('import: text is expected.');
    if (Buffer.byteLength(text, 'utf8') > MAX_IMPORT_BYTES) fail('import: at most ' + MAX_IMPORT_BYTES + ' bytes.');
    let v; try { v = JSON.parse(text); } catch (e) { fail('import: the text is not valid JSON.'); }
    if (!isObj(v) || v.format !== FORMAT) fail('import: this is not a "' + FORMAT + '" document.');
    const name = plainText(cleanLabel(v.name, 80), 80); if (!name) fail('import: the dataset needs a name.');
    const version = plainText(cleanLabel(v.version, 30), 30); if (!version) fail('import: the dataset needs a version.');
    const license = plainText(cleanLabel(v.license, 60), 60); if (!license) fail('import: the dataset needs a license (a name such as CC-BY-4.0, or "unknown").');
    const publisher = plainText(cleanLabel(v.publisher || '', 80), 80);
    if (!Array.isArray(v.entries) || v.entries.length > MAX_ENTRIES) fail('import: "entries" must be a list of at most ' + MAX_ENTRIES + '.');
    const entries = v.entries.map(cleanEntry);
    const seen = new Set(); for (const e of entries) { const k = e.appid + '|' + e.field + '|' + e.value; if (seen.has(k)) fail('import: the same fact appears twice (AppID ' + e.appid + ', ' + e.field + ').'); seen.add(k); }
    let signature = null, keyId = null;
    if (v.signature !== undefined && v.signature !== null) {
        if (typeof v.signature !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(v.signature) || v.signature.length > 200) fail('import: the signature is not valid base64.');
        signature = v.signature;
    }
    if (v.keyId !== undefined && v.keyId !== null) keyId = plainText(cleanLabel(v.keyId, 40), 40) || null;
    return { name, version, license, publisher, entries, signature, keyId };
}

// A public key is given as base64 of the raw 32-byte Ed25519 key, or as a PEM. Returns the base64 raw key.
function parsePublicKey(text) {
    if (typeof text !== 'string' || text.length > 2000) fail('The public key is missing or too long.');
    let key;
    try {
        if (/BEGIN PUBLIC KEY/.test(text)) key = crypto.createPublicKey(text);
        else { const raw = Buffer.from(text.trim(), 'base64'); if (raw.length !== 32) throw new Error('length'); key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]), format: 'der', type: 'spki' }); }
    } catch (e) { fail('This is not an Ed25519 public key (give 32 raw bytes as base64, or a PEM).'); }
    if (key.asymmetricKeyType !== 'ed25519') fail('Only Ed25519 keys are supported.');
    const der = key.export({ format: 'der', type: 'spki' }); return der.subarray(der.length - 32).toString('base64');
}
function fingerprint(rawB64) { return crypto.createHash('sha256').update(Buffer.from(rawB64, 'base64')).digest('hex').slice(0, 16); }

// -> { trust: 'verified' | 'unsigned' | 'invalid', keyLabel }. "verified" means: the signature matches the dataset text under one of YOUR keys. It says nothing about whether the facts are right.
function check(ds, keys) {
    if (!ds.signature) return { trust: 'unsigned', keyLabel: null };
    const data = Buffer.from(canonical(ds), 'utf8'); const sig = Buffer.from(ds.signature, 'base64');
    for (const k of keys) {
        try {
            const pub = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(k.raw, 'base64')]), format: 'der', type: 'spki' });
            if (crypto.verify(null, data, pub, sig)) return { trust: 'verified', keyLabel: k.label };
        } catch (e) { /* next key */ }
    }
    return { trust: 'invalid', keyLabel: null };
}

// Facts about one game from every dataset; where two datasets give different values for the same field, both are shown and the field is marked as conflicting.
function lookup(datasets, appid) {
    const rows = [];
    for (const d of datasets) for (const e of d.entries) if (e.appid === appid) rows.push({ field: e.field, value: e.value, status: e.status, source: e.source, date: e.date, dataset: d.name, version: d.version, license: d.license, trust: d.trust });
    const conflicts = [];
    for (const f of ['deck', 'linux']) { const vals = [...new Set(rows.filter((r) => r.field === f).map((r) => r.value))]; if (vals.length > 1) conflicts.push({ field: f, values: vals }); }
    return { appid, rows, conflicts };
}

module.exports = { DbError, FORMAT, FIELDS, STATUSES, MAX_DATASETS, MAX_KEYS, MAX_ENTRIES, parseDataset, parsePublicKey, fingerprint, check, canonical, lookup, cleanDate };
