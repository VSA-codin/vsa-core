'use strict';

// Hello Module: Level 1: a page and one read-only route, no permissions.
// It asks for no permission at all. Every capability below may be null (not granted): the module then still answers.
// Core calls create() once and handle() for every request of the module page. Answers must be plain JSON.

const { router, httpError } = require('./sdk-lite');

function create({ options = {}, log = null } = {}) {
    async function state() {
        const out = { message: 'Hello from hello-module' };
        return out;
    }

    const table = { GET: { state } };

    return { handle: router(table), stop() {} };
}

module.exports = { create };
