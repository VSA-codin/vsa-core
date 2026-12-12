/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Dependency graph, SBOM, THIRD-PARTY-NOTICES and license report (spec 12.40, 12.43), built from package-lock.json only: no network, no install.
// Every component comes with name, version, license as declared in the lock, where it is downloaded from, its integrity hash, whether it runs an
// install script, and who depends on it. This reads what the lock SAYS; it does not check that node_modules matches the lock (npm ci does that).
// "Maintenance status", "vulnerabilities" and "audit status" are NOT known from a lock: vulnerabilities come from a local advisory file
// (src/vuln-watch.js); maintenance status is shown as unknown rather than guessed.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ALLOWED = Object.freeze(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Apache-2.0', 'BlueOak-1.0.0', 'CC0-1.0', 'Unlicense', 'Python-2.0', 'Zlib']);
const REVIEW = Object.freeze(['MPL-2.0', 'LGPL-2.1', 'LGPL-3.0', 'LGPL-2.1-only', 'LGPL-3.0-only', 'LGPL-2.1-or-later', 'LGPL-3.0-or-later', 'CC-BY-4.0', 'CC-BY-3.0', 'EPL-2.0']);
const BLOCKED_RE = /^(A?GPL-|SSPL|BUSL|Commons-Clause|UNLICENSED$|SEE LICENSE|PROPRIETARY)/i;

function readLock(root) {
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
    if (!lock || typeof lock !== 'object' || !lock.packages || typeof lock.packages !== 'object') throw new Error('package-lock.json has no "packages" (lockfileVersion 2 or 3 is needed)');
    const rootPkg = lock.packages[''] || {};
    const components = [];
    for (const [key, v] of Object.entries(lock.packages)) {
        if (!key || v.link) continue;
        const name = v.name || key.replace(/^.*node_modules\//, '');
        let host = null; try { host = v.resolved ? new URL(v.resolved).hostname : null; } catch (err) { /* not a URL */ }
        components.push({ name, version: String(v.version || ''), path: key, license: typeof v.license === 'string' ? v.license : (v.license && v.license.type) || null, resolved: v.resolved || null, host, integrity: v.integrity || null, installScript: !!v.hasInstallScript, dev: !!v.dev, optional: !!v.optional, workspace: !v.resolved && !key.includes('node_modules/'), requires: Object.keys(Object.assign({}, v.dependencies, v.optionalDependencies)) });
    }
    components.sort((a, b) => (a.name + a.version).localeCompare(b.name + b.version));
    return { root: { name: rootPkg.name || null, version: rootPkg.version || null, license: rootPkg.license || null, direct: Object.keys(rootPkg.dependencies || {}) }, components };
}

// Who depends on `name` (direct dependents, and everything that is affected through them).
function impactOf(components, name) {
    const byName = new Map(); for (const c of components) { if (!byName.has(c.name)) byName.set(c.name, []); byName.get(c.name).push(c); }
    const dependents = new Map(); for (const c of components) for (const r of c.requires) { if (!dependents.has(r)) dependents.set(r, new Set()); dependents.get(r).add(c.name); }
    const direct = [...(dependents.get(name) || [])].sort();
    const all = new Set(); const todo = [...direct];
    while (todo.length) { const n = todo.pop(); if (all.has(n) || n === name) continue; all.add(n); for (const d of dependents.get(n) || []) todo.push(d); }
    return { name, present: byName.has(name), versions: (byName.get(name) || []).map((c) => c.version), directDependents: direct, affected: [...all].sort() };
}

const purl = (c) => 'pkg:npm/' + (c.name.startsWith('@') ? '%40' + c.name.slice(1) : c.name) + '@' + c.version;
function hashOf(integrity) {
    const m = /^(sha512|sha256|sha1)-(.+)$/.exec(integrity || '');
    if (!m) return null;
    const alg = { sha512: 'SHA-512', sha256: 'SHA-256', sha1: 'SHA-1' }[m[1]];
    try { return { alg, content: Buffer.from(m[2], 'base64').toString('hex') }; } catch (err) { return null; }
}

// CycloneDX 1.5 JSON. The serial number is made from the lock's hash, so the same lock gives the same SBOM (no timestamp unless one is passed).
function sbom(root, { timestamp = null } = {}) {
    const g = readLock(root);
    const lockHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'package-lock.json'))).digest('hex');
    const h = lockHash.slice(0, 32);
    const serial = 'urn:uuid:' + [h.slice(0, 8), h.slice(8, 12), '4' + h.slice(13, 16), '8' + h.slice(17, 20), h.slice(20, 32)].join('-');
    const doc = {
        bomFormat: 'CycloneDX', specVersion: '1.5', serialNumber: serial, version: 1,
        metadata: Object.assign(timestamp ? { timestamp } : {}, { component: { type: 'application', name: g.root.name || 'vsa-core', version: g.root.version || '', licenses: g.root.license ? [{ license: { id: g.root.license } }] : [] }, properties: [{ name: 'vsa:source', value: 'package-lock.json sha256 ' + lockHash }] }),
        components: g.components.filter((c) => !c.workspace).map((c) => {
            const out = { type: 'library', 'bom-ref': purl(c), name: c.name, version: c.version, purl: purl(c) };
            if (c.license) out.licenses = [/[() ]/.test(c.license) ? { expression: c.license } : { license: { id: c.license } }];
            const hh = hashOf(c.integrity); if (hh) out.hashes = [hh];
            if (c.resolved) out.externalReferences = [{ type: 'distribution', url: c.resolved }];
            return out;
        }),
        dependencies: g.components.filter((c) => !c.workspace).map((c) => ({ ref: purl(c), dependsOn: c.requires.map((r) => g.components.find((x) => x.name === r)).filter(Boolean).map(purl) }))
    };
    return doc;
}

