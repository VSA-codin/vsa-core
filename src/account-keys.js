/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Per-account data keys (spec 12.7). A key hierarchy, not a second key store:
//
//   Vault "sessions" key (in the key folder, rotated by vsa-idle vault rotate)
//     -> account-keys.json (sealed as a whole with that key)
//          -> one random 256-bit data key per account (several versions while a rotation is being rolled out)
//               -> the data of that one account (AES-256-GCM, vsa-acct1 envelope)
//
// What this gives: data sealed with an account's key cannot be opened with another account's key (the key id is inside the envelope and the
// authenticated data); one account can be rotated, exported, imported and DESTROYED without touching the others; the file holds only
// opaque account ids (no login, no SteamID).
// What it does NOT give: protection against someone who holds the Vault key AND the data folder (the Vault key opens the key file, so it
// opens every account); protection from a running process that is already inside this one. Destroying a key makes the data sealed with it
// unreadable HERE; copies of that data AND of the key file in older backups (made while the key still existed) stay readable with those backups.
//
// Nothing existing is moved to these keys yet: tokens, Guard secrets and sessions are still sealed with the domain keys. Moving them is a
// data-format migration (src/migration-engine.js) and needs a test on real data first.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { accountIdFactory } = require('./capabilities');
const { getVault } = require('./vault');

const FILE = 'account-keys.json';
const FILE_AAD = 'sessions|vsa/account-keys.json';
const PREFIX = 'vsa-acct1.';
const ID_HEX = /^[0-9a-f]{16}$/;
const MAX_VERSIONS = 8;
const MAX_ACCOUNTS = 500;
const EXPORT_MAGIC = 'vsa-acctkey-export1';
const MIN_PASSPHRASE = 16;

class AccountKeyError extends Error { constructor(message, code) { super(message); this.name = 'AccountKeyError'; this.code = code; } }
const bad = (m, c) => { throw new AccountKeyError(m, c); };

