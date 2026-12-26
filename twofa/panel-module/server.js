/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Server part of the "2FA" page of the VSA Core panel. Since 0.46.0 it holds NO secret and NO logic of its own:
// the sign-in tokens, the Steam Guard secrets, the set-up with Steam and the code generation all live in the program itself
// (src/twofa-service.js). This file only passes the page's six requests to the narrow `twofa` capability and returns the answer.
// A code is made only when the page asks for it (the Copy button) and is not stored or logged here.

function httpError(status, message) {
    return Object.assign(new Error(message), { status });
}

function create({ twofa = null } = {}) {
    async function handle({ method, route, body }) {
        if (!twofa) throw httpError(503, 'The 2FA service is not available.');
        const b = body && typeof body === 'object' ? body : {};
        if (method === 'GET' && route === 'state') return twofa.state();
        if (method === 'GET' && route === 'codes') return twofa.codes();
        if (method === 'POST' && route === 'code') return twofa.code(typeof b.id === 'string' ? b.id : '');
        if (method === 'POST' && route === 'begin') return twofa.begin(typeof b.id === 'string' ? b.id : '');
        if (method === 'POST' && route === 'finish') return twofa.finish(typeof b.id === 'string' ? b.id : '', typeof b.code === 'string' ? b.code : '');
        if (method === 'POST' && route === 'cancel') return twofa.cancel(typeof b.id === 'string' ? b.id : '');
        throw httpError(404, 'Not found.');
    }
    return { handle };
}

module.exports = { create };
