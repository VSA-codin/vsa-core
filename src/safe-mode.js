/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Safe Mode (spec 12.2): a diagnosis that starts nothing. No account, no module, no integration, no automatic task, no network.
// It answers: is the config readable, are the keys there and intact, are there backups that open, is a module the cause?
// Rules that hold in every branch:
//   - it NEVER creates a key or a Vault. A missing or unreadable key is reported as it is; a new empty Vault next to data that
//     was sealed with the old one would make that data look lost (and could be overwritten later);
//   - it changes a file only when you ask for that exact change (--restore-config, --disable-module) and keeps the replaced file;
//   - the report names files and results, never a secret.

const fs = require('fs');
const path = require('path');

function checkConfig(file, loadConfig) {
    if (!fs.existsSync(file)) return { name: 'config', ok: true, detail: 'no config.json (defaults are used)' };
    try { loadConfig(file); return { name: 'config', ok: true, detail: 'config.json is valid' }; } catch (err) {
        const good = file + '.last-good';
        return { name: 'config', ok: false, detail: String(err.message || err).slice(0, 160), canRestore: fs.existsSync(good) };
    }
}

// Reads the key status WITHOUT creating anything (vault.status uses keyFor without create).
function checkKeys(vault, dataDirs) {
    try {
        const rows = vault.status({ dataDirs });
        return rows.map((r) => ({ name: 'key:' + r.domain, ok: r.ok, detail: r.ok ? 'present (' + r.source + ')' : r.problems.join(' ').slice(0, 160) }));
    } catch (err) { return [{ name: 'keys', ok: false, detail: String(err.message || err).slice(0, 160) }]; }
}

// Lists the backup files in a folder (name, size, age) without opening them: opening needs the backup password, which this mode never asks for.
function checkBackups(dir, now = Date.now()) {
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { return { name: 'backups', ok: false, detail: 'no backup folder at ' + path.basename(dir), files: [] }; }
    const files = [];
    const walk = (base, depth) => {
        for (const e of fs.readdirSync(base, { withFileTypes: true })) {
            const p = path.join(base, e.name);
            if (e.isDirectory() && depth < 2) walk(p, depth + 1);
            else if (e.isFile() && /\.vsabak$/i.test(e.name)) {
                try { const st = fs.statSync(p); files.push({ name: e.name, bytes: st.size, ageDays: Math.floor((now - st.mtimeMs) / 86400000) }); } catch (err) { /* gone */ }
            }
        }
    };
    try { walk(dir, 0); } catch (err) { /* partial listing */ }
    files.sort((a, b) => a.ageDays - b.ageDays);
    return { name: 'backups', ok: files.length > 0, detail: files.length ? files.length + ' file(s), newest ' + files[0].ageDays + ' day(s) old (listed, NOT opened: that needs the backup password)' : 'no backup file found', files: files.slice(0, 20) };
}

// Puts config.json.last-good back, keeping the broken file next to it. Returns the kept name.
function restoreConfig(file, now = Date.now) {
    const good = file + '.last-good';
    if (!fs.existsSync(good)) throw new Error('There is no previous config (config.json.last-good).');
    const kept = file + '.broken-' + now();
    if (fs.existsSync(file)) fs.renameSync(file, kept);
    fs.copyFileSync(good, file);
    fs.chmodSync(file, 0o600);
    return path.basename(kept);
}

// True when a file in the data folder (top level) already holds sealed values. With such data a missing key must stop everything:
// a new key would not open it, and the next write could replace what is still recoverable.
function sealedDataPresent(dir, prefix = 'vsa-enc1.') {
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { return false; }
    for (const e of names) {
        if (!e.isFile() || !/\.(json|jsonl|key)$/i.test(e.name)) continue;
        try {
            const fd = fs.openSync(path.join(dir, e.name), 'r');
            try { const b = Buffer.alloc(8192); const n = fs.readSync(fd, b, 0, b.length, 0); if (b.slice(0, n).toString('utf8').includes(prefix)) return true; } finally { fs.closeSync(fd); }
        } catch (err) { /* unreadable: ignore */ }
    }
    return false;
}

module.exports = { sealedDataPresent, checkConfig, checkKeys, checkBackups, restoreConfig };
