'use strict';
// Plain test script: node test/module.test.js   (it uses only Node's assert; nothing is installed and no real account or secret is used).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const manifest = JSON.parse(read('module.json'));
const permissions = JSON.parse(read('permissions.json'));
const privacy = JSON.parse(read('privacy.json'));

let failed = 0;
const results = [];
async function run(name, fn) { try { await fn(); results.push('PASS  ' + name); } catch (err) { failed += 1; results.push('FAIL  ' + name + ': ' + err.message); } }

// ---- contract: what the files say about each other ----
run('manifest and permissions.json ask for the same capabilities', () => { assert.deepStrictEqual([...manifest.needs].sort(), [...permissions.needs].sort()); });
run('manifest has the published fields', () => { for (const k of ['id', 'title', 'version', 'author', 'description', 'license', 'sdk', 'core']) assert.ok(manifest[k] !== undefined, k); });
run('privacy.json says what is stored and for how long', () => { assert.strictEqual(typeof privacy.retention, 'string'); assert.strictEqual(privacy.storesLocally, Boolean(manifest.sandbox && manifest.sandbox.data)); assert.strictEqual(privacy.telemetry, false); });
run('network hosts in permissions.json equal the manifest', () => { assert.deepStrictEqual((permissions.network && permissions.network.hosts) || [], (manifest.network && manifest.network.hosts) || []); });

// ---- security contract (a text check on your own files; it is not a proof of safety) ----
const bad = [['process', '.env'], ['child', '_process'], ['ev', 'al('], ['new ', 'Function'], ['inner', 'HTML =']].map((p) => p.join(''));
const files = ['server.js', 'sdk-lite.js'].concat(manifest.view ? [manifest.view] : []);
run('no environment, no child process, no dynamic code, no HTML writes', () => { for (const f of files) for (const w of bad) assert.ok(!read(f).includes(w), f + ' contains ' + w); });
run('only Node modules a module may use are required', () => { const ok = new Set(['fs', 'path', 'crypto', 'os', 'util', 'url', 'events', 'assert', 'buffer', 'zlib']); for (const f of ['server.js', 'sdk-lite.js']) for (const m of read(f).matchAll(/require\('([^']+)'\)/g)) assert.ok(m[1].startsWith('./') || ok.has(m[1]), f + ' requires ' + m[1]); });

// ---- behaviour against invented capabilities ----
const fakeFarm = { list: async () => [{ accountId: 'aaaaaaaaaaaaaaaa', label: 'Account 1', status: 'online', enabled: true }] };
const fakeStatus = { list: async () => [{ accountId: 'aaaaaaaaaaaaaaaa', label: 'Account 1', status: 'online' }] };
const fakeStats = { summary: async () => ({ days: [{ day: '2026-01-01', onlineMinutes: 60 }] }) };
const fakes = { farmRead: fakeFarm, accountStatusRead: fakeStatus, statsRead: fakeStats };
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-mod-test-'));
function make(withCaps) { const args = { options: {}, log: null, moduleData: manifest.sandbox && manifest.sandbox.data ? dataDir : null }; if (withCaps) for (const n of manifest.needs) if (fakes[n]) args[n] = fakes[n]; return require('../server').create(args); }
run('state answers plain JSON with the capabilities granted', async () => { const out = await make(true).handle({ method: 'GET', route: 'state', body: {} }); assert.strictEqual(JSON.stringify(JSON.parse(JSON.stringify(out))), JSON.stringify(out)); });
run('state still answers when no capability was granted', async () => { const out = await make(false).handle({ method: 'GET', route: 'state', body: {} }); assert.strictEqual(typeof out, 'object'); });
run('an unknown route is 404 and a wrong method is 405', async () => { const m = make(false); await assert.rejects(m.handle({ method: 'GET', route: 'nope', body: {} }), (e) => e.status === 404); await assert.rejects(m.handle({ method: 'DELETE', route: 'state', body: {} }), (e) => e.status === 405); await assert.rejects(m.handle({ method: 'GET', route: '__proto__', body: {} }), (e) => e.status === 404); });

setImmediate(() => setTimeout(() => { fs.rmSync(dataDir, { recursive: true, force: true }); console.log(results.join('\n')); console.log(failed ? failed + ' FAILED' : 'all passed (these are your own checks, not a security proof)'); process.exit(failed ? 1 : 0); }, 50));
