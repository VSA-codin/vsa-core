/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { getVault } = require('../../lib/vault');

// The secrets file is sealed with the "guard" key, a different key from the one for login sessions (lib/vault.js).
const STORE_AAD = 'guard|r4r/steam-2fa.json';
const pendingAad = (account) => 'guard|r4r/pending/' + account;

const CONFIG_DIR = process.env.R4R_2FA_DIR
    ? path.resolve(process.env.R4R_2FA_DIR)
    : path.join(os.homedir(), '.config', 'r4r');

const CONFIG_FILE = process.env.R4R_2FA_FILE
    ? path.resolve(process.env.R4R_2FA_FILE)
    : path.join(CONFIG_DIR, 'steam-2fa.json');

function ensureConfigDir() {
    fs.mkdirSync(CONFIG_DIR, {
        recursive: true,
        mode: 0o700
    });

    try {
        fs.chmodSync(CONFIG_DIR, 0o700);
    } catch {
        // Best effort. A permission error will surface on file access.
    }
}

function readStore() {
    ensureConfigDir();

    // strict: a damaged secrets file is an error, never an empty start that would let a new set-up overwrite it
    const store = getVault().readJsonFile(CONFIG_FILE, 'guard', STORE_AAD, {}, { strict: true });

    if (fs.existsSync(CONFIG_FILE)) {
        fs.chmodSync(CONFIG_FILE, 0o600);
    }

    return store;
}

function writeStore(store) {
    ensureConfigDir();
    getVault().writeJsonFile(CONFIG_FILE, 'guard', STORE_AAD, store);
}

function validateAccountName(accountName) {
    if (
        typeof accountName !== 'string' ||
        !accountName.trim()
    ) {
        throw new Error('Steam account name is required.');
    }

    const trimmed = accountName.trim();

    // "__proto__" would silently change the store object's prototype instead of
    // adding an entry; control characters have no place in a login name.
    if (trimmed === '__proto__' || /[\u0000-\u001f]/.test(trimmed)) {
        throw new Error('Invalid Steam account name.');
    }

    return trimmed;
}

function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
}

function getAccountSecrets(accountName) {
    const account = validateAccountName(accountName);
    const store = readStore();

    return hasOwn(store, account) ? store[account] : null;
}

// Names of accounts that have an authenticator stored. Never returns secrets.
function listAccounts() {
    const store = readStore();

    return Object.keys(store).filter((name) => {
        const entry = store[name];
        return Boolean(
            entry &&
            typeof entry === 'object' &&
            typeof entry.shared_secret === 'string' &&
            entry.shared_secret.length > 0
        );
    });
}

function hasAccountSecrets(accountName) {
    const data = getAccountSecrets(accountName);

    return Boolean(
        data &&
        typeof data.shared_secret === 'string' &&
        data.shared_secret.length > 0
    );
}

function saveAccountSecrets(accountName, secrets) {
    const account = validateAccountName(accountName);

    if (
        !secrets ||
        typeof secrets.shared_secret !== 'string' ||
        !secrets.shared_secret
    ) {
        throw new Error('shared_secret is required.');
    }

    const store = readStore();

    store[account] = {
        shared_secret: secrets.shared_secret,
        identity_secret: secrets.identity_secret || null,
        revocation_code: secrets.revocation_code || null
    };

    writeStore(store);

    return store[account];
}

// "Forget account": removes the account's entry and every older copy of the file that could still hold it (NAME.prev).
// Returns true when there was an entry.
function deleteAccountSecrets(accountName) {
    const account = validateAccountName(accountName);
    const store = readStore();
    const had = hasOwn(store, account);
    if (had) {
        delete store[account];
        getVault().writeJsonFile(CONFIG_FILE, 'guard', STORE_AAD, store, { keepPrevious: false });
    }
    for (const suffix of ['.prev']) { try { fs.unlinkSync(CONFIG_FILE + suffix); } catch { /* none */ } }
    return had;
}

function getPendingPath(accountName) {
    const account = validateAccountName(accountName);

    if (
        account.includes('/') ||
        account.includes('\\') ||
        account.includes('..')
    ) {
        throw new Error('Invalid Steam account name.');
    }

    ensureConfigDir();

    return path.join(
        CONFIG_DIR,
        account + '.2fa-pending.json'
    );
}

function readPending(accountName) {
    const file = getPendingPath(accountName);
    const data = getVault().readJsonFile(file, 'guard', pendingAad(accountName.trim()), null, { strict: true });

    if (!data) {
        return null;
    }

    fs.chmodSync(file, 0o600);

    return data;
}

function writePending(accountName, data) {
    const file = getPendingPath(accountName);
    ensureConfigDir();
    getVault().writeJsonFile(file, 'guard', pendingAad(accountName.trim()), data, { keepPrevious: false });
    return file;
}

function deletePending(accountName) {
    const file = getPendingPath(accountName);

    if (fs.existsSync(file)) {
        fs.unlinkSync(file);
        return true;
    }

    return false;
}

function getConfigPath() {
    ensureConfigDir();
    return CONFIG_FILE;
}

module.exports = {
    getAccountSecrets,
    hasAccountSecrets,
    listAccounts,
    saveAccountSecrets,
    getPendingPath,
    readPending,
    writePending,
    deletePending,
    deleteAccountSecrets,
    getConfigPath
};
