/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Module Compatibility Matrix and Maintenance Registry (spec 12.42). One row per module from what the module DECLARES in module.json plus what Core
// knows about itself. A field the module does not declare is "unknown", never "ok". Nothing is taken from popularity, stars or download counts.
// Optional manifest fields read here (all free text or short values, validated): requires {core, node, os[]}, license, maintainer, lastUpdated (YYYY-MM-DD),
// deprecated (string reason), supersededBy (id), audit (string: who/when, only shown as the module claims it), dataSchema (integer).
// Not covered: known vulnerabilities of a module's own dependencies (modules ship none today; a module with its own packages is not supported, see
// docs/MODULE-SIMULATOR.md), automatic fetching of any status, a registry of maintainers.

const fs = require('fs');
const path = require('path');

const parts = (v) => String(v).split('.').slice(0, 3).map((x) => parseInt(x, 10) || 0);
function cmp(a, b) { const x = parts(a); const y = parts(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1; } return 0; }
// supports ">=1.2.3", ">1", "<=", "<", "=1.2.3" or "1.2.3"; anything else is unreadable (null)
function satisfies(version, range) {
    const m = /^\s*(>=|<=|>|<|=)?\s*(\d+(?:\.\d+){0,2})\s*$/.exec(String(range));
    if (!m) return null;
    const c = cmp(version, m[2]); const op = m[1] || '=';
    return op === '>=' ? c >= 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : op === '<' ? c < 0 : c === 0;
}
const short = (v, n = 80) => (typeof v === 'string' && v.trim() ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) : null);

function row(manifest, env, now) {
    const m = manifest || {}; const req = m.requires && typeof m.requires === 'object' ? m.requires : {};
    const notes = []; const field = (v) => (v === null || v === undefined ? 'unknown' : v);
    const check = (what, range, actual) => {
        if (range === undefined) return 'not declared';
        const ok = satisfies(actual, range);
        if (ok === null) { notes.push(what + ': the requirement "' + String(range).slice(0, 30) + '" cannot be read'); return 'unreadable'; }
        if (!ok) notes.push(what + ': needs ' + String(range).slice(0, 30) + ', this machine has ' + actual);
        return ok ? 'ok' : 'NOT COMPATIBLE';
    };
    const osList = Array.isArray(req.os) ? req.os.filter((x) => typeof x === 'string').slice(0, 5) : null;
    const osOk = osList === null ? 'not declared' : osList.includes(env.platform) ? 'ok' : 'NOT COMPATIBLE';
    if (osOk === 'NOT COMPATIBLE') notes.push('os: made for ' + osList.join(', ') + ', this machine is ' + env.platform);
    const last = short(m.lastUpdated, 10); let ageDays = null;
    if (last && /^\d{4}-\d{2}-\d{2}$/.test(last)) { const t = Date.parse(last); if (Number.isFinite(t)) ageDays = Math.floor((now - t) / 86400000); }
    if (ageDays !== null && ageDays > 540) notes.push('no update declared for ' + ageDays + ' days: possibly abandoned');
    if (ageDays === null) notes.push('last update unknown');
    const deprecated = short(m.deprecated, 120);
    if (deprecated) notes.push('DEPRECATED by its own manifest: ' + deprecated);
    if (short(m.supersededBy, 24)) notes.push('replaced by ' + short(m.supersededBy, 24));
    return {
        id: short(m.id, 24), version: short(m.version, 20), core: check('core', req.core, env.core), node: check('node', req.node, env.node), os: osOk,
        dataSchema: m.dataSchema === undefined ? 'not declared' : Number.isInteger(m.dataSchema) ? m.dataSchema : 'unreadable',
        lastUpdated: field(last), ageDays, license: field(short(m.license, 40)), maintainer: field(short(m.maintainer, 60)), audit: field(short(m.audit, 80)),
        deprecated: deprecated || null, dependencies: 'none (a module has no packages of its own)', knownVulnerabilities: 'not tracked for modules (no own dependencies to check)',
        notes
    };
}

// manifests: [module.json objects]. env: { core: '0.83.0', node: '22.1.0', platform: 'linux' }
function matrix(manifests, env, { now = Date.now() } = {}) {
    const e = { core: env.core, node: String(env.node).replace(/^v/, ''), platform: env.platform };
    const rows = manifests.map((m) => { const r = row(m, e, now); r.compatible = ![r.core, r.node, r.os].includes('NOT COMPATIBLE'); return r; });
    return { env: e, rows, note: 'Built from what each module declares. "unknown" means it does not say, not that it is fine. Nothing here uses popularity, and an "audit" entry is the module\'s own claim, not a review made here.' };
}

function readManifests(dirs) {
    const out = [];
    for (const d of dirs) {
        let names = []; try { names = fs.readdirSync(d).sort(); } catch (err) { continue; }
        for (const n of names) { try { out.push(JSON.parse(fs.readFileSync(path.join(d, n, 'module.json'), 'utf8'))); } catch (err) { /* not a module folder */ } }
    }
    return out;
}

module.exports = { matrix, satisfies, readManifests };
