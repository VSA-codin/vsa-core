/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Fleet Manager (spec 22.8), manual: a register of the VSA Core installations you run (a PC, a VPS, a Docker host), with a per-device key you can revoke,
// configuration snapshots you paste or import (compared against each other), and an update plan that says which installation is behind a target version
// and what to do by hand. What does NOT exist: pairing over the network, remote reads or remote commands. Core has no channel for that, so every fact here
// is something you entered. Nothing is run on any device.

const crypto = require('crypto');
const { plainText, cleanLabel } = require('../_shared/text');
const { looksSecret } = require('../_shared/seal');

const ROLES = Object.freeze(['desktop', 'vps', 'docker', 'other']);
const MAX_DEVICES = 30;
const MAX_SNAPSHOTS = 10;
const MAX_MODULES = 60;
const MAX_SETTINGS = 60;
const MAX_REVOKED = 100;
const SECRET_KEY = /(token|secret|password|passwd|cookie|session|login|steam[_-]?id|api[_-]?key|credential|path|folder)/i;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

class FleetError extends Error {}
const fail = (m) => { throw new FleetError(m); };
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function cleanDevice(input, existing) {
    const name = plainText(cleanLabel(input.name === undefined && existing ? existing.name : input.name, 60), 60); if (!name) fail('A device needs a name.');
    const role = input.role === undefined && existing ? existing.role : input.role; if (!ROLES.includes(role)) fail('role must be ' + ROLES.join(', ') + '.');
    const version = input.version === undefined ? (existing ? existing.version : null) : (input.version === null || input.version === '' ? null : input.version);
    if (version !== null && (typeof version !== 'string' || !VERSION.test(version))) fail('version must look like 0.98.0 (or be empty when not known).');
    let lastSeen = input.lastSeen === undefined ? (existing ? existing.lastSeen : null) : (input.lastSeen === null || input.lastSeen === '' ? null : input.lastSeen);
    if (lastSeen !== null && (typeof lastSeen !== 'string' || !DATE.test(lastSeen) || Number.isNaN(Date.parse(lastSeen + 'T00:00:00Z')))) fail('lastSeen must be YYYY-MM-DD.');
    const note = input.note === undefined ? (existing ? existing.note : '') : plainText(String(input.note || ''), 300);
    if (looksSecret(note) || looksSecret(name)) fail('This text looks like it holds a secret; it is not kept.');
    return { name, role, version, lastSeen, note };
}

// A snapshot of one installation's configuration, from text you paste: { version, modules: [{ id, enabled, version }], settings: { key: value } }.
// Names that can hold a secret are dropped, secret-looking values are replaced, everything else is kept as short text.
function cleanSnapshot(text) {
    if (typeof text !== 'string' || text.length > 100000) fail('The snapshot is missing or too large.');
    let v; try { v = JSON.parse(text); } catch (e) { fail('The snapshot is not valid JSON.'); }
    if (!isObj(v)) fail('The snapshot must be an object.');
    if (v.version !== undefined && v.version !== null && (typeof v.version !== 'string' || !VERSION.test(v.version))) fail('The snapshot version must look like 0.98.0.');
    if (!Array.isArray(v.modules) || v.modules.length > MAX_MODULES) fail('"modules" must be a list of at most ' + MAX_MODULES + '.');
    const seen = new Set();
    const modules = v.modules.map((m, i) => {
        if (!isObj(m) || typeof m.id !== 'string' || !/^[a-z0-9-]{2,40}$/.test(m.id)) fail('module ' + (i + 1) + ': "id" is not valid.'); if (seen.has(m.id)) fail('module "' + m.id + '" appears twice.'); seen.add(m.id);
        if (typeof m.enabled !== 'boolean') fail('module "' + m.id + '": "enabled" must be true or false.');
        if (m.version !== undefined && m.version !== null && (typeof m.version !== 'string' || !VERSION.test(m.version))) fail('module "' + m.id + '": version must look like 1.0.0.');
        return { id: m.id, enabled: m.enabled, version: m.version || null };
    }).sort((a, b) => a.id.localeCompare(b.id));
    const settings = {}; let dropped = 0;
    if (v.settings !== undefined) {
        if (!isObj(v.settings)) fail('"settings" must be an object.');
        const keys = Object.keys(v.settings); if (keys.length > MAX_SETTINGS) fail('At most ' + MAX_SETTINGS + ' settings.');
        for (const k of keys) {
            if (!/^[A-Za-z0-9_.-]{1,60}$/.test(k)) fail('A setting name is not valid.'); if (SECRET_KEY.test(k)) { dropped++; continue; }
            const x = v.settings[k]; if (x !== null && !['string', 'number', 'boolean'].includes(typeof x)) fail('setting "' + k + '" must be text, a number, true/false or null.');
            settings[k] = typeof x === 'string' ? (looksSecret(x) ? '[secret removed]' : plainText(x, 80)) : x;
        }
    }
    return { version: v.version || null, modules, settings, dropped };
}

