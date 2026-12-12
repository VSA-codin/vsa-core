/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Account Security Monitor (spec 21.7): a read-only summary of what THIS PROGRAM knows about the local security of each account it holds:
// the local session (needs login again? when does the login token run out?), the local 2FA secret (present, set-up pending, none), the last
// login/connection problem it saw, the state of the key recovery copy, and warnings about the local setup. Pure function over plain inputs.
//
// What it is not: VSA does not know the security settings of a Steam account (password, Steam Guard on the account, devices, recovery e-mail)
// and cannot show or promise that an account is safe from takeover. Nothing here changes any setting of an account, and it asks for no secret.

const SOON_DAYS = 14;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const kindText = (k) => (typeof k === 'string' && /^[a-z0-9-]{1,24}$/.test(k) ? k : null);

// accounts: [{ label, status, healthState, lastErrorKind, lastErrorAt, reconnects, loginDaysLeft, quarantined }]
// twofa: null (not readable) or [{ label, guard, pending }];  recovery: 'none' | 'stale' | 'current' | null;  localWarnings: [string]
function build({ accounts, twofa = null, recovery = null, localWarnings = [], now = Date.now() }) {
    const guard = new Map(Array.isArray(twofa) ? twofa.map((t) => [String(t.label), t]) : []);
    const rows = (Array.isArray(accounts) ? accounts : []).slice(0, 64).map((a) => {
        const label = String(a.label).slice(0, 40);
        const warnings = [];
        let session;
        if (a.status === 'needs-login') { session = 'login-needed'; warnings.push('The saved login is no longer accepted: sign in again.'); }
        else if (Number.isFinite(a.loginDaysLeft)) {
            if (a.loginDaysLeft <= 0) { session = 'expired'; warnings.push('The saved login has expired.'); }
            else if (a.loginDaysLeft <= SOON_DAYS) { session = 'expires-soon'; warnings.push('The saved login runs out in about ' + a.loginDaysLeft + ' days.'); }
            else session = 'ok';
        } else session = 'unknown';
        let twofaState = 'unknown';
        if (twofa !== null) {
            const g = guard.get(label);
            twofaState = !g ? 'unknown' : (g.guard ? 'local-secret-present' : (g.pending ? 'setup-pending' : 'none'));
            if (g && g.pending) warnings.push('A local 2FA set-up was started and not finished.');
        }
        if (a.quarantined) warnings.push('The account is in quarantine.');
        return {
            label, status: String(a.status || 'unknown').slice(0, 24), session, loginDaysLeft: Number.isFinite(a.loginDaysLeft) ? Math.max(0, Math.floor(a.loginDaysLeft)) : null,
            twofa: twofaState,
            lastProblem: a.lastErrorKind && kindText(a.lastErrorKind) ? { kind: kindText(a.lastErrorKind), at: Number.isFinite(a.lastErrorAt) ? a.lastErrorAt : null } : null,
            reconnects: Number.isInteger(a.reconnects) ? a.reconnects : null, warnings
        };
    });
    const global = [];
    if (recovery === 'none') global.push('No key recovery copy was made: if the key folder is lost, sealed secrets cannot be read.');
    else if (recovery === 'stale') global.push('The key recovery copy does not cover the current keys: make a new one.');
    for (const w of Array.isArray(localWarnings) ? localWarnings.slice(0, 20) : []) if (typeof w === 'string') global.push(w.slice(0, 200));
    return {
        at: now, accounts: rows, recovery, warnings: global,
        counts: { loginNeeded: rows.filter((r) => r.session === 'login-needed' || r.session === 'expired').length, expiresSoon: rows.filter((r) => r.session === 'expires-soon').length, withoutLocal2fa: rows.filter((r) => r.twofa === 'none').length },
        limits: [
            'This shows the local state only. VSA does not know the security settings of a Steam account and cannot say that an account is safe from takeover.',
            'A missing local 2FA secret is not a problem by itself: you may use Steam Guard on your phone. A present one is only a copy kept here.',
            'Only the last connection problem is kept per account, not a history of login failures.',
            'Nothing here changes an account setting; any change needs your own separate decision.'
        ]
    };
}

module.exports = { build, SOON_DAYS };
