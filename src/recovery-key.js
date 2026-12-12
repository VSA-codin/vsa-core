/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Recovery Key: an offline copy of the Vault keys that only YOU can open.
//
// The sealed secrets (login tokens, Guard secrets, cookies) are unreadable without the key files (src/vault.js). If the key folder is lost, so are the secrets.
// This module makes a recovery file that holds both keys, locked with a random recovery key that is shown ONCE and never stored here.
// The file alone opens nothing, the recovery key alone opens nothing; both together restore the key files on a new machine.
//
// There is no hidden master key and no copy anywhere else: nothing is sent, nothing is kept on this machine except a note that a recovery file was made
// (recovery-info.json: the date and the ids of the keys it covers, no secret). Lose BOTH the key folder and (the file or the recovery key) and the secrets are gone for good.
// Rotating a key makes an older recovery file stale for that key (the status says so); make a new one after a rotation.
// A recovery file made before the keys were copied elsewhere is as safe as the place you keep the recovery key and the file apart in.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FORMAT = 'vsa-recovery-1';
const INFO_FILE = 'recovery-info.json';
const DOMAINS = ['sessions', 'guard'];
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

class RecoveryError extends Error {
    constructor(message, code) { super(message); this.name = 'RecoveryError'; this.code = code; }
}

function base32(buf) {
    let bits = 0; let value = 0; let out = '';
    for (const byte of buf) { value = (value << 8) | byte; bits += 8; while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; } }
    if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
    return out;
}
function unbase32(text) {
    let bits = 0; let value = 0; const out = [];
    for (const ch of text) { const i = ALPHABET.indexOf(ch); if (i < 0) return null; value = (value << 5) | i; bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
    return Buffer.from(out);
}
const check = (raw) => base32(crypto.createHash('sha256').update('vsa-recovery-check').update(raw).digest().subarray(0, 3)).slice(0, 4);

// 32 random bytes as 52 letters/digits in groups of four, then a four-letter check group: typing mistakes are caught before anything is tried.
function formatKey(raw) {
    const text = base32(raw).slice(0, 52) + check(raw);
    return text.match(/.{1,4}/g).join('-');
}

// null when it is not a recovery key (wrong length or a typing mistake in the check group)
function parseKey(input) {
    const text = String(input || '').toUpperCase().replace(/[\s-]/g, '').replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B');
    if (!/^[A-Z2-7]{56}$/.test(text)) return null;
    const raw = unbase32(text.slice(0, 52));
    if (!raw || raw.length < 32) return null;
    const key = raw.subarray(0, 32);
    return text.slice(52) === check(key) ? key : null;
}

const derive = (recoveryRaw, salt) => Buffer.from(crypto.hkdfSync('sha256', recoveryRaw, salt, 'vsa-recovery-wrap-v1', 32));
const keyId = (key) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 8);