function createAccountKeys({ dir, vault = null, salt = null, now = () => new Date() } = {}) {
    if (!dir) throw new Error('dir is required');
    const v = () => vault || getVault();
    const idOf = accountIdFactory(dir, salt);
    const file = path.join(dir, FILE);
    const idFor = (login) => idOf(login, 'account-keys');

    function load() {
        const data = v().readJsonFile(file, 'sessions', FILE_AAD, { v: 1, accounts: {} }, { strict: true });
        if (!data.accounts || typeof data.accounts !== 'object') bad('account-keys.json is not in the expected form.', 'EFORMAT');
        return data;
    }
    const save = (data) => v().writeJsonFile(file, 'sessions', FILE_AAD, data);
    const current = (entry) => entry.versions.filter((x) => !x.retiredAt).sort((a, b) => b.v - a.v)[0] || null;
    const newKey = () => crypto.randomBytes(32).toString('base64');

    function ensure(login) {
        const id = idFor(login);
        const data = load();
        let e = data.accounts[id];
        if (e && e.destroyedAt) bad('The key of this account was destroyed; data sealed with it cannot be read. A new key is made only by an explicit import or "account-keys create".', 'EKEYDESTROYED');
        if (!e) {
            if (Object.keys(data.accounts).length >= MAX_ACCOUNTS) bad('Too many account keys.', 'ELIMIT');
            e = data.accounts[id] = { versions: [{ v: 1, key: newKey(), createdAt: now().toISOString() }] };
            save(data);
        }
        return { id, version: current(e).v, data, entry: e };
    }

    function seal(login, aad, text) {
        const { id, version, entry } = ensure(login);
        const k = Buffer.from(current(entry).key, 'base64');
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', k, iv);
        cipher.setAAD(Buffer.from('acct|' + id + '|' + version + '|' + String(aad), 'utf8'));
        const ct = Buffer.concat([cipher.update(Buffer.from(String(text), 'utf8')), cipher.final()]);
        return PREFIX + id + '.' + version + '.' + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64url');
    }

    // The envelope names its account id: opening it with the key of ANY other account fails because the key is looked up by that id and the
    // id is part of the authenticated data. To check that data belongs to a given login, pass it: expectLogin.
    function open(sealed, aad, { expectLogin = null } = {}) {
        if (typeof sealed !== 'string' || !sealed.startsWith(PREFIX)) bad('Not an account-sealed value.', 'ENOTSEALED');
        const m = /^([0-9a-f]{16})\.(\d{1,3})\.(.+)$/.exec(sealed.slice(PREFIX.length));
        if (!m) bad('An account-sealed value is damaged.', 'ESEALFORMAT');
        const [, id, ver, body] = m;
        if (expectLogin !== null && idFor(expectLogin) !== id) bad('This data belongs to another account.', 'EWRONGACCOUNT');
        const e = load().accounts[id];
        if (!e) bad('There is no key for this account on this machine.', 'ENOKEY');
        if (e.destroyedAt) bad('The key of this account was destroyed; this data cannot be read.', 'EKEYDESTROYED');
        const ent = e.versions.find((x) => x.v === Number(ver));
        if (!ent) bad('The key version ' + ver + ' of this account is gone (dropped after a rotation).', 'ENOVERSION');
        const raw = Buffer.from(body, 'base64url');
        if (raw.length < 29) bad('An account-sealed value is damaged.', 'ESEALFORMAT');
        try {
            const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(ent.key, 'base64'), raw.subarray(0, 12));
            d.setAAD(Buffer.from('acct|' + id + '|' + ver + '|' + String(aad), 'utf8'));
            d.setAuthTag(raw.subarray(12, 28));
            return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
        } catch (err) { bad('This value failed its check: it was changed, or it belongs to another place.', 'ESEALTAMPER'); }
    }

    // New writes use a new key; old data still opens until you re-seal it (reseal) and drop the old version (dropRetired).
    function rotate(login) {
        const { id, data, entry } = ensure(login);
        if (entry.versions.length >= MAX_VERSIONS) bad('This account already has ' + MAX_VERSIONS + ' key versions; re-seal its data and drop the retired ones first.', 'ELIMIT');
        const cur = current(entry);
        cur.retiredAt = now().toISOString();
        entry.versions.push({ v: Math.max(...entry.versions.map((x) => x.v)) + 1, key: newKey(), createdAt: now().toISOString() });
        save(data);
        return { id, version: current(entry).v };
    }
    const reseal = (login, sealed, aad) => seal(login, aad, open(sealed, aad, { expectLogin: login }));
    // After every value of this account was re-sealed (the caller's job: only it knows where the values are).
    function dropRetired(login) {
        const id = idFor(login); const data = load(); const e = data.accounts[id];
        if (!e || e.destroyedAt) return { dropped: 0 };
        const before = e.versions.length;
        e.versions = e.versions.filter((x) => !x.retiredAt);
        save(data);
        return { dropped: before - e.versions.length };
    }
    // Crypto-shredding: the key is removed from the key file; what was sealed with it is unreadable from now on.
    function destroy(login) {
        const id = idFor(login); const data = load(); const e = data.accounts[id];
        if (!e) return { destroyed: false, reason: 'no key for this account' };
        if (e.destroyedAt) return { destroyed: false, reason: 'already destroyed' };
        data.accounts[id] = { versions: [], destroyedAt: now().toISOString() };
        save(data);
        return { destroyed: true, id };
    }

    // Export / import ONE account's keys, sealed with a passphrase (scrypt + AES-256-GCM), for moving or recovering one account.
    function exportAccount(login, passphrase) {
        if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE) bad('The passphrase must be at least ' + MIN_PASSPHRASE + ' characters.', 'EPASSPHRASE');
        const id = idFor(login); const e = load().accounts[id];
        if (!e || e.destroyedAt || !e.versions.length) bad('There is no usable key for this account.', 'ENOKEY');
        const salt = crypto.randomBytes(16); const iv = crypto.randomBytes(12);
        const k = crypto.scryptSync(passphrase, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
        const cipher = crypto.createCipheriv('aes-256-gcm', k, iv); cipher.setAAD(Buffer.from(EXPORT_MAGIC + id));
        const ct = Buffer.concat([cipher.update(JSON.stringify({ id, versions: e.versions })), cipher.final()]);
        return Buffer.from(JSON.stringify({ magic: EXPORT_MAGIC, id, salt: salt.toString('base64'), data: Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64') }));
    }
    function importAccount(buffer, passphrase, { replace = false } = {}) {
        let env; try { env = JSON.parse(Buffer.from(buffer).toString('utf8')); } catch (err) { bad('This is not an account key export.', 'EFORMAT'); }
        if (!env || env.magic !== EXPORT_MAGIC || !ID_HEX.test(String(env.id))) bad('This is not an account key export.', 'EFORMAT');
        let body;
        try {
            const raw = Buffer.from(env.data, 'base64');
            const k = crypto.scryptSync(String(passphrase || ''), Buffer.from(env.salt, 'base64'), 32, { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
            const d = crypto.createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12)); d.setAAD(Buffer.from(EXPORT_MAGIC + env.id)); d.setAuthTag(raw.subarray(12, 28));
            body = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
        } catch (err) { bad('Wrong passphrase, or the export was changed.', 'EPASSPHRASE'); }
        if (body.id !== env.id || !Array.isArray(body.versions) || !body.versions.length || body.versions.length > MAX_VERSIONS || body.versions.some((x) => !Number.isInteger(x.v) || Buffer.from(String(x.key), 'base64').length !== 32)) bad('The export content is not valid.', 'EFORMAT');
        const data = load();
        const old = data.accounts[env.id];
        if (old && !old.destroyedAt && !replace) bad('This machine already has a key for that account; import with --replace only if you mean to.', 'EEXISTS');
        data.accounts[env.id] = { versions: body.versions.map((x) => ({ v: x.v, key: x.key, createdAt: x.createdAt, retiredAt: x.retiredAt })) };
        save(data);
        return { id: env.id, versions: body.versions.length };
    }

    function status() {
        const data = load();
        return Object.entries(data.accounts).map(([id, e]) => ({ id, destroyedAt: e.destroyedAt || null, versions: e.versions.map((x) => ({ v: x.v, createdAt: x.createdAt, retired: Boolean(x.retiredAt) })) })).sort((a, b) => a.id.localeCompare(b.id));
    }
    return { ensure: (login) => { const r = ensure(login); return { id: r.id, version: r.version }; }, seal, open, rotate, reseal, dropRetired, destroy, exportAccount, importAccount, status, idFor, FILE };
}

module.exports = { createAccountKeys, AccountKeyError, FILE, PREFIX, MIN_PASSPHRASE };
