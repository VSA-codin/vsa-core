/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Air-gapped update check (spec 5.1, 12.35 and 12.63). A release zip that reached this machine by hand (USB stick, scp, a download
// made somewhere else) is examined BEFORE anything is installed:
//   - its SHA-256 is shown, and compared with the one you got from the release channel when you pass it (--sha256);
//   - the zip is read strictly (src/zip-read.js: no links, no "..", no zip bombs) and unpacked into a private staging folder;
//   - every file is compared with the release's own integrity manifest, and the version with the installed one;
//   - the changes (files, modules, dependencies, migrations) are listed, and every source file is COMPILED (never run) to catch damage.
// Nothing is installed here, no code of the release is executed, and nothing goes over the network. The install itself is a separate
// command (deploy/deploy.sh), which keeps the old version for a rollback and never touches your data.
//
// What this does NOT prove: the manifest and the hash both come from the same place as the zip, so without a hash you obtained from
// a different channel the check shows that the zip is complete and consistent, not who made it. Signatures (TUF-style) are not built yet.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const integrity = require('./integrity');
const { openZipFile, extractTo, ZipError } = require('./zip-read');

const TOP = 'vsa-core';
const SOURCE_DIRS = ['bin/', 'src/', 'modules/', 'twofa/', 'scripts/'];

const sha256Of = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
function sha256File(file) {
    const h = crypto.createHash('sha256');
    const fd = fs.openSync(file, 'r');
    try { const b = Buffer.alloc(1 << 20); let n; while ((n = fs.readSync(fd, b, 0, b.length, null)) > 0) h.update(b.slice(0, n)); } finally { fs.closeSync(fd); }
    return h.digest('hex');
}

// "1.2.3" -> [1,2,3]; anything else (pre-release tags, extra text) -> null: such a version is not accepted for an update.
function parseVersion(v) {
    const m = /^(\d{1,4})\.(\d{1,5})\.(\d{1,6})$/.exec(String(v || ''));
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function compareVersions(a, b) {
    const x = parseVersion(a); const y = parseVersion(b);
    if (!x || !y) return null;
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
}

function diffManifests(installed, incoming) {
    const added = []; const removed = []; const changed = [];
    for (const [f, h] of Object.entries(incoming)) { if (!(f in installed)) added.push(f); else if (installed[f] !== h) changed.push(f); }
    for (const f of Object.keys(installed)) if (!(f in incoming)) removed.push(f);
    const byComponent = {};
    const modules = { added: new Set(), removed: new Set(), changed: new Set() };
    const note = (list, key) => {
        for (const f of list) {
            const c = integrity.componentOf(f);
            const k = c.kind === 'module' || c.kind === 'module-all' ? 'modules' : c.kind;
            byComponent[k] = (byComponent[k] || 0) + 1;
            if (c.kind === 'module') modules[key].add(c.name);
        }
    };
    note(added, 'added'); note(removed, 'removed'); note(changed, 'changed');
    return { added, removed, changed, byComponent, modules: { added: [...modules.added].sort(), removed: [...modules.removed].sort(), changed: [...modules.changed].sort() } };
}

function diffDeps(a, b) {
    const x = (a && a.dependencies) || {}; const y = (b && b.dependencies) || {};
    const added = []; const removed = []; const changed = [];
    for (const k of Object.keys(y)) { if (!(k in x)) added.push(k + '@' + y[k]); else if (x[k] !== y[k]) changed.push(k + ': ' + x[k] + ' -> ' + y[k]); }
    for (const k of Object.keys(x)) if (!(k in y)) removed.push(k);
    return { added: added.sort(), removed: removed.sort(), changed: changed.sort() };
}

// Compiles a file without running it. A damaged or truncated file fails here instead of at the first start.
function compiles(text, file) {
    const body = text.startsWith('#!') ? '//' + text : text;
    try { new vm.Script('(function (exports, require, module, __filename, __dirname) {' + body + '\n})', { filename: file }); return null; } catch (err) { return String(err && err.message).slice(0, 120); }
}

function rmTree(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (err) { /* best effort */ } }

// Journal handler: a crash during the check leaves a staging folder behind. Only a folder that looks exactly like ours is removed.
const stagingHandler = {
    completed: () => false,
    rollback(txn) {
        const dir = txn.steps.map((s) => s.meta && s.meta.dir).filter(Boolean).pop();
        if (!dir) return { ok: true, note: 'nothing had been unpacked' };
        const resolved = path.resolve(dir);
        if (path.basename(path.dirname(resolved)) !== 'update-staging' || !/^upd-[a-f0-9]{8,}$/.test(path.basename(resolved))) return { ok: false, note: 'the staging folder name is not one of ours; not removed' };
        rmTree(resolved);
        return { ok: true, note: 'the unpacked copy was removed' };
    }
};

// file: the zip. appRoot: the installed program. dataDir: where the staging folder goes (update-staging/, removed at the end).
// -> report; never throws for a bad zip (that is a "refused" report), throws only for a wrong call.
function inspect({ file, appRoot, dataDir, expectedSha256 = null, allowDowngrade = false, journal = null, now = () => new Date() }) {
    if (!file || !appRoot || !dataDir) throw new Error('file, appRoot and dataDir are required');
    const checks = [];
    const add = (id, status, detail) => checks.push({ id, status, detail });
    const report = { checkedAt: now().toISOString(), file: path.basename(file), size: 0, sha256: null, from: null, to: null, relation: null, verdict: 'refused', checks, changes: null, dependencies: null, migration: null, installed: null, command: null };
    const finish = () => {
        const failed = checks.some((c) => c.status === 'fail');
        const unpinned = checks.some((c) => c.id === 'sha256' && c.status === 'unverified');
        report.verdict = failed ? 'refused' : unpinned ? 'unpinned' : 'ready';
        if (!failed) report.command = 'VSA_EXPECT_SHA256=' + report.sha256 + ' bash ' + path.join(appRoot, 'deploy', 'deploy.sh') + ' ' + file;
        return report;
    };

    // 1. the file and its hash
    try {
        const st = fs.statSync(file);
        if (!st.isFile()) { add('file', 'fail', file + ' is not a file.'); return finish(); }
        report.size = st.size;
        report.sha256 = sha256File(file);
    } catch (err) { add('file', 'fail', 'Cannot read the file (' + (err.code || 'error') + ').'); return finish(); }
    if (expectedSha256) {
        const want = String(expectedSha256).trim().toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(want)) add('sha256', 'fail', 'The checksum you gave is not 64 hexadecimal characters.');
        else if (want !== report.sha256) add('sha256', 'fail', 'The SHA-256 of this file is ' + report.sha256 + ' but you expected ' + want + '. Do not install it.');
        else add('sha256', 'pass', 'SHA-256 matches the one you gave.');
    } else add('sha256', 'unverified', 'No reference checksum given. Compare ' + report.sha256 + ' with the one from the release channel you trust (a different place than this file came from), or run again with --sha256.');
    if (checks.some((c) => c.status === 'fail')) return finish();

    const id = 'upd-' + crypto.randomBytes(5).toString('hex');
    const stagingRoot = path.join(dataDir, 'update-staging');
    const dir = path.join(stagingRoot, id);
    let txn = null;
    try {
        txn = journal ? journal.begin('update-check', { sha256: report.sha256.slice(0, 16) }) : null;
        // 2. strict read
        let zip;
        try { zip = openZipFile(file); } catch (err) { add('zip', 'fail', err instanceof ZipError ? err.message : 'The zip cannot be read.'); return finish(); }
        const names = zip.names();
        if (!names.length || !names.every((n) => n.startsWith(TOP + '/'))) { add('layout', 'fail', 'Every file in the release must be inside the "' + TOP + '/" folder.'); return finish(); }
        for (const need of ['package.json', 'bin/vsa-idle.js', integrity.MANIFEST]) if (!names.includes(TOP + '/' + need)) { add('layout', 'fail', 'The release has no ' + need + '.'); return finish(); }
        add('zip', 'pass', names.length + ' files; no links, no paths leaving the folder, sizes and checksums inside the zip are consistent.');

        // 3. unpack into a private staging folder
        fs.mkdirSync(stagingRoot, { recursive: true, mode: 0o700 });
        if (txn) txn.step('stage', { dir });
        extractTo(zip, dir, { stripTop: TOP });

        // 4. the release against its own manifest
        const rm = integrity.readManifest(dir);
        if (!rm.manifest) { add('manifest', 'fail', 'The integrity manifest of the release cannot be used (' + rm.error + ').'); return finish(); }
        const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
        const v = integrity.verify(dir, { manifest: rm.manifest, strictLock: true });
        report.to = pkg.version;
        if (v.state !== 'ok') add('manifest', 'fail', v.differences.length + ' file(s) differ from the release manifest (e.g. ' + v.differences.slice(0, 3).map((d) => d.file + ' ' + d.kind).join(', ') + ').');
        else if (rm.manifest.version !== pkg.version) add('manifest', 'fail', 'The manifest says version ' + rm.manifest.version + ' but package.json says ' + pkg.version + '.');
        else add('manifest', 'pass', v.checked + ' files match the manifest of version ' + pkg.version + '. The manifest is not signed: it proves the zip is complete and consistent, not who made it.');

        // 5. version against the installed one
        const installedPkg = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
        report.from = installedPkg.version;
        const rel = compareVersions(installedPkg.version, pkg.version);
        report.relation = rel === null ? 'unknown' : rel < 0 ? 'newer' : rel > 0 ? 'older' : 'same';

        // 6. what would change
        const installedFiles = integrity.buildManifest(appRoot).files;
        const d = diffManifests(installedFiles, rm.manifest.files);
        report.changes = { added: d.added.length, removed: d.removed.length, changed: d.changed.length, byComponent: d.byComponent, modules: d.modules, files: { added: d.added.slice(0, 40), removed: d.removed.slice(0, 40), changed: d.changed.slice(0, 60) } };
        report.dependencies = diffDeps(installedPkg, pkg);
        const inst = integrity.verify(appRoot);
        report.installed = { state: inst.state, differences: inst.differences ? inst.differences.length : 0 };
        if (rel === null) add('version', 'fail', 'A version is not plain x.y.z (installed "' + installedPkg.version + '", release "' + pkg.version + '").');
        else if (rel < 0) add('version', 'pass', installedPkg.version + ' -> ' + pkg.version + ' (newer).');
        else if (rel > 0) add('version', allowDowngrade ? 'unverified' : 'fail', 'This release (' + pkg.version + ') is OLDER than the installed ' + installedPkg.version + '. A downgrade can read data in a format it does not know' + (allowDowngrade ? '; you asked for it with --allow-downgrade.' : '; it is refused.'));
        else if (d.added.length || d.removed.length || d.changed.length) add('version', allowDowngrade ? 'unverified' : 'fail', 'Same version number ' + pkg.version + ' but ' + (d.added.length + d.removed.length + d.changed.length) + ' file(s) differ from the installed copy. That is not a normal release.');
        else add('version', 'fail', 'Version ' + pkg.version + ' is already installed and identical; nothing to update.');
        { const rr = require('./trusted-time').checkRelease(dataDir, { version: pkg.version, createdAt: rm.manifest.createdAt }, { allowDowngrade }); add('rollback', rr.status, rr.detail); }
        if (inst.state === 'differs') add('installed', 'unverified', 'The installed copy itself differs from its manifest in ' + inst.differences.length + ' file(s) (vsa-idle integrity). An update replaces them all, but find out why first.');

        // 7. compile every source file (nothing is run)
        let bad = null; let count = 0;
        for (const f of Object.keys(rm.manifest.files)) {
            if (!f.endsWith('.js') || !SOURCE_DIRS.some((p) => f.startsWith(p))) continue;
            count++;
            const msg = compiles(fs.readFileSync(path.join(dir, f), 'utf8'), f);
            if (msg) { bad = f + ': ' + msg; break; }
        }
        add('compile', bad ? 'fail' : 'pass', bad ? 'A source file does not compile: ' + bad : count + ' source files compile. They were only compiled, not run.');

        // 8. data format: the release declares the format it writes (package.json "vsaDataFormat"); the data folder says which it holds
        let dataFormat = 1;
        try { const mk = JSON.parse(fs.readFileSync(path.join(dataDir, 'data-format.json'), 'utf8')); if (Number.isInteger(mk.format) && mk.format >= 1) dataFormat = mk.format; } catch (err) { /* no marker: format 1 */ }
        const relFormat = pkg.vsaDataFormat;
        report.migration = { dataFormat, releaseFormat: Number.isInteger(relFormat) ? relFormat : null };
        if (!Number.isInteger(relFormat)) add('migration', 'unverified', 'The release does not declare its data format (vsaDataFormat), so a migration cannot be foreseen.');
        else if (relFormat < dataFormat) add('migration', allowDowngrade ? 'unverified' : 'fail', 'Your data is format ' + dataFormat + ' but this release writes format ' + relFormat + ': it would refuse to start on newer data.');
        else if (relFormat === dataFormat) add('migration', 'pass', 'Data format ' + dataFormat + ' is the same: no data migration.');
        else add('migration', 'unverified', 'Your data is format ' + dataFormat + ', the release writes ' + relFormat + ': ' + (relFormat - dataFormat) + ' migration(s) run at the first start (backup first, rollback on failure, see: vsa-idle migrate). They cannot be simulated before the new code is installed (that would mean running it); if one fails, the service does not start, the files are put back and deploy.sh returns to the old version.');
        add('run', 'not-run', 'The new code was not started: running it before you decide would be executing an unapproved release. deploy.sh starts it, watches it, and returns to the old version if it does not stay up.');
        if (report.dependencies.added.length || report.dependencies.changed.length) add('dependencies', 'unverified', 'deploy.sh runs "npm ci" (network) for ' + (report.dependencies.added.length + report.dependencies.changed.length) + ' new or changed dependency(ies). On a machine with no network, bring node_modules along.');
    } catch (err) {
        add('internal', 'fail', 'The check stopped: ' + String(err && err.message).slice(0, 160));
    } finally {
        rmTree(dir);
        if (txn) { if (checks.some((c) => c.id === 'internal')) txn.fail('check stopped'); else txn.commit(); }
    }
    return finish();
}

function format(r) {
    const mark = { pass: '[PASS]', fail: '[FAIL]', unverified: '[UNVERIFIED]', 'not-run': '[NOT RUN]' };
    const out = [];
    out.push('Update file: ' + r.file + (r.size ? ' (' + r.size + ' bytes)' : ''));
    if (r.sha256) out.push('SHA-256: ' + r.sha256);
    if (r.from || r.to) out.push('Version: installed ' + r.from + ', release ' + r.to + (r.relation ? ' (' + r.relation + ')' : ''));
    for (const c of r.checks) out.push('  ' + (mark[c.status] || c.status) + ' ' + c.id + ': ' + c.detail);
    if (r.changes) {
        out.push('Changes: ' + r.changes.added + ' new, ' + r.changes.changed + ' changed, ' + r.changes.removed + ' removed file(s); by part: ' + (Object.entries(r.changes.byComponent).map(([k, n]) => k + ' ' + n).join(', ') || 'none'));
        const m = r.changes.modules;
        if (m.added.length || m.changed.length || m.removed.length) out.push('Modules: new [' + m.added.join(', ') + '], changed [' + m.changed.join(', ') + '], removed [' + m.removed.join(', ') + ']');
        const dep = r.dependencies;
        if (dep && (dep.added.length || dep.removed.length || dep.changed.length)) out.push('Dependencies: new [' + dep.added.join(', ') + '], changed [' + dep.changed.join(', ') + '], removed [' + dep.removed.join(', ') + ']');
    }
    if (r.verdict === 'refused') out.push('RESULT: refused. Do not install this file.');
    else {
        out.push(r.verdict === 'ready' ? 'RESULT: the checks that could run passed. Nothing was installed.' : 'RESULT: the checks that could run passed, but the origin of the file is NOT proven (no reference checksum). Nothing was installed.');
        out.push('To install, run (you decide; it keeps the old version for a rollback and does not touch your data):');
        out.push('  ' + r.command);
    }
    return out.join('\n');
}

module.exports = { inspect, format, stagingHandler, compareVersions, parseVersion, diffManifests, diffDeps, compiles, sha256File, sha256Of };
