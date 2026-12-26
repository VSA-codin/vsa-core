/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Community Game Database (spec 22.15). No capability and no network code: datasets arrive as text you paste or choose, are validated completely before
// anything is stored, and are labelled "verified" only when their Ed25519 signature matches a public key you added yourself.

const path = require('path');
const crypto = require('crypto');
const { readJson, writeJson } = require('../_shared/store');
const { parseAppId, plainText, cleanLabel } = require('../_shared/text');
const G = require('./gamedb');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY = 1600000;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const file = path.join(moduleData, 'gamedb.json');
    let state = { keys: [], datasets: [] }; let damaged = false;
    { const r = readJson(file, null, { maxBytes: 8 * 1024 * 1024 }); damaged = r.damaged;
      if (isObj(r.value)) {
        for (const k of Array.isArray(r.value.keys) ? r.value.keys.slice(0, G.MAX_KEYS) : []) { try { const raw = G.parsePublicKey(k.raw); state.keys.push({ raw, label: plainText(cleanLabel(k.label, 40), 40) || 'key', id: G.fingerprint(raw), addedAt: Number.isFinite(k.addedAt) ? k.addedAt : null }); } catch (e) { damaged = true; } }
        for (const d of Array.isArray(r.value.datasets) ? r.value.datasets.slice(0, G.MAX_DATASETS) : []) { try { const p = G.parseDataset(JSON.stringify(Object.assign({ format: G.FORMAT }, d))); state.datasets.push(Object.assign(p, { id: String(d.id).slice(0, 12), importedAt: Number.isFinite(d.importedAt) ? d.importedAt : null })); } catch (e) { damaged = true; } }
      } }
    // Trust is recomputed on every start from the keys that exist now, so removing a key removes "verified" from what it vouched for.
    const withTrust = () => state.datasets.map((d) => Object.assign(d, G.check(d, state.keys)));
    const save = () => writeJson(file, { version: 1, keys: state.keys, datasets: state.datasets.map((d) => ({ id: d.id, name: d.name, version: d.version, license: d.license, publisher: d.publisher, entries: d.entries, signature: d.signature, keyId: d.keyId, importedAt: d.importedAt })) });
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof G.DbError) throw httpError(400, err.message); throw err; } };
    const summary = (d) => ({ id: d.id, name: d.name, version: d.version, license: d.license, publisher: d.publisher, entries: d.entries.length, trust: d.trust, keyLabel: d.keyLabel, importedAt: d.importedAt });
    const info = ['Datasets come from files you choose; nothing is downloaded here.', '"Verified" means the signature matches a public key you added. It does not mean the facts are correct.', 'Where datasets disagree, both values are shown and the field is marked as conflicting.'];

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (JSON.stringify(input).length > MAX_BODY) throw httpError(413, 'Too much data.');
        if (route === 'state' && method === 'GET') return { damaged, keys: state.keys.map((k) => ({ id: k.id, label: k.label })), datasets: withTrust().map(summary), limits: { datasets: G.MAX_DATASETS, entries: G.MAX_ENTRIES, keys: G.MAX_KEYS }, notes: info };
        if (method !== 'POST') throw httpError(405, 'Use POST.');
        if (route === 'key/add') return wrap(() => {
            if (state.keys.length >= G.MAX_KEYS) throw httpError(400, 'At most ' + G.MAX_KEYS + ' keys.');
            const raw = G.parsePublicKey(input.key); const label = plainText(cleanLabel(input.label, 40), 40); if (!label) throw httpError(400, 'A key needs a label.');
            if (state.keys.some((k) => k.raw === raw)) throw httpError(409, 'This key is already added.');
            state.keys.push({ raw, label, id: G.fingerprint(raw), addedAt: now() }); save(); return { ok: true, id: G.fingerprint(raw) };
        });
        if (route === 'key/remove') { const i = state.keys.findIndex((k) => k.id === input.id); if (i < 0) throw httpError(404, 'No such key.'); state.keys.splice(i, 1); save(); return { ok: true }; }
        if (route === 'import') return wrap(() => {
            const ds = G.parseDataset(input.text);                       // everything is validated before anything is stored
            if (state.datasets.length >= G.MAX_DATASETS && !state.datasets.some((d) => d.name === ds.name)) throw httpError(400, 'At most ' + G.MAX_DATASETS + ' datasets; remove one first.');
            const t = G.check(ds, state.keys);
            if (t.trust === 'invalid') throw httpError(400, 'The signature does not match any key you added, so the dataset is not imported. Add the publisher\'s key first, or import it without a signature (it will be shown as unsigned).');
            const i = state.datasets.findIndex((d) => d.name === ds.name);
            const rec = Object.assign(ds, t, { id: i >= 0 ? state.datasets[i].id : 'd' + crypto.randomBytes(3).toString('hex'), importedAt: now() });
            if (i >= 0) state.datasets[i] = rec; else state.datasets.push(rec);
            save(); return { dataset: summary(rec), replaced: i >= 0 };
        });
        if (route === 'delete') { const i = state.datasets.findIndex((d) => d.id === input.id); if (i < 0) throw httpError(404, 'No such dataset.'); state.datasets.splice(i, 1); save(); return { ok: true }; }
        if (route === 'lookup') { const id = parseAppId(input.appid); if (id === null) throw httpError(400, 'AppID must be a positive whole number.'); withTrust(); return G.lookup(state.datasets, id); }
        throw httpError(404, 'Unknown route.');
    }
    function stop() { /* no timers */ }
    return { handle, stop };
}

module.exports = { create };
