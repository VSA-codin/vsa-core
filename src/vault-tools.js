/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// "vsa-idle vault ...": seal the secret files that are still plain text, unseal one for a hand edit, show the key setup.
// The file list and the key domain of each file come from src/backup.js (secretKind), so backup, restore and these tools
// always agree on what is secret.

const fs = require('fs');
const path = require('path');
const backup = require('./backup');
const { getVault } = require('./vault');

// config.json is sealed by its own command (sealConfig below, which keeps a copy first), not silently by "vault seal"
const isSecret = (entry) => { const k = backup.secretKind(entry.path); return k !== null && k.type !== 'config'; };

function atomicWrite(file, data) {
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, data, { mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch (err) { /* best effort */ }
    fs.renameSync(tmp, file);
}

// Seals every secret file that is still plain. Returns { sealed: [path], already: [path], leftovers: [abs] }.
// removeLeftovers: also delete old copies (.prev, .damaged-*, .before-restore, .bak ...) of the secret files, which may hold the plain text.
function sealAll(dirs, { removeLeftovers = false, vault = getVault() } = {}) {
    const result = { sealed: [], already: [], leftovers: [] };
    const entries = backup.collect(dirs).filter(isSecret);
    for (const entry of entries) {
        const raw = fs.readFileSync(entry.abs);
        const now = backup.restoreBytes(entry.path, raw);
        if (now === raw || now.equals(raw)) { result.already.push(entry.path); continue; }
        atomicWrite(entry.abs, now);
        result.sealed.push(entry.path);
    }
    const names = new Set(entries.map((e) => path.basename(e.abs)).concat(['web-token', 'tokens.json', 'steam-2fa.json', 'steam-passwords.json', 'qr-sessions.json']));
    for (const dir of [dirs.vsa, dirs.r4rConfig, dirs.r4rControl || (dirs.r4rConfig && path.join(dirs.r4rConfig, 'panel'))].filter(Boolean)) {
        let listed = [];
        try { listed = fs.readdirSync(dir); } catch (err) { continue; }
        for (const file of listed) {
            const base = [...names].find((n) => file.startsWith(n + '.') || file.startsWith(n + '-'));
            const pending = /\.2fa-pending\.json\./.test(file);
            if (!(base || pending) || !(backup.isLeftover(file) || /\.before-/.test(file))) continue;
            const abs = path.join(dir, file);
            let plain = true;
            try { plain = !vault.isSealed(fs.readFileSync(abs, 'utf8').trim()); } catch (err) { continue; }
            if (!plain) continue; // a sealed copy is harmless
            if (removeLeftovers) { try { fs.unlinkSync(abs); } catch (err) { continue; } }
            result.leftovers.push(abs);
        }
    }
    return result;
}

// Writes one secret file back as plain text so it can be edited by hand. Returns the file path.
function unseal(dirs, name) {
    const entry = backup.collect(dirs).filter(isSecret).find((e) => e.path === name || path.basename(e.path) === name);
    if (!entry) throw new Error('Unknown secret file "' + name + '". Known: ' + backup.collect(dirs).filter(isSecret).map((e) => e.path).join(', '));
    atomicWrite(entry.abs, backup.readEntry(entry));
    return entry.abs;
}

module.exports = { sealAll, unseal };

// ---- the secrets inside config.json (the bot token of the message service, the backup password) ----

// Seals them. dryRun: only says which ones would be sealed (names, never values). Otherwise, in this order, and stopping at the first problem:
//  1. a copy of config.json is made (config.json.before-seal-TIME, mode 600) and read back to prove it is identical;
//  2. each secret is sealed and the result is opened again in memory and compared with the original value;
//  3. the new file is validated as a whole, written to a temporary file and renamed over config.json.
// If anything fails, config.json is left exactly as it was. The copy holds the secrets in plain text: delete it once you have checked
// that the program starts ("vsa-idle doctor"); backups never include it.
function sealConfig(configFile, { dryRun = false, vault = getVault(), now = () => new Date() } = {}) {
    const cs = require('./config-secrets');
    const { validate } = require('./config');
    const text = fs.readFileSync(configFile, 'utf8');
    let raw;
    try { raw = JSON.parse(text); } catch (err) { throw new Error('config.json is not valid JSON; nothing was changed.'); }
    const found = cs.inspect(raw);
    const result = { toSeal: found.plain, alreadySealed: found.sealed, sealed: [], copy: null };
    if (dryRun || found.plain.length === 0) return result;

    const stamp = now().toISOString().replace(/[:.]/g, '-');
    const copy = configFile + '.before-seal-' + stamp;
    fs.writeFileSync(copy, text, { mode: 0o600, flag: 'wx' });
    try { fs.chmodSync(copy, 0o600); } catch (err) { /* best effort */ }
    if (fs.readFileSync(copy, 'utf8') !== text) { fs.unlinkSync(copy); throw new Error('The safety copy did not read back identical; nothing was changed.'); }

    const sealed = cs.sealSecrets(raw, vault);
    const back = cs.openSecrets(sealed.raw, vault);
    for (const s of cs.SECRETS) {
        const get = (o) => s.path.reduce((cur, k) => (cur && typeof cur === 'object' ? cur[k] : undefined), o);
        if (get(back) !== get(raw)) throw new Error('A sealed secret did not open back to its original value; nothing was changed (the copy ' + path.basename(copy) + ' was kept).');
    }
    validate(sealed.raw);
    atomicWrite(configFile, JSON.stringify(sealed.raw, null, 2) + '\n');
    result.sealed = sealed.changed;
    result.copy = copy;
    return result;
}

module.exports.sealConfig = sealConfig;
