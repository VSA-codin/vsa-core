/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Sign in by QR code: the program shows a code in the terminal, you scan it with the Steam mobile app and
// approve there. No password and no Steam Guard code is typed anywhere, and nothing but the refresh token is kept.
//
// UNVERIFIED AGAINST LIVE STEAM: written from the steam-session documentation (LoginSession.startWithQR) and
// tested with a fake session only. The web panel uses the same sign-in (createQrFlow below).

const DEFAULT_TIMEOUT_MS = 180000;

// createSession: () => LoginSession-like (EventEmitter with startWithQR, cancelLoginAttempt, refreshToken, accountName).
// onChallenge(url): called once with the address to turn into a QR code.
// onScanned(): called when the phone has opened the approval prompt (optional).
// The returned promise has a cancel() method that stops the attempt (the promise then rejects with code "CANCELLED").
function qrLogin({ createSession, onChallenge, onScanned = () => {}, timeoutMs = DEFAULT_TIMEOUT_MS }) {
    let cancelNow = () => {};
    const promise = new Promise((resolve, reject) => {
        let session;
        let settled = false;

        const finish = (err, value) => {
            if (settled) return;
            settled = true;
            try { session.cancelLoginAttempt(); } catch (e) { /* already finished */ }
            if (err) reject(err); else resolve(value);
        };

        cancelNow = () => finish(Object.assign(new Error('The QR login was cancelled.'), { code: 'CANCELLED' }));

        try {
            session = createSession();
            session.loginTimeout = timeoutMs;
        } catch (err) {
            reject(err);
            return;
        }

        session.on('remoteInteraction', () => { try { onScanned(); } catch (e) { /* display problem only */ } });
        session.on('timeout', () => finish(new Error('The QR code expired before it was approved. Run the command again for a new one.')));
        session.on('error', (err) => finish(err));
        session.on('authenticated', () => {
            const accountName = session.accountName;
            const refreshToken = session.refreshToken;
            if (typeof accountName !== 'string' || !accountName || typeof refreshToken !== 'string' || !refreshToken) {
                finish(new Error('Steam approved the login but did not return a usable token.'));
                return;
            }
            finish(null, { accountName, refreshToken });
        });

        Promise.resolve()
            .then(() => session.startWithQR())
            .then((details) => {
                if (!details || typeof details.qrChallengeUrl !== 'string' || !/^https:\/\//.test(details.qrChallengeUrl)) {
                    throw new Error('Steam did not return a QR address.');
                }
                onChallenge(details.qrChallengeUrl);
            })
            .catch((err) => finish(err));
    });
    promise.cancel = () => cancelNow();
    return promise;
}

// The QR code as rows of "0" and "1" characters (1 = dark square), so the web page can draw it itself.
// Uses the drawing code that comes with qrcode-terminal; nothing is downloaded and nothing leaves this machine.
function qrMatrix(url) {
    const QRCode = require('qrcode-terminal/vendor/QRCode');
    const Level = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');
    const qr = new QRCode(-1, Level.L);
    qr.addData(String(url));
    qr.make();
    const n = qr.getModuleCount();
    const rows = [];
    for (let r = 0; r < n; r++) {
        let line = '';
        for (let c = 0; c < n; c++) line += qr.modules[r][c] ? '1' : '0';
        rows.push(line);
    }
    return rows;
}

// One QR sign-in at a time, started and watched from the web panel.
//   createSession  as for qrLogin
//   onSignedIn({ accountName, refreshToken })  saves the token and starts the account; may return
//                  { added: boolean, note?: "renewed" | "not-listed" } (a promise is fine); the page words the note itself
//   maskName(name) what the page may show of the login name
// state() is what the page gets: { state, rows, secondsLeft, account, added, note, error }
//   state: "idle" | "starting" | "waiting" | "scanned" | "done" | "failed" | "cancelled"
// The token and the login name never leave this object except through onSignedIn.
function createQrFlow({ createSession, onSignedIn, maskName = (x) => x, timeoutMs = DEFAULT_TIMEOUT_MS, now = () => Date.now(), makeMatrix = qrMatrix }) {
    let current = { state: 'idle' };
    let run = null; // the attempt in progress
    let counter = 0;

    function busy() {
        return current.state === 'starting' || current.state === 'waiting' || current.state === 'scanned';
    }

    function start() {
        if (busy()) return state();
        const id = ++counter;
        current = { state: 'starting' };
        const mine = () => id === counter;

        run = qrLogin({
            createSession,
            timeoutMs,
            onChallenge: (url) => {
                if (!mine()) return;
                try {
                    current = { state: 'waiting', rows: makeMatrix(url), expiresAt: now() + timeoutMs };
                } catch (err) {
                    const attempt = run;
                    counter++; // the cancellation that follows is not a result
                    current = { state: 'failed', error: 'The QR code could not be drawn (is "npm install" complete?).' };
                    attempt.cancel();
                    attempt.catch(() => {});
                }
            },
            onScanned: () => { if (mine() && current.state === 'waiting') current = Object.assign({}, current, { state: 'scanned' }); }
        });

        run.then(async (result) => {
            if (!mine()) return;
            try {
                const outcome = (await onSignedIn(result)) || {};
                if (!mine()) return;
                current = { state: 'done', account: maskName(result.accountName), added: outcome.added !== false, note: outcome.note || '' };
            } catch (err) {
                if (!mine()) return;
                current = { state: 'failed', error: err && err.message ? err.message : 'Could not save the login.' };
            }
        }, (err) => {
            if (!mine()) return;
            if (err && err.code === 'CANCELLED') current = { state: 'cancelled' };
            else current = { state: 'failed', error: err && err.message ? err.message : 'The QR login failed.' };
        });

        return state();
    }

    function cancel() {
        if (busy() && run) {
            const attempt = run;
            current = { state: 'cancelled' };
            counter++; // answers of the cancelled attempt are ignored
            attempt.cancel();
            attempt.catch(() => {});
        }
        return state();
    }

    function state() {
        const out = { state: current.state };
        if (current.rows) out.rows = current.rows;
        if (current.expiresAt) out.secondsLeft = Math.max(0, Math.round((current.expiresAt - now()) / 1000));
        if (current.account) out.account = current.account;
        if (current.state === 'done') { out.added = current.added; out.note = current.note; }
        if (current.error) out.error = current.error;
        return out;
    }

    return { start, cancel, state };
}

// The real session: Steam client platform, the same kind of token the idler needs.
function createRealSession() {
    const { LoginSession, EAuthTokenPlatformType } = require('steam-session');
    return new LoginSession(EAuthTokenPlatformType.SteamClient);
}

// Prints the QR code with ASCII blocks. Falls back to the plain address if the QR library is missing.
function renderQr(url, print = console.log) {
    try {
        require('qrcode-terminal').generate(url, { small: true }, (code) => print(code));
        return true;
    } catch (err) {
        print(url);
        return false;
    }
}

module.exports = { qrLogin, createRealSession, renderQr, qrMatrix, createQrFlow, DEFAULT_TIMEOUT_MS };