// Evaluates an SPDX expression: "A OR B" is fine if either is; "A AND B" needs both. -> 'allowed' | 'review' | 'blocked' | 'unknown'
function classify(expr) {
    if (!expr) return 'unknown';
    const e = String(expr).trim().replace(/^\(|\)$/g, '');
    if (/\sOR\s/.test(e)) { const parts = e.split(/\s+OR\s+/).map(classify); return parts.includes('allowed') ? 'allowed' : parts.includes('review') ? 'review' : parts.every((p) => p === 'blocked') ? 'blocked' : 'unknown'; }
    if (/\sAND\s/.test(e)) { const parts = e.split(/\s+AND\s+/).map(classify); return parts.includes('blocked') ? 'blocked' : parts.includes('unknown') ? 'unknown' : parts.includes('review') ? 'review' : 'allowed'; }
    const id = e.replace(/^\(|\)$/g, '').trim();
    if (ALLOWED.includes(id)) return 'allowed';
    if (REVIEW.includes(id)) return 'review';
    if (BLOCKED_RE.test(id)) return 'blocked';
    return 'unknown';
}

function licenseReport(root) {
    const g = readLock(root);
    const rows = g.components.filter((c) => !c.workspace).map((c) => ({ name: c.name, version: c.version, license: c.license, verdict: classify(c.license) }));
    const count = (v) => rows.filter((r) => r.verdict === v).length;
    return { project: g.root.license || null, total: rows.length, allowed: count('allowed'), review: count('review'), blocked: count('blocked'), unknown: count('unknown'), attention: rows.filter((r) => r.verdict !== 'allowed'), note: 'Licenses are the ones DECLARED in package-lock.json. This is not legal advice and does not read the license text.' };
}

// THIRD-PARTY-NOTICES text. The license text of a package is added when it is in node_modules (LICENSE, LICENCE or COPYING, up to 20 KB).
function notices(root, { includeText = true } = {}) {
    const g = readLock(root);
    const lines = ['THIRD-PARTY NOTICES for ' + (g.root.name || 'vsa-core') + ' ' + (g.root.version || ''), '', 'This program uses the components below under their own licenses. The list is made from package-lock.json; the license names are the ones the packages declare.', ''];
    for (const c of g.components.filter((x) => !x.workspace && !x.dev)) {
        lines.push('== ' + c.name + ' ' + c.version + ' - ' + (c.license || 'license not declared') + ' ==');
        if (includeText) {
            for (const n of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'COPYING']) {
                const f = path.join(root, c.path, n);
                try { const st = fs.statSync(f); if (st.isFile() && st.size <= 20480) { lines.push(fs.readFileSync(f, 'utf8').trim(), ''); break; } } catch (err) { /* next name */ }
            }
        }
        lines.push('');
    }
    return lines.join('\n');
}

module.exports = { readLock, impactOf, sbom, classify, licenseReport, notices, ALLOWED, REVIEW };
