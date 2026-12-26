/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Secure Uninstaller and Data Portability (spec 12.27).
//  plan    looks for everything this program leaves on the machine (data folder, key folder, program folders, service files, running processes,
//          temporary folders, module data, backups) and shows the exact scope with sizes. It reads only.
//  export  writes the data that belongs to YOU in readable form to a folder (settings, statistics, goals, state) with a MANIFEST that lists
//          what was left out on purpose (every secret: use `vsa-idle backup` for an encrypted full copy).
//  remove  deletes chosen items INSIDE the data folder, only names the inventory knows, after the plan was shown and a typed confirmation. It never
//          removes the program folder, a service file or the key folder unless --include-keys is given; it prints the commands for the rest.
// Not promised: deleting a file does not remove it from an SSD's spare cells, from snapshots, from backups you already made, from other machines
// you restored to, or from the memory of a running process. Stop the service first.

const fs = require('fs');
const os = require('os');
const path = require('path');

function sizeOf(p, limit = 20000) {
    let bytes = 0; let files = 0; let n = 0;
    const walk = (q) => {
        if (n++ > limit) return;
        let st; try { st = fs.lstatSync(q); } catch (err) { return; }
        if (st.isSymbolicLink()) return;
        if (st.isDirectory()) { let list = []; try { list = fs.readdirSync(q); } catch (err) { return; } for (const x of list) walk(path.join(q, x)); } else { bytes += st.size; files += 1; }
    };
    walk(p); return { bytes, files };
}

// facts: { dataDir, keyDir, appRoot, home, tmp, procRoot ('/proc' or null), systemdDirs: [...], inventory: [...] }
function plan(facts) {
    const items = [];
    const exists = (p) => { try { fs.lstatSync(p); return true; } catch (err) { return false; } };
    if (exists(facts.dataDir)) {
        const known = new Map((facts.inventory || []).map((f) => [f.name, f]));
        let names = []; try { names = fs.readdirSync(facts.dataDir, { withFileTypes: true }); } catch (err) { /* below */ }
        for (const e of names) {
            const key = e.isDirectory() ? e.name + '/' : e.name;
            const inv = known.get(key) || (/^avatar-/.test(e.name) ? known.get('artwork/') : null);
            const s = sizeOf(path.join(facts.dataDir, e.name));
            items.push({ id: 'data:' + key, group: 'data folder', path: path.join(facts.dataDir, e.name), class: inv ? inv.class : 'unclassified', bytes: s.bytes, files: s.files, note: inv ? inv.contents : 'not in the inventory (leftover or your own file)', removable: true });
        }
    }
    if (facts.keyDir && exists(facts.keyDir)) { const s = sizeOf(facts.keyDir); items.push({ id: 'keys', group: 'key folder', path: facts.keyDir, class: 'Secret', bytes: s.bytes, files: s.files, note: 'the Vault keys: without them sealed files and sealed backups can never be opened again', removable: true, needsFlag: '--include-keys' }); }
    for (const p of [facts.appRoot, facts.appRoot && facts.appRoot + '.old'].filter(Boolean)) if (exists(p)) { const s = sizeOf(p); items.push({ id: 'program:' + path.basename(p), group: 'program folder', path: p, class: 'Public', bytes: s.bytes, files: s.files, note: 'the program itself; remove it by hand after the service is stopped', removable: false }); }
    for (const d of facts.systemdDirs || []) { let list = []; try { list = fs.readdirSync(d); } catch (err) { continue; } for (const n of list) if (/^(vsa-idle|vsa-core|r4r-bot)/.test(n)) items.push({ id: 'service:' + path.join(d, n), group: 'service', path: path.join(d, n), class: 'Internal', bytes: 0, files: 1, note: 'a service or timer file; stop and disable it, then remove it by hand', removable: false }); }
    try { for (const n of fs.readdirSync(facts.tmp || os.tmpdir())) if (/^vsa-/.test(n)) { const p = path.join(facts.tmp || os.tmpdir(), n); const s = sizeOf(p); items.push({ id: 'tmp:' + n, group: 'temporary', path: p, class: 'Internal', bytes: s.bytes, files: s.files, note: 'a temporary folder (tests, a verify run, a support bundle)', removable: false }); } } catch (err) { /* none */ }
    const running = [];
    // our own parents are not "the service" (for example `doctor --deep` or `conformance run` start this very check from inside a vsa-idle command)
    const ancestors = new Set();
    if (facts.procRoot) { try { let cur = process.pid; for (let i = 0; i < 16 && cur > 1; i++) { const stat = fs.readFileSync(path.join(facts.procRoot, String(cur), 'stat'), 'utf8'); const m = /\)\s+\S+\s+(\d+)/.exec(stat); if (!m) break; cur = Number(m[1]); ancestors.add(cur); } } catch (err) { /* no ancestry info: nothing is excluded */ } }
    if (facts.procRoot) { try { for (const pid of fs.readdirSync(facts.procRoot).filter((x) => /^\d+$/.test(x) && Number(x) !== process.pid && !ancestors.has(Number(x)))) { try { const line = fs.readFileSync(path.join(facts.procRoot, pid, 'cmdline'), 'utf8').split('\0').join(' '); if (/vsa-idle\.js|vsa-core/.test(line) && !/uninstall/.test(line)) running.push({ pid: Number(pid), command: line.slice(0, 80) }); } catch (err) { /* gone or not ours */ } } } catch (err) { /* no /proc */ } }
    return { items, running, notChecked: ['scheduled jobs of your user (crontab) and other users\' files are not read', 'Docker containers and volumes are not read from here'] };
}

