'use strict';
// Behaviour tests for Level 3 against a fake event bus.
const assert = require('assert');
const { create } = require('../server');

let failed = 0; const results = [];
async function run(name, fn) { try { await fn(); results.push('PASS  ' + name); } catch (err) { failed += 1; results.push('FAIL  ' + name + ': ' + err.message); } }
const bus = () => { const log = []; return { log, publish: async (type, data) => { log.push({ type, data }); return { eventId: 'e1' }; }, recent: async ({ type = null, limit = 20 } = {}) => [{ eventId: 'e0', type: 'steam.news.item.detected', occurredAt: '2026-01-01T00:00:00.000Z', source: 'news', data: { appid: 440 } }].filter((e) => type === null || e.type === type).slice(-limit) }; };

run('without the events permission the page still loads and publishing is refused with 503', async () => { const m = create({}); const s = await m.handle({ method: 'GET', route: 'state', body: {} }); assert.strictEqual(s.granted, false); await assert.rejects(m.handle({ method: 'POST', route: 'announce', body: { type: 'steam.game.metadata.updated', appid: 440 } }), (e) => e.status === 503); });
run('the newest public events are read when asked', async () => { const s = await create({ events: bus() }).handle({ method: 'GET', route: 'state', body: {} }); assert.strictEqual(s.recent.length, 1); assert.strictEqual(s.recent[0].type, 'steam.news.item.detected'); });
run('only the three public types can be asked for', async () => { const m = create({ events: bus() }); await assert.rejects(m.handle({ method: 'POST', route: 'recent', body: { type: 'account.login.failed' } }), (e) => e.status === 400); await assert.rejects(m.handle({ method: 'POST', route: 'recent', body: { limit: 51 } }), (e) => e.status === 400); });
run('only one public type with a whole-number game id can be published', async () => { const b = bus(); const m = create({ events: b }); await m.handle({ method: 'POST', route: 'announce', body: { type: 'steam.game.metadata.updated', appid: 440 } }); assert.deepStrictEqual(b.log, [{ type: 'steam.game.metadata.updated', data: { appid: 440 } }]); for (const bad of [{ type: 'backup.completed', appid: 1 }, { type: 'steam.game.metadata.updated', appid: 'x' }, { type: 'steam.game.metadata.updated', appid: 0 }]) await assert.rejects(m.handle({ method: 'POST', route: 'announce', body: bad }), (e) => e.status === 400); assert.strictEqual(b.log.length, 1); });
setImmediate(() => setTimeout(() => { console.log(results.join('\n')); console.log(failed ? failed + ' FAILED' : 'all passed'); process.exit(failed ? 1 : 0); }, 20));
