/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Runtime Integrity Monitor (spec 12.14). Compares the files that run (bin/, src/, modules/, twofa/, deploy/, package.json, package-lock.json) with the
// manifest of SHA-256 hashes that was made when this version was packed ("integrity-manifest.json", made by scripts/make-manifest.js).
//
// A difference is shown with the file, what kind of difference it is (changed, missing, extra), which component it belongs to and what that means.
// It does not assume an attack: an interrupted update, a manual fix or a different line ending look the same. A changed MODULE is not started
// (it is the only component that can be left out without stopping the program); a changed CORE file is reported loudly and the owner is told to verify
// or reinstall, because the monitor itself runs inside that code.
//
// Honest limits: the manifest sits next to the files, so someone who can change the files can change the manifest too. Without a signature checked
// against a key kept elsewhere (the update chain of stage 3, not done yet) this finds accidents, partial updates and edits made by someone who did not
// also rewrite the manifest. It does not protect against the administrator of this machine.
// Not covered yet: unexpected child processes, permission changes of the folders, network settings (see docs/INTEGRITY.md).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MANIFEST = 'integrity-manifest.json';
const SCHEMA = 1;
const DIRS = ['bin', 'src', 'modules', 'twofa', 'deploy', 'scripts'];
const FILES = ['package.json', 'package-lock.json', 'security-exceptions.json', 'feature-risks.json', 'evidence-claims.json', 'release-results.json', 'data-inventory.json', 'data-flows.json', 'privacy-changes.json', 'steam-integrations.json', 'scorecard.json', 'deployment-profiles.json', 'incident-playbooks.json', 'conformance.json'];
const SKIP_DIR = new Set(['node_modules', 'test', '.git']);
const MAX_FILES = 5000;

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function walk(root, rel, out) {
    let entries;
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch (err) { return; }
    for (const e of entries) {
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) walk(root, r, out); } else if (e.isFile() && !/\.(log|tmp)$/i.test(e.name)) out.push(r);
        if (out.length > MAX_FILES) return;
    }
}

function listFiles(root) {
    const out = [];
    for (const d of DIRS) walk(root, d, out);
    for (const f of FILES) { try { if (fs.statSync(path.join(root, f)).isFile()) out.push(f); } catch (err) { /* optional */ } }
    return out.sort();
}

function hashFile(root, rel) { return sha(fs.readFileSync(path.join(root, rel))); }

function buildManifest(root, { version = null, now = () => new Date() } = {}) {
    const files = {};
    for (const rel of listFiles(root)) files[rel] = hashFile(root, rel);
    let v = version;
    if (!v) { try { v = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version; } catch (err) { v = 'unknown'; } }
    return { schema: SCHEMA, version: v, createdAt: now().toISOString(), count: Object.keys(files).length, files };
}

// Which part of the program a file belongs to. Modules are the only parts that can be left out on their own.
function componentOf(rel) {
    let m = /^modules\/(_shared)(\/|$)/.exec(rel);
    if (m) return { name: 'modules-shared', kind: 'module-all' };
    m = /^modules\/([a-z0-9-]+)\//.exec(rel);
    if (m) return { name: m[1], kind: 'module' };
    if (rel.startsWith('twofa/')) return { name: 'twofa', kind: 'module' };
    if (rel.startsWith('deploy/') || rel.startsWith('scripts/')) return { name: 'tools', kind: 'tools' };
    return { name: 'core', kind: 'core' };
}

const IMPACT = {
    core: 'A file of the program itself differs from the shipped version. The monitor runs inside this code, so it cannot vouch for itself: verify the files or reinstall this version.',
    module: 'This module will not be started until its files match again (or you approve the new version yourself).',
    'module-all': 'Shared module code differs: every module that uses it is not started.',
    tools: 'An install or build helper differs. The running program is not affected, the next update may be.'
};

function readManifest(root) {
    let text;
    try { text = fs.readFileSync(path.join(root, MANIFEST), 'utf8'); } catch (err) { return { error: err.code === 'ENOENT' ? 'absent' : 'unreadable' }; }
    try {
        const m = JSON.parse(text);
        if (!m || m.schema !== SCHEMA || !m.files || typeof m.files !== 'object') return { error: 'unsupported' };
        return { manifest: m };
    } catch (err) { return { error: 'damaged' }; }
}

// -> { state: 'ok' | 'differs' | 'no-manifest' | 'manifest-unusable', version, checked, differences: [{file, kind, component, componentKind, impact}], affectedModules: [name] , allModules: bool }
// package-lock.json: an install made with an older deploy.sh ran "npm install", which rewrites the lock file, so on an INSTALLED copy a changed lock
// is a note (lockRewritten), not a difference. A release being examined before install (strictLock) is compared in full.
function verify(root, { manifest = null, strictLock = false } = {}) {
    let m = manifest;
    if (!m) {
        const r = readManifest(root);
        if (!r.manifest) return { state: r.error === 'absent' ? 'no-manifest' : 'manifest-unusable', reason: r.error, differences: [], affectedModules: [], allModules: false, checked: 0 };
        m = r.manifest;
    }
    const differences = [];
    let lockRewritten = false;
    const expected = Object.keys(m.files);
    for (const rel of expected) {
        let actual = null;
        try { actual = hashFile(root, rel); } catch (err) { /* missing */ }
        if (actual === null) differences.push({ file: rel, kind: 'missing' });
        else if (actual !== m.files[rel]) { if (rel === 'package-lock.json' && !strictLock) lockRewritten = true; else differences.push({ file: rel, kind: 'changed' }); }
    }
    const known = new Set(expected);
    for (const rel of listFiles(root)) if (!known.has(rel)) differences.push({ file: rel, kind: 'extra' });
    const affected = new Set();
    let allModules = false;
    for (const d of differences) {
        const c = componentOf(d.file);
        d.component = c.name; d.componentKind = c.kind; d.impact = IMPACT[c.kind];
        if (c.kind === 'module') affected.add(c.name);
        if (c.kind === 'module-all') allModules = true;
    }
    return { state: differences.length ? 'differs' : 'ok', lockRewritten, version: m.version, createdAt: m.createdAt, checked: expected.length, differences, affectedModules: [...affected].sort(), allModules };
}

// Entries of the module list (objects with "path") minus those whose folder holds a difference. Returns { keep, skipped: [{path, reason}] }.
function filterModules(entries, result, root) {
    if (!result || result.state !== 'differs') return { keep: entries, skipped: [] };
    const bad = result.differences.filter((d) => d.componentKind === 'module' || d.componentKind === 'module-all').map((d) => path.resolve(root, d.file));
    const keep = [];
    const skipped = [];
    for (const e of entries) {
        const folder = e && typeof e.path === 'string' ? path.resolve(e.path) : null;
        const hit = folder && (result.allModules || bad.some((f) => f === folder || f.startsWith(folder + path.sep)));
        if (hit && folder.startsWith(path.resolve(root) + path.sep)) skipped.push({ path: e.path, reason: 'its files differ from the shipped version' });
        else keep.push(e);
    }
    return { keep, skipped };
}

module.exports = { buildManifest, verify, filterModules, componentOf, readManifest, listFiles, MANIFEST, SCHEMA, IMPACT };
