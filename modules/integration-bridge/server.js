/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Local Integration Bridge (spec 22.7). It builds, signs, previews and verifies messages. It has no network code of its own: delivery goes only through the
// "deliver" capability (Destination Broker), to a destination the OWNER added with `vsa-idle destination add`. An integration's "destination" field is the NAME of such a destination.

const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const { readJson, writeJson, ensureDir } = require('../_shared/store');
const B = require('./bridge');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const NOT_SENT = 'Not sent: this module has no delivery permission, so it cannot deliver anything. The message is shown exactly as it would be sent.';
const notSentFor = (why) => 'Not sent: ' + why + ' The message is shown exactly as it would be sent.';

function create({ moduleData = null, deliver = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const file = path.join(moduleData, 'bridge.json'); const secretFile = path.join(moduleData, 'secrets.json'); const logFile = path.join(moduleData, 'history.json');
    let items = []; let secrets = {}; let history = []; let damaged = false;
    { const r = readJson(file, null); damaged = r.damaged;
      for (const it of isObj(r.value) && Array.isArray(r.value.items) ? r.value.items.slice(0, B.MAX_INTEGRATIONS) : []) { try { const c = B.cleanIntegration(it, null); items.push(Object.assign(c, { id: String(it.id).slice(0, 12), enabled: it.enabled === true, createdAt: Number.isFinite(it.createdAt) ? it.createdAt : null, secretAt: Number.isFinite(it.secretAt) ? it.secretAt : null, nonces: (Array.isArray(it.nonces) ? it.nonces : []).filter((n) => typeof n === 'string' && /^[a-f0-9]{16,64}$/.test(n)).slice(-B.MAX_NONCES) })); } catch (e) { damaged = true; } }
      const s = readJson(secretFile, null); if (isObj(s.value)) for (const [k, v] of Object.entries(s.value)) if (typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)) secrets[k] = v;
      const h = readJson(logFile, null); if (isObj(h.value) && Array.isArray(h.value.history)) history = h.value.history.slice(-B.MAX_HISTORY).filter((x) => isObj(x) && typeof x.kind === 'string'); }
    const save = () => writeJson(file, { version: 1, items });
    const saveSecrets = () => { writeJson(secretFile, secrets); try { fs.chmodSync(secretFile, 0o600); } catch (e) { /* best effort on this platform */ } };
    const log = (e) => { history.push(Object.assign({ at: now() }, e)); if (history.length > B.MAX_HISTORY) history.splice(0, history.length - B.MAX_HISTORY); writeJson(logFile, { version: 1, history }); };
    const mapErr = (err) => { if (err instanceof B.BridgeError) throw httpError(400, err.message); throw err; };
    const wrap = (fn) => { try { const r = fn(); return r && typeof r.then === 'function' ? r.catch(mapErr) : r; } catch (err) { return mapErr(err); } };
    const find = (id) => { const it = items.find((x) => x.id === String(id)); if (!it) throw httpError(404, 'No such integration.'); return it; };
    const view = (i) => ({ id: i.id, name: i.name, kind: i.kind, events: i.events, destination: i.destination, enabled: i.enabled, hasSecret: Boolean(secrets[i.id]), secretAt: i.secretAt });
    const destinations = () => { if (!deliver) return []; try { const l = deliver.list(); return Array.isArray(l) && l.then === undefined ? l : []; } catch (e) { return []; } };
    const info = [deliver ? 'Messages are delivered only to a destination you added in Core (vsa-idle destination add). Put its name in the "destination" field of an outgoing integration; the address itself never reaches this module.' : 'Delivery is off: this module was not granted "deliver", so it can build, sign, preview and verify messages but cannot send them anywhere.', 'Integrations start switched off. An integration only handles the events you list for it, and a payload holds only the declared fields of that event.', 'The secret is shown once, when you create or rotate it. It is kept in this module\'s data folder and never appears in a preview, a history entry or an export.'];

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (route === 'state' && method === 'GET') return { damaged, events: Object.keys(B.EVENTS), kinds: B.KINDS, limits: { integrations: B.MAX_INTEGRATIONS, history: B.MAX_HISTORY, windowSeconds: B.WINDOW_MS / 1000 }, integrations: items.map(view), deliveryAvailable: Boolean(deliver), destinations: destinations().map((d) => ({ name: d.name, events: d.events })), notes: info };
        if (method !== 'POST') throw httpError(405, 'Use POST.');
        if (route === 'save') return wrap(() => {
            const existing = input.id ? find(input.id) : null; if (!existing && items.length >= B.MAX_INTEGRATIONS) throw httpError(400, 'At most ' + B.MAX_INTEGRATIONS + ' integrations.');
            const c = B.cleanIntegration(input, existing);
            if (existing) { if (existing.kind !== c.kind) throw httpError(400, 'The kind of an integration cannot be changed; create a new one.'); Object.assign(existing, c); }
            else items.push(Object.assign(c, { id: 'i' + crypto.randomBytes(3).toString('hex'), enabled: false, createdAt: now(), secretAt: null, nonces: [] }));
            save(); return { integration: view(existing || items[items.length - 1]) };
        });
        if (route === 'secret/rotate') {
            if (input.confirm !== true) throw httpError(400, 'Send "confirm": true: the old secret stops working at once.');
            const it = find(input.id); const secret = B.newSecret(); secrets[it.id] = secret; it.secretAt = now(); it.nonces = []; saveSecrets(); save(); log({ kind: 'secret-rotated', integration: it.id });
            return { secret, note: 'Shown once. Copy it now; it cannot be shown again.', integration: view(it) };
        }
        if (route === 'enable') {
            const it = find(input.id); if (input.enabled === false) { it.enabled = false; save(); log({ kind: 'disabled', integration: it.id }); return { integration: view(it) }; }
            if (input.confirm !== true) throw httpError(400, 'Send "confirm": true to switch this integration on.');
            if (!secrets[it.id]) throw httpError(400, 'Create a secret first.'); if (!it.events.length) throw httpError(400, 'Choose at least one event.');
            it.enabled = true; save(); log({ kind: 'enabled', integration: it.id }); return { integration: view(it) };
        }
        if (route === 'delete') { if (input.confirm !== true) throw httpError(400, 'Send "confirm": true.'); const it = find(input.id); items.splice(items.indexOf(it), 1); delete secrets[it.id]; saveSecrets(); save(); log({ kind: 'deleted', integration: it.id }); return { ok: true }; }
        if (route === 'preview' || route === 'queue') return wrap(async () => {
            const it = find(input.id); if (it.kind !== 'outgoing') throw httpError(400, 'Only outgoing integrations build messages.');
            if (!secrets[it.id]) throw httpError(400, 'Create a secret first.');
            if (!it.events.includes(input.event)) throw httpError(400, 'This integration is not set up for this event.');
            const payload = B.buildPayload(input.event, input.data, now()); const env = B.envelope(secrets[it.id], payload, now());
            if (route === 'preview') return { body: env.body, headers: env.headers, note: 'This is exactly what would be sent. ' + (deliver ? 'Use "queue" to send it to the destination.' : NOT_SENT) };
            if (!it.enabled) throw httpError(400, 'This integration is switched off.');
            const notSent = (reason) => { log({ kind: 'outbox', integration: it.id, event: input.event, status: 'not-sent', reason }); return { status: 'not-sent', reason, body: env.body, headers: env.headers }; };
            if (!deliver) return notSent(NOT_SENT);
            const dests = destinations(); const d = dests.find((x) => x.name === it.destination);
            if (!d) return notSent(notSentFor(it.destination ? 'there is no destination called "' + it.destination + '" (add it in Core: vsa-idle destination add).' : 'this integration has no destination name.'));
            if (!d.events.includes(input.event)) return notSent(notSentFor('the destination "' + d.name + '" is not allowed to receive "' + input.event + '" (the owner set its events).'));
            try {
                const res = await deliver.send(d.name, { body: env.body, headers: env.headers });
                const status = res && res.ok ? 'sent' : 'failed';
                log({ kind: 'outbox', integration: it.id, event: input.event, status, http: res && res.status });
                return { status, http: res && res.status, body: env.body, headers: env.headers };
            } catch (err) {
                const reason = String(err && err.message ? err.message : 'delivery failed').slice(0, 200);
                log({ kind: 'outbox', integration: it.id, event: input.event, status: 'failed', reason });
                return { status: 'failed', reason, body: env.body, headers: env.headers };
            }
        });
        if (route === 'verify') {
            const it = find(input.id); if (it.kind !== 'incoming') throw httpError(400, 'Only incoming integrations verify messages.'); if (!it.enabled) throw httpError(400, 'This integration is switched off.');
            const r = B.verify(secrets[it.id], it.nonces, { timestamp: input.timestamp, nonce: input.nonce, body: input.body, signature: input.signature }, now());
            if (r.ok) { let ev = null; try { ev = JSON.parse(input.body).event; } catch (e) { /* not JSON */ } if (!it.events.includes(ev)) { it.nonces.pop(); log({ kind: 'verify', integration: it.id, ok: false, reason: 'event not in scope' }); return { ok: false, reason: 'The event is not in this integration\'s scope.' }; } save(); }
            log({ kind: 'verify', integration: it.id, ok: r.ok, reason: r.reason }); return { ok: r.ok, reason: r.reason };
        }
        if (route === 'history') return { history: history.slice(-100).reverse() };
        throw httpError(404, 'Unknown route.');
    }
    function stop() { /* no timers */ }
    return { handle, stop };
}

module.exports = { create };
