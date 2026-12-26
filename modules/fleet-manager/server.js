/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Fleet Manager (spec 22.8). A manual register. No capability, no network code: nothing is read from or sent to any device.

const path = require('path');
const crypto = require('crypto');
const { readJson, writeJson } = require('../_shared/store');
const { csvCell } = require('../_shared/csv');
const F = require('./fleet');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const file = path.join(moduleData, 'fleet.json');
    let devices = []; let damaged = false;
    { const r = readJson(file, null, { maxBytes: 3 * 1024 * 1024 }); damaged = r.damaged;
      for (const d of isObj(r.value) && Array.isArray(r.value.devices) ? r.value.devices.slice(0, F.MAX_DEVICES) : []) { try {
        const c = F.cleanDevice(d, null);
        const snaps = []; for (const s of (Array.isArray(d.snapshots) ? d.snapshots : []).slice(-F.MAX_SNAPSHOTS)) { const cs = F.cleanSnapshot(JSON.stringify({ version: s.version, modules: s.modules, settings: s.settings })); snaps.push(Object.assign(cs, { at: Number.isFinite(s.at) ? s.at : null, label: plainText(String(s.label || ''), 60) })); }
        devices.push(Object.assign(c, { id: String(d.id).slice(0, 12), keyHash: typeof d.keyHash === 'string' && /^[a-f0-9]{64}$/.test(d.keyHash) ? d.keyHash : null, keyAt: Number.isFinite(d.keyAt) ? d.keyAt : null, revoked: d.revoked === true, revokedAt: Number.isFinite(d.revokedAt) ? d.revokedAt : null, revokedReason: plainText(String(d.revokedReason || ''), 120), snapshots: snaps, createdAt: Number.isFinite(d.createdAt) ? d.createdAt : null }));
      } catch (e) { damaged = true; } } }
    const save = () => writeJson(file, { version: 1, devices });
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof F.FleetError) throw httpError(400, err.message); throw err; } };
    const find = (id) => { const d = devices.find((x) => x.id === String(id)); if (!d) throw httpError(404, 'No such device.'); return d; };
    const view = (d) => ({ id: d.id, name: d.name, role: d.role, version: d.version, lastSeen: d.lastSeen, note: d.note, hasKey: Boolean(d.keyHash), keyAt: d.keyAt, revoked: d.revoked, revokedAt: d.revokedAt, revokedReason: d.revokedReason, snapshots: d.snapshots.map((s, i) => ({ index: i, at: s.at, label: s.label, version: s.version, modules: s.modules.length, droppedSettings: s.dropped })) });
    const info = ['This is a register you keep by hand. Core has no way to pair with, read from or command another installation, so every fact here is something you entered.', 'A device key is shown once and only a hash is kept. Revoking it marks the device as no longer trusted in this register; it cannot cut the device off by itself.', 'The update plan lists steps for you to do. Nothing is run on any device.'];

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (route === 'state' && method === 'GET') return { damaged, roles: F.ROLES, limits: { devices: F.MAX_DEVICES, snapshots: F.MAX_SNAPSHOTS }, devices: devices.map(view), remoteAvailable: false, notes: info };
        if (method !== 'POST') throw httpError(405, 'Use POST.');
        if (route === 'save') return wrap(() => {
            const existing = input.id ? find(input.id) : null; if (!existing && devices.length >= F.MAX_DEVICES) throw httpError(400, 'At most ' + F.MAX_DEVICES + ' devices.');
            const c = F.cleanDevice(input, existing); if (existing && existing.revoked) throw httpError(400, 'A revoked device cannot be edited; add it again as a new device.');
            if (devices.some((x) => x !== existing && x.name.toLowerCase() === c.name.toLowerCase())) throw httpError(409, 'A device with this name already exists.');
            if (existing) Object.assign(existing, c); else devices.push(Object.assign(c, { id: 'f' + crypto.randomBytes(3).toString('hex'), keyHash: null, keyAt: null, revoked: false, revokedAt: null, revokedReason: '', snapshots: [], createdAt: now() }));
            save(); return { device: view(existing || devices[devices.length - 1]) };
        });
        if (route === 'key/create') {
            const d = find(input.id); if (d.revoked) throw httpError(400, 'This device is revoked.'); if (d.keyHash && input.confirm !== true) throw httpError(400, 'This device has a key. Send "confirm": true to replace it; the old key stops being valid.');
            const key = F.newKey(); d.keyHash = F.hashKey(key); d.keyAt = now(); save(); return { key, note: 'Shown once. Copy it now; only a hash is kept.', device: view(d) };
        }
        if (route === 'key/check') { const d = find(input.id); if (typeof input.key !== 'string') throw httpError(400, 'Give the key.'); const ok = Boolean(d.keyHash) && !d.revoked && crypto.timingSafeEqual(Buffer.from(F.hashKey(input.key)), Buffer.from(d.keyHash)); return { ok, reason: ok ? null : d.revoked ? 'This device is revoked.' : 'The key does not match.' }; }
        if (route === 'revoke') {
            if (input.confirm !== true) throw httpError(400, 'Send "confirm": true to revoke this device.'); const d = find(input.id); if (d.revoked) throw httpError(400, 'Already revoked.');
            d.revoked = true; d.revokedAt = now(); d.revokedReason = plainText(String(input.reason || ''), 120); d.keyHash = null; save(); return { device: view(d) };
        }
        if (route === 'delete') { if (input.confirm !== true) throw httpError(400, 'Send "confirm": true.'); const d = find(input.id); devices.splice(devices.indexOf(d), 1); save(); return { ok: true }; }
        if (route === 'snapshot/add') return wrap(() => {
            const d = find(input.id); if (d.revoked) throw httpError(400, 'This device is revoked.');
            const s = F.cleanSnapshot(input.text); s.at = now(); s.label = plainText(String(input.label || ''), 60);
            d.snapshots.push(s); if (d.snapshots.length > F.MAX_SNAPSHOTS) d.snapshots.splice(0, d.snapshots.length - F.MAX_SNAPSHOTS);
            if (s.version) d.version = s.version; save(); return { device: view(d), droppedSettings: s.dropped };
        });
        if (route === 'compare') return wrap(() => {
            const pick = (ref) => { if (!isObj(ref)) throw httpError(400, 'Give { id, index } for both sides.'); const d = find(ref.id); const s = d.snapshots[ref.index === undefined ? d.snapshots.length - 1 : ref.index]; if (!s) throw httpError(404, 'No such snapshot for ' + d.name + '.'); return { d, s }; };
            const a = pick(input.first), b = pick(input.second); return { first: a.d.name, second: b.d.name, diff: F.compare(a.s, b.s) };
        });
        if (route === 'plan') return wrap(() => ({ target: input.target, plan: F.updatePlan(devices, input.target), note: 'Steps for you to do by hand; nothing was run.' }));
        if (route === 'export') {
            const rows = ['name,role,version,last_seen,key,revoked,note'];
            for (const d of devices) rows.push([d.name, d.role, d.version || '', d.lastSeen || '', d.keyHash ? 'set' : '', d.revoked ? 'yes' : '', d.note].map(csvCell).join(','));
            return { format: 'csv', text: rows.join('\n') + '\n' };
        }
        throw httpError(404, 'Unknown route.');
    }
    function stop() { /* no timers */ }
    return { handle, stop };
}
const { plainText } = require('../_shared/text');

module.exports = { create };
