/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Key rotation for the Vault: "vsa-idle vault rotate sessions|guard".
//
// Every sealed secret of one domain is opened with the old key and sealed again with a new one. Safe in the sense that:
//  - nothing on disk changes until every file has been re-sealed in memory AND opened again with the new key and compared;
//  - the new key is written first (<domain>.key.next, mode 600) together with a journal (rotate-<domain>.json), so an interrupted
//    rotation can be finished with --resume (files that already carry the new key id are skipped) or dropped with --abandon;
//  - the old key is kept next to the new one as <domain>.key.before-rotate-TIME in the key folder (which a backup never contains), so
//    the data can still be opened by it if something turns out wrong. Delete that file when you are sure.
// The program must be stopped while it runs (it keeps a key in memory and would write with the old one).
// NOT covered: the session columns inside the Rep4Rep database (steamprofiles.db), which the bot seals itself; after a "sessions"
// rotation the bot cannot open them and signs those accounts in again.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const backup = require('./backup');
const cs = require('./config-secrets');
const { createVault, getVault, DOMAINS, keyId, PREFIX } = require('./vault');

const API_TOKEN_AAD = 'sessions|r4r/config.json#apiToken';
const journalName = (domain) => 'rotate-' + domain + '.json';

function targets(dirs, domain) {
    const list = backup.collect(dirs).map((e) => ({ path: e.path, abs: e.abs, kind: backup.secretKind(e.path) })).filter((t) => t.kind);
    const web = dirs.vsa && path.join(dirs.vsa, 'web-token');
    if (web && fs.existsSync(web)) list.push({ path: 'vsa/web-token', abs: web, kind: { type: 'file', domain: 'sessions', aad: 'sessions|vsa/web-token' } });
    // "api-token" and "config" values are always in the sessions domain
    return list.filter((t) => (t.kind.type === 'file' ? t.kind.domain : 'sessions') === domain);
}

const kidOf = (sealed) => (typeof sealed === 'string' && sealed.startsWith(PREFIX) ? sealed.slice(PREFIX.length, PREFIX.length + 8) : null);

// -> { bytes, count } with the re-sealed content, or null when this file holds nothing sealed with the old key.
function reseal(target, oldVault, newVault, domain, newKid) {
    const raw = fs.readFileSync(target.abs);
    const text = raw.toString('utf8');
    const swap = (sealed, aad) => {
        if (kidOf(sealed) === newKid) return { value: sealed, done: false }; // already rotated (a resumed run)
        const plain = oldVault.open(domain, aad, sealed);
        const next = newVault.seal(domain, aad, plain);
        if (newVault.open(domain, aad, next) !== plain) throw new Error('A re-sealed value did not open back to the original in ' + target.path + '.');
        return { value: next, done: true };
    };
    if (target.kind.type === 'file') {
        const t = text.trim();
        if (!oldVault.isSealed(t)) return null;
        const r = swap(t, target.kind.aad);
        return r.done ? { bytes: Buffer.from(r.value + '\n', 'utf8'), count: 1 } : null;
    }
    let json;
    try { json = JSON.parse(text); } catch (err) { return null; }
    if (target.kind.type === 'api-token') {
        if (!oldVault.isSealed(json.apiToken)) return null;
        const r = swap(json.apiToken, API_TOKEN_AAD);
        if (!r.done) return null;
        json.apiToken = r.value;
        return { bytes: Buffer.from(JSON.stringify(json, null, 2) + '\n', 'utf8'), count: 1 };
    }
    if (target.kind.type === 'config') {
        let count = 0;
        for (const s of cs.SECRETS) {
            let parent = json;
            for (const k of s.path.slice(0, -1)) parent = parent && typeof parent === 'object' ? parent[k] : undefined;
            const last = s.path[s.path.length - 1];
            if (parent && oldVault.isSealed(parent[last])) { const r = swap(parent[last], s.aad); if (r.done) { parent[last] = r.value; count++; } }
        }
        return count ? { bytes: Buffer.from(JSON.stringify(json, null, 2) + '\n', 'utf8'), count } : null;
    }
    return null;
}

function writeAtomic(file, data) {
    const tmp = file + '.tmp-' + process.pid;
    const fd = fs.openSync(tmp, 'w', 0o600);
    try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { fs.chmodSync(tmp, 0o600); } catch (err) { /* best effort */ }
    fs.renameSync(tmp, file);
}

function readKeyText(file) { return fs.readFileSync(file, 'utf8').trim(); }

