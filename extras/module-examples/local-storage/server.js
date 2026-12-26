'use strict';

// Local Storage and Export: Level 5: a small local file with export, import and wipe.
// It asks for no permission at all. Every capability below may be null (not granted): the module then still answers.
// Core calls create() once and handle() for every request of the module page. Answers must be plain JSON.

const fs = require('fs');
const path = require('path');

const { router, httpError } = require('./sdk-lite');

function create({ options = {}, log = null, moduleData = null } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (module.json sandbox.data).');
    const file = path.join(moduleData, 'state.json');
    const MAX_BYTES = 64 * 1024;
    const read = () => { try { const t = fs.readFileSync(file, 'utf8'); if (t.length > MAX_BYTES) return { counter: 0 }; const v = JSON.parse(t); return Number.isInteger(v.counter) && v.counter >= 0 && v.counter < 1e9 ? { counter: v.counter } : { counter: 0 }; } catch (err) { return { counter: 0 }; } };
    const write = (v) => { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ version: 1, counter: v.counter }), { mode: 0o600 }); fs.renameSync(tmp, file); };

    async function state() {
        const out = { message: 'Hello from local-storage' };
        out.counter = read().counter;
        return out;
    }

    const table = { GET: { state } };
    table.POST = {
        bump: () => { const v = read(); v.counter += 1; write(v); return { counter: v.counter }; },
        import: (b) => { if (!Number.isInteger(b.counter) || b.counter < 0 || b.counter > 1e9) throw httpError(400, 'counter must be a whole number from 0 to 1000000000'); write({ counter: b.counter }); return { counter: b.counter }; },
        wipe: () => { try { fs.unlinkSync(file); } catch (err) { /* nothing was stored */ } return { ok: true }; }
    };
    table.GET.export = () => ({ version: 1, counter: read().counter });

    return { handle: router(table), stop() {} };
}

module.exports = { create };