// keys: { sessions: Buffer(32), guard: Buffer(32) }. Returns { recoveryKey (text, show once), file (object to write as JSON) }.
function create(keys, { now = () => new Date(), core = null } = {}) {
    for (const d of DOMAINS) if (!Buffer.isBuffer(keys[d]) || keys[d].length !== 32) throw new RecoveryError('The ' + d + ' key is missing or not valid.', 'EKEYS');
    const recoveryRaw = crypto.randomBytes(32);
    const salt = crypto.randomBytes(16);
    const wrap = derive(recoveryRaw, salt);
    const file = { format: FORMAT, createdAt: now().toISOString(), core, salt: salt.toString('base64'), keys: {} };
    for (const d of DOMAINS) {
        const kid = keyId(keys[d]);
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', wrap, iv);
        cipher.setAAD(Buffer.from(FORMAT + '|' + d + '|' + kid));
        const ct = Buffer.concat([cipher.update(keys[d]), cipher.final()]);
        file.keys[d] = { kid, data: Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64') };
    }
    return { recoveryKey: formatKey(recoveryRaw), file };
}

// { sessions: Buffer, guard: Buffer, kids: {...} }; throws RecoveryError with code EBADKEY (wrong recovery key or a damaged file) or EFORMAT.
function open(file, recoveryKeyText) {
    if (!file || file.format !== FORMAT || typeof file.salt !== 'string' || !file.keys || typeof file.keys !== 'object') throw new RecoveryError('This is not a VSA recovery file.', 'EFORMAT');
    const raw = parseKey(recoveryKeyText);
    if (!raw) throw new RecoveryError('The recovery key is not valid (check every group).', 'EBADKEY');
    const wrap = derive(raw, Buffer.from(file.salt, 'base64'));
    const out = { kids: {} };
    for (const d of DOMAINS) {
        const entry = file.keys[d];
        if (!entry || typeof entry.data !== 'string' || !/^[0-9a-f]{8}$/.test(String(entry.kid))) throw new RecoveryError('The recovery file is damaged (' + d + ').', 'EFORMAT');
        const buf = Buffer.from(entry.data, 'base64');
        if (buf.length !== 12 + 16 + 32) throw new RecoveryError('The recovery file is damaged (' + d + ').', 'EFORMAT');
        try {
            const decipher = crypto.createDecipheriv('aes-256-gcm', wrap, buf.subarray(0, 12));
            decipher.setAAD(Buffer.from(FORMAT + '|' + d + '|' + entry.kid));
            decipher.setAuthTag(buf.subarray(12, 28));
            const key = Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]);
            if (keyId(key) !== entry.kid) throw new Error('id');
            out[d] = key; out.kids[d] = entry.kid;
        } catch (err) {
            throw new RecoveryError('The recovery key does not open this file (wrong key, or the file was changed).', 'EBADKEY');
        }
    }
    return out;
}

// Writes the key files of a recovery. A key file that already exists and differs is never overwritten unless force is true, and then the old one is kept as <name>.replaced-TIME.
function restore(opened, { keyDir, force = false, now = () => new Date() }) {
    fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
    const result = { written: [], same: [], replaced: [] };
    const plan = DOMAINS.map((d) => {
        const file = path.join(keyDir, d + '.key');
        let existing = null;
        try { existing = fs.readFileSync(file, 'utf8').trim(); } catch (err) { /* none */ }
        const same = existing !== null && existing.toLowerCase() === opened[d].toString('hex');
        if (existing !== null && !same && !force) throw new RecoveryError('A different ' + d + ' key is already in ' + file + '. Nothing was changed. Use --force to replace it (the old one is kept next to it).', 'EEXISTS');
        return { d, file, existing, same };
    });
    for (const p of plan) {
        if (p.same) { result.same.push(p.d); continue; }
        if (p.existing !== null) {
            const kept = p.file + '.replaced-' + now().toISOString().replace(/[:.]/g, '-');
            fs.renameSync(p.file, kept);
            result.replaced.push(kept);
        }
        const tmp = p.file + '.tmp-' + process.pid;
        const fd = fs.openSync(tmp, 'wx', 0o600);
        try { fs.writeFileSync(fd, opened[p.d].toString('hex') + '\n', 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        fs.renameSync(tmp, p.file);
        const marker = path.join(keyDir, '.created-' + p.d);
        if (!fs.existsSync(marker)) fs.writeFileSync(marker, now().toISOString() + '\n', { mode: 0o600 });
        result.written.push(p.d);
    }
    return result;
}

// The note kept on this machine: when a recovery file was made and which keys it covers. No secret.
function writeInfo(dir, kids, now = () => new Date()) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, INFO_FILE), JSON.stringify({ format: FORMAT, createdAt: now().toISOString(), kids }, null, 2) + '\n', { mode: 0o600 });
}
function readInfo(dir) {
    try { const d = JSON.parse(fs.readFileSync(path.join(dir, INFO_FILE), 'utf8')); return d && d.kids && typeof d.kids === 'object' ? d : null; } catch (err) { return null; }
}
// 'none' | 'current' | 'stale' (a key was replaced after the recovery file was made)
function statusOf(info, currentKids) {
    if (!info) return { state: 'none', stale: [] };
    const stale = DOMAINS.filter((d) => currentKids[d] && info.kids[d] !== currentKids[d]);
    return { state: stale.length ? 'stale' : 'current', stale, createdAt: info.createdAt };
}

module.exports = { create, open, restore, parseKey, formatKey, writeInfo, readInfo, statusOf, RecoveryError, FORMAT, INFO_FILE, DOMAINS };