// options: { dryRun, resume, abandon, vault, now }. Returns a report; throws on any problem (and then nothing was changed, or the journal says how to go on).
function rotate(dirs, domain, { dryRun = false, resume = false, abandon = false, vault = getVault(), now = () => new Date() } = {}) {
    if (!DOMAINS.includes(domain)) throw new Error('The key domain must be one of: ' + DOMAINS.join(', ') + '.');
    const keyDir = vault.keyDir();
    const info = vault.status({ dataDirs: [] }).find((s) => s.domain === domain);
    if (!info || info.source !== 'file') throw new Error('The ' + domain + ' key does not come from a key file in ' + keyDir + ' (source: ' + (info ? info.source : '?') + '); rotate it where it is managed.');
    const keyFile = info.file;
    const nextFile = keyFile + '.next';
    const journal = path.join(keyDir, journalName(domain));
    const pending = fs.existsSync(journal);

    if (abandon) {
        if (!pending) throw new Error('There is no unfinished rotation of ' + domain + '.');
        try { fs.unlinkSync(nextFile); } catch (err) { /* none */ }
        fs.unlinkSync(journal);
        return { abandoned: true };
    }
    if (pending && !resume) throw new Error('A rotation of ' + domain + ' was started and not finished. Finish it with --resume (files already done are skipped), or drop it with --abandon (only if no file was re-sealed yet).');
    if (!pending && resume) throw new Error('There is no unfinished rotation of ' + domain + ' to resume.');

    const list = targets(dirs, domain);
    const report = { domain, files: [], values: 0, dryRun, oldKeyKept: null };

    let oldKid; let newKey; let newKid;
    if (pending) {
        const j = JSON.parse(fs.readFileSync(journal, 'utf8'));
        oldKid = j.oldKid; newKid = j.newKid;
        if (!fs.existsSync(nextFile)) {
            // the new key was already promoted: only the journal is left
            if (vault.keyFor(domain).kid === newKid) { fs.unlinkSync(journal); report.resumed = 'already complete'; return report; }
            throw new Error('The journal names a new key but ' + path.basename(nextFile) + ' is gone and the key in use is not the new one. Restore the key files from your copy.');
        }
        newKey = Buffer.from(readKeyText(nextFile), 'hex');
        if (newKey.length !== 32 || keyId(newKey) !== newKid) throw new Error('The new key file does not match the journal; nothing was changed.');
    } else {
        oldKid = vault.keyFor(domain).kid;
        newKey = crypto.randomBytes(32);
        newKid = keyId(newKey);
    }

    // the old vault reads with the key in use; the new one seals with the new key (and, for the other domain, the same key as the old one)
    const oldVault = vault;
    const newVault = createVault({ env: {}, homedir: '/nonexistent' });
    newVault.setKeyProvider((d) => (d === domain ? newKey : oldVault.keyFor(d).key));

    // phase A: everything in memory, nothing written
    const staged = [];
    for (const t of list) {
        const r = reseal(t, oldVault, newVault, domain, newKid);
        if (r) { staged.push({ t, r }); report.files.push(t.path); report.values += r.count; }
    }
    if (dryRun) return report;
    if (staged.length === 0 && !pending) { report.note = 'Nothing is sealed with the ' + domain + ' key in the files this tool knows; no key was changed.'; return report; }

    // phase B: the new key and the journal first, then the files one by one
    if (!pending) {
        vault.writeNewPrivateFile(nextFile, newKey.toString('hex') + '\n');
        vault.writeNewPrivateFile(journal, JSON.stringify({ domain, oldKid, newKid, startedAt: now().toISOString() }) + '\n');
    }
    for (const { t, r } of staged) {
        writeAtomic(t.abs, r.bytes);
        try { fs.unlinkSync(t.abs + '.prev'); } catch (err) { /* none: a .prev copy would still be sealed with the old key */ }
    }
    vault.syncDir(path.dirname(list[0] ? list[0].abs : keyDir));

    // phase C: promote the new key; the old one stays as <domain>.key.before-rotate-TIME
    const keep = keyFile + '.before-rotate-' + now().toISOString().replace(/[:.]/g, '-');
    if (fs.existsSync(keyFile)) fs.renameSync(keyFile, keep);
    fs.renameSync(nextFile, keyFile);
    try { fs.chmodSync(keyFile, 0o600); } catch (err) { /* best effort */ }
    vault.syncDir(keyDir);
    fs.unlinkSync(journal);
    vault.clearCache();
    report.oldKeyKept = fs.existsSync(keep) ? keep : null;
    report.newKid = newKid;
    return report;
}

module.exports = { rotate, targets };