const MANIFEST_FIRST = 'This folder was written by `vsa-idle uninstall export`. It holds the data that is yours, in the formats the program uses (JSON).';
const EXPORT_FILES = ['state.json', 'stats.json', 'goals.json', 'notify-state.json', 'account-scope.json', 'project-group.json'];

function redactConfigSecrets(raw) {
    const copy = JSON.parse(JSON.stringify(raw));
    for (const p of require('./config-secrets').SECRETS.map((x) => x.path)) { let c = copy; for (const k of p.slice(0, -1)) { c = c && c[k]; } if (c && typeof c === 'object' && p[p.length - 1] in c) c[p[p.length - 1]] = '[not exported: use vsa-idle backup for an encrypted copy]'; }
    return copy;
}

function exportData(dataDir, outDir) {
    if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) throw new Error('The folder ' + outDir + ' is not empty; choose a new folder.');
    if (path.resolve(outDir).startsWith(path.resolve(dataDir) + path.sep)) throw new Error('The export folder must be outside the data folder.');
    fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
    const done = []; const left = [];
    try { const cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')); fs.writeFileSync(path.join(outDir, 'config.json'), JSON.stringify(redactConfigSecrets(cfg), null, 2) + '\n', { mode: 0o600 }); done.push('config.json (secret values replaced)'); } catch (err) { left.push('config.json (missing or not readable)'); }
    for (const n of EXPORT_FILES) { try { fs.copyFileSync(path.join(dataDir, n), path.join(outDir, n)); fs.chmodSync(path.join(outDir, n), 0o600); done.push(n); } catch (err) { /* not there */ } }
    left.push('tokens.json, account-keys.json, rep4rep.json and every other secret file (they only open with your Vault keys; take an encrypted copy with: vsa-idle backup)', 'the audit log, journal and other evidence files (they describe this installation, not your data)');
    fs.writeFileSync(path.join(outDir, 'MANIFEST.txt'), [MANIFEST_FIRST, '', 'Exported:', ...done.map((x) => '  ' + x), '', 'NOT exported, on purpose:', ...left.map((x) => '  ' + x), '', 'The exported files contain your account logins as names in settings and counters. Treat the folder as private.'].join('\n') + '\n', { mode: 0o600 });
    return { done, left };
}

// ids: plan item ids to delete (data:NAME or keys). Returns { removed: [...], refused: [...] }.
function remove(facts, p, ids, { includeKeys = false } = {}) {
    const removed = []; const refused = [];
    for (const id of ids) {
        const it = p.items.find((x) => x.id === id);
        if (!it) { refused.push(id + ' (not in the plan)'); continue; }
        if (!it.removable) { refused.push(id + ' (remove by hand: ' + it.note + ')'); continue; }
        if (it.needsFlag === '--include-keys' && !includeKeys) { refused.push(id + ' (needs --include-keys)'); continue; }
        const abs = path.resolve(it.path); const root = path.resolve(it.id === 'keys' ? facts.keyDir : facts.dataDir);
        if (it.id !== 'keys' && !abs.startsWith(root + path.sep)) { refused.push(id + ' (outside the data folder)'); continue; }
        try { fs.rmSync(abs, { recursive: true, force: true }); removed.push(id); } catch (err) { refused.push(id + ' (' + (err.code || 'failed') + ')'); }
    }
    return { removed, refused };
}

module.exports = { plan, exportData, remove, sizeOf, EXPORT_FILES };
