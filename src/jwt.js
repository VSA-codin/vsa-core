/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Steam refresh tokens are JWTs. We only read the expiry time from the payload
// (no verification: the token is never trusted, only shown to the user).
function decodePayload(token) {
    try {
        const part = String(token).split('.')[1];
        if (!part) return null;
        const json = Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
        const payload = JSON.parse(json);
        return payload && typeof payload === 'object' ? payload : null;
    } catch (err) {
        return null;
    }
}

// Returns a Date or null.
function tokenExpiry(token) {
    const payload = decodePayload(token);
    if (!payload || typeof payload.exp !== 'number') return null;
    return new Date(payload.exp * 1000);
}

module.exports = { decodePayload, tokenExpiry };
