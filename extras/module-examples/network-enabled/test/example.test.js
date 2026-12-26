'use strict';
// Behaviour tests for Level 4. The "network" here is a fake that records what the module asks for; no real request is made.
const assert = require('assert');
const { create } = require('../server');

let failed = 0; const results = [];
async function run(name, fn) { try { await fn(); results.push('PASS  ' + name); } catch (err) { failed += 1; results.push('FAIL  ' + name + ': ' + err.message); } }
const fake = (answer) => { const calls = []; return { calls, blockedUntil: () => 0, request: async (endpoint, params) => { calls.push({ endpoint, params }); if (answer instanceof Error) throw answer; return answer; } }; };
const ok = { status: 200, body: JSON.stringify({ 440: { success: true, data: { name: 'Team Fortress 2', type: 'game', is_free: true } } }) };

run('without the network permission, refresh is refused with 503 and nothing is asked', async () => { await assert.rejects(create({}).handle({ method: 'POST', route: 'refresh', body: { appid: 440 } }), (e) => e.status === 503); });
run('the module names only the endpoint "store.details" and passes only a whole-number game id', async () => { const n = fake(ok); const m = create({ network: n }); const r = await m.handle({ method: 'POST', route: 'refresh', body: { appid: 440 } }); assert.deepStrictEqual(n.calls, [{ endpoint: 'store.details', params: { appids: 440 } }]); assert.strictEqual(r.last.name, 'Team Fortress 2'); });
run('addresses, paths, floats, negative numbers and strings are refused before any request (the module cannot be steered to another host)', async () => {
  for (const bad of [['http', '://169.254.169.254/latest'].join(''), '127.0.0.1', '440/../../x', '440; id', 4.5, -1, 0, 2147483648, null, [], {}]) {
    const n = fake(ok); await assert.rejects(create({ network: n }).handle({ method: 'POST', route: 'refresh', body: { appid: bad } }), (e) => e.status === 400, String(bad)); assert.strictEqual(n.calls.length, 0, 'a request was made for ' + String(bad));
  }
});
run('a broker error keeps its status; a rate limit shows as 429', async () => { const e = Object.assign(new Error('Too many requests'), { status: 429 }); await assert.rejects(create({ network: fake(e) }).handle({ method: 'POST', route: 'refresh', body: { appid: 440 } }), (x) => x.status === 429); });
run('an answer that is not JSON is a 502, never trusted', async () => { await assert.rejects(create({ network: fake({ status: 200, body: '<html>' }) }).handle({ method: 'POST', route: 'refresh', body: { appid: 440 } }), (e) => e.status === 502); });
run('text from the answer is cut to a bounded size', async () => { const big = { status: 200, body: JSON.stringify({ 1: { success: true, data: { name: 'x'.repeat(5000), type: 'game' } } }) }; const r = await create({ network: fake(big) }).handle({ method: 'POST', route: 'refresh', body: { appid: 1 } }); assert.ok(r.last.name.length <= 120); });
run('no address appears anywhere in the source of the module', () => { const t = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8'); assert.ok(!/https?:\/\//.test(t)); });
setImmediate(() => setTimeout(() => { console.log(results.join('\n')); console.log(failed ? failed + ' FAILED' : 'all passed'); process.exit(failed ? 1 : 0); }, 20));
