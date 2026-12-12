/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// How a network module asks for public data: through the Network Broker in the main program (src/network-broker.js), by the name of an
// endpoint from its catalog. The module gives no address, no header, no port; the program builds the request, checks the address it
// connects to, limits rate and size, and hands back the text of the answer. Rate limits and the pause after "429 Too Many Requests"
// live in the program, so they also hold when this module is restarted.

class FetchError extends Error {
    constructor(message, { status = 502, code = 'FETCH', retryAt = null } = {}) {
        super(message);
        this.status = status;
        this.code = code;
        this.retryAt = retryAt;
    }
}

// network: the "network" capability given to create() ({ request(endpoint, params), blockedUntil(endpoint) }).
function createBrokerClient({ network, now = Date.now }) {
    if (!network || typeof network.request !== 'function') throw new Error('this module needs the "network" capability (module.json "needs").');
    let pausedUntil = 0;

    // -> { status, body }   body is the text of the answer. Throws FetchError (code RATE_LIMITED has retryAt; BAD_FORMAT, HTTP_<n>, TIMEOUT, ...).
    async function get(endpoint, params) {
        try {
            const out = await network.request(endpoint, params);
            pausedUntil = Number.isFinite(out && out.blockedUntil) ? out.blockedUntil : 0;
            return { status: out.status, body: out.body };
        } catch (err) {
            const retryAt = Number.isFinite(err && err.retryAt) ? err.retryAt : null;
            if (retryAt) pausedUntil = retryAt;
            throw new FetchError(String(err && err.message ? err.message : 'request failed').slice(0, 300), { status: Number.isInteger(err && err.status) ? err.status : 502, code: typeof (err && err.code) === 'string' ? err.code : 'FETCH', retryAt });
        }
    }

    return { get, blockedUntil: () => (pausedUntil > now() ? pausedUntil : 0) };
}

module.exports = { createBrokerClient, FetchError };
