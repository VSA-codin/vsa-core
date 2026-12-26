/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const SteamUser = require('steam-user');

const enums = { EPersonaState: SteamUser.EPersonaState, EResult: SteamUser.EResult };

// Steam connection for the daemon. dataDirectory:null keeps steam-user from
// writing anything to disk; the app list is cached in memory only.
function createClient() {
    return new SteamUser({
        enablePicsCache: true,
        dataDirectory: null,
        autoRelogin: true
    });
}

// One-time sign-in with login name + password (+ Steam Guard code).
// Resolves with a refresh token. The password is used for this call only and
// is never stored.
// Steam has to answer within timeoutMs (default 90 s). The clock is stopped while a Steam Guard
// code is being asked for, so typing a code by hand does not count; it restarts after the code is
// handed over. A timeout rejects with an error whose code is "TIMEOUT".
// makeClient is only for tests.
const LOGIN_TIMEOUT_MS = 90000;

function interactiveLogin({ account, password, askCode, timeoutMs = LOGIN_TIMEOUT_MS, makeClient = null }) {
    return new Promise((resolve, reject) => {
        const client = makeClient
            ? makeClient()
            : new SteamUser({ enablePicsCache: false, dataDirectory: null, autoRelogin: false });
        let settled = false;
        let timer = null;

        const disarm = () => { if (timer) { clearTimeout(timer); timer = null; } };
        const arm = () => {
            disarm();
            if (!(timeoutMs > 0)) return;
            timer = setTimeout(() => {
                finish(Object.assign(new Error('Steam did not answer within ' + Math.round(timeoutMs / 1000) + ' s'), { code: 'TIMEOUT' }));
            }, timeoutMs);
        };

        const finish = (err, token) => {
            if (settled) return;
            settled = true;
            disarm();
            try { client.logOff(); } catch (e) { /* not connected */ }
            if (err) reject(err);
            else resolve(token);
        };

        client.on('steamGuard', (domain, callback, lastCodeWrong) => {
            disarm(); // waiting for a person or a file, not for Steam
            Promise.resolve().then(() => askCode(domain, lastCodeWrong)).then((code) => { arm(); callback(code); }, finish);
        });
        client.on('refreshToken', (token) => finish(null, token));
        client.on('error', (err) => finish(err));

        arm();
        client.logOn({ accountName: account, password, machineName: 'vsa-idle' });
    });
}

module.exports = { createClient, interactiveLogin, enums, LOGIN_TIMEOUT_MS };
