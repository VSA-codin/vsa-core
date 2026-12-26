'use strict';
// Behaviour tests for Level 2 against invented capabilities.
const assert = require('assert');
const { create } = require('../server');

let failed = 0; const results = [];
async function run(name, fn) { try { await fn(); results.push('PASS  ' + name); } catch (err) { failed += 1; results.push('FAIL  ' + name + ': ' + err.message); } }
const status = { list: async () => [{ accountId: 'aaaaaaaaaaaaaaaa', label: 'Account 1', status: 'online' }, { accountId: 'bbbbbbbbbbbbbbbb', label: 'Account 2', status: 'needs-login' }] };
const stats = { summary: async ({ days }) => ({ days: Array.from({ length: days }, (_, i) => ({ day: '2026-01-' + String(i + 1).padStart(2, '0'), onlineMinutes: 10 })) }) };

run('counts accounts and sums seven days of minutes', async () => { const s = await create({ accountStatusRead: status, statsRead: stats }).handle({ method: 'GET', route: 'state', body: {} }); assert.strictEqual(s.accounts, 2); assert.strictEqual(s.withProblem, 1); assert.strictEqual(s.onlineMinutes, 70); });
run('with nothing granted it answers with nulls, not zeros', async () => { const s = await create({}).handle({ method: 'GET', route: 'state', body: {} }); assert.strictEqual(s.accounts, null); assert.strictEqual(s.onlineMinutes, null); });
run('the answer holds no account id, label or login name', async () => { const s = await create({ accountStatusRead: status, statsRead: stats }).handle({ method: 'GET', route: 'state', body: {} }); assert.ok(!/aaaaaaaa|Account 1/.test(JSON.stringify(s))); });
run('days must be a whole number from 1 to 90', async () => { const m = create({ statsRead: stats }); for (const bad of [0, 91, 1.5, '7', null]) await assert.rejects(m.handle({ method: 'POST', route: 'range', body: { days: bad } }), (e) => e.status === 400); assert.strictEqual((await m.handle({ method: 'POST', route: 'range', body: { days: 90 } })).days.length, 90); });
setImmediate(() => setTimeout(() => { console.log(results.join('\n')); console.log(failed ? failed + ' FAILED' : 'all passed'); process.exit(failed ? 1 : 0); }, 20));