// Difference between two snapshots. Compares only what both contain; a module present on one side only is reported as such.
function compare(a, b) {
    const ma = new Map(a.modules.map((m) => [m.id, m])), mb = new Map(b.modules.map((m) => [m.id, m])); const out = { version: a.version === b.version ? null : [a.version, b.version], modules: [], settings: [] };
    for (const id of new Set([...ma.keys(), ...mb.keys()])) { const x = ma.get(id), y = mb.get(id); if (!x) out.modules.push({ id, change: 'only-in-second', second: y }); else if (!y) out.modules.push({ id, change: 'only-in-first', first: x }); else if (x.enabled !== y.enabled || x.version !== y.version) out.modules.push({ id, change: 'differs', first: x, second: y }); }
    for (const k of new Set([...Object.keys(a.settings), ...Object.keys(b.settings)])) { const has = (o) => Object.prototype.hasOwnProperty.call(o, k); if (!has(a.settings)) out.settings.push({ key: k, change: 'only-in-second', second: b.settings[k] }); else if (!has(b.settings)) out.settings.push({ key: k, change: 'only-in-first', first: a.settings[k] }); else if (a.settings[k] !== b.settings[k]) out.settings.push({ key: k, change: 'differs', first: a.settings[k], second: b.settings[k] }); }
    out.modules.sort((x, y) => x.id.localeCompare(y.id)); out.settings.sort((x, y) => x.key.localeCompare(y.key)); return out;
}

const parseV = (v) => v.split('.').map(Number);
function cmpVersion(a, b) { const x = parseV(a), y = parseV(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; }

// Which devices are behind the target, and the steps for each. Revoked devices are listed but get no steps. Nothing is run.
function updatePlan(devices, target) {
    if (typeof target !== 'string' || !VERSION.test(target)) fail('The target version must look like 0.99.0.');
    return devices.map((d) => {
        if (d.revoked) return { id: d.id, name: d.name, state: 'revoked', steps: [] };
        if (d.version === null) return { id: d.id, name: d.name, state: 'unknown-version', steps: ['Look at the version on this device (vsa-idle --version) and enter it here.'] };
        const c = cmpVersion(d.version, target);
        if (c >= 0) return { id: d.id, name: d.name, state: c === 0 ? 'current' : 'newer', steps: [] };
        const steps = ['Build or download vsa-core-' + target + '.zip and check its checksum against the release manifest.', 'Copy it to the device.', d.role === 'docker' ? 'Rebuild the image from the new release and restart the container.' : 'Run the release\'s deploy script with the zip, then wait for "Done: version ' + target + ' is running".', 'Run "vsa-idle doctor" on the device and enter the new version here.'];
        return { id: d.id, name: d.name, state: 'behind', from: d.version, steps };
    });
}

const newKey = () => crypto.randomBytes(24).toString('hex');
const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex');

module.exports = { FleetError, ROLES, MAX_DEVICES, MAX_SNAPSHOTS, MAX_REVOKED, cleanDevice, cleanSnapshot, compare, cmpVersion, updatePlan, newKey, hashKey, VERSION };
