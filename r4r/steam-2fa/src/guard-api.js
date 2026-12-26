/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// The Steam Guard secrets seen through a small set of questions, so that the secrets themselves never have to leave the process
// that holds the "guard" key. VSA Core runs this in the main process and lets a panel module (which runs in a sandboxed child
// process) ask: "does this account have Guard?", "what is the code right now?", "keep this pending set-up". The shared_secret,
// identity_secret and revocation_code are never part of an answer, except the pending set-up that the module itself got from Steam.

const validSecret = (value) => typeof value === 'string' && Buffer.from(value, 'base64').length === 20;

// store: the functions of steam-2fa/src/store.js. totp: steam-2fa/src/totp.js. Every method may also be awaited.
function guardFrom(store, totp, now = Date.now) {
    const entryOf = (login) => {
        const entry = store.getAccountSecrets(login);
        return entry && typeof entry === 'object' ? entry : null;
    };
    return {
        listAccounts: () => store.listAccounts(),
        hasAccountSecrets: (login) => store.hasAccountSecrets(login),
        // An account with a usable shared_secret (the check the 2FA page needs for its list of codes).
        hasValidSecret: (login) => { const e = entryOf(login); return Boolean(e && validSecret(e.shared_secret)); },
        // Yes/no flags of what is stored for a login (the R4R page shows them).
        flags: (login) => {
            const e = entryOf(login);
            if (!e) return { sharedSecret: false, identitySecret: false, revocationCode: false };
            return { sharedSecret: validSecret(e.shared_secret), identitySecret: Boolean(e.identity_secret), revocationCode: Boolean(e.revocation_code) };
        },
        // The current code of one account and the seconds it stays valid, or null when there is no usable secret.
        code: (login) => {
            const e = entryOf(login);
            if (!e || !validSecret(e.shared_secret)) return null;
            const code = totp.generateCodeFromSecret(e.shared_secret);
            return /^[0-9A-Z]{5}$/.test(code) ? { code, secondsLeft: totp.secondsRemaining(now()) } : null;
        },
        readPending: (login) => store.readPending(login),
        writePending: (login, data) => { store.writePending(login, data); return true; },
        saveAccountSecrets: (login, secrets) => { store.saveAccountSecrets(login, secrets); return true; },
        deletePending: (login) => store.deletePending(login)
    };
}

module.exports = { guardFrom, validSecret };
