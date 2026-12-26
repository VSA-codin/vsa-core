'use strict';
// Behaviour tests for Level 5: the module writes only inside the data folder it is given.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../server');

let failed = 0; const results = [];
async function run(name, fn) { try { await fn(); results.push('PASS  ' + name); } catch (err) { failed += 1; results.push('FAIL  ' + name + ': ' + err.message); } }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-ls-'));
const call = (m, method, route, body) => m.handle({ method, route, body: body || {} });

run('count, export, import and wipe round-trip', async () => { const m = create({ moduleData: dir }); await call(m, 'POST', 'bump'); await call(m, 'POST', 'bump'); const e = await call(m, 'GET', 'export'); assert.deepStrictEqual(e, { version: 1, counter: 2 }); await call(m, 'POST', 'wipe'); assert.strictEqual((await call(m, 'GET', 'state')).counter, 0); await call(m, 'POST', 'import', e); assert.strictEqual((await call(m, 'GET', 'state')).counter, 2); });
run('import refuses anything that is not a small whole number', async () => { const m = create({ moduleData: dir }); for (const bad of [-1, 1.5, '3', null, 1e12, NaN]) await assert.rejects(call(m, 'POST', 'import', { counter: bad }), (e) => e.status === 400); });
run('a damaged or oversized file is ignored (counter 0), never trusted', async () => { const m = create({ moduleData: dir }); fs.writeFileSync(path.join(dir, 'state.json'), '{not json'); assert.strictEqual((await call(m, 'GET', 'state')).counter, 0); fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ counter: 5, pad: 'x'.repeat(70000) })); assert.strictEqual((await call(m, 'GET', 'state')).counter, 0); });
run('the module writes nothing but state.json (and its temporary file) in its data folder', async () => { const m = create({ moduleData: dir }); await call(m, 'POST', 'bump'); assert.deepStrictEqual(fs.readdirSync(dir).filter((n) => !/^state\.json(\.tmp)?$/.test(n)), []); });
run('without a data folder the module refuses to start', () => { assert.throws(() => create({}), /data folder/); });
setImmediate(() => setTimeout(() => { fs.rmSync(dir, { recursive: true, force: true }); console.log(results.join('\n')); console.log(failed ? failed + ' FAILED' : 'all passed'); process.exit(failed ? 1 : 0); }, 20));
