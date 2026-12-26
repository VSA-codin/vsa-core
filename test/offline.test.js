/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isLocalHost, wanted } = require('../src/offline');
const { validate } = require('../src/config');

test('local hosts and the three ways to ask for Strict Offline', () => {
    for (const h of ['localhost', '127.0.0.1', '127.5.5.5', '::1', undefined, '', '0.0.0.0', '::ffff:127.0.0.1']) assert.strictEqual(isLocalHost(h), true, String(h));
    for (const h of ['api.steampowered.com', '8.8.8.8', '192.168.1.5', '10.0.0.1', 'example.org', '127.0.0.1.evil.com']) assert.strictEqual(isLocalHost(h), false, h);
    assert.strictEqual(wanted({ strictOffline: true }, [], {}), true);
    assert.strictEqual(wanted({}, ['--offline'], {}), true);
    assert.strictEqual(wanted({}, [], { VSA_STRICT_OFFLINE: '1' }), true);
    assert.strictEqual(wanted({}, [], {}), false);
    assert.strictEqual(validate({}).strictOffline, false);
    assert.strictEqual(validate({ strictOffline: true }).strictOffline, true);
    assert.throws(() => validate({ strictOffline: 'yes' }), /strictOffline/);
});

// The guard changes the process it is installed in, so it is tested in a separate process.
test('with the guard installed: outside connections, name lookups, fetch and UDP are refused; the local ones still work', () => {
    const script = `
        const guard = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'offline.js'))});
        guard.install();
        const net = require('net'), dns = require('dns'), https = require('https'), dgram = require('dgram'), http = require('http');
        const out = {};
        const done = () => { console.log(JSON.stringify(out)); process.exit(0); };
        const server = http.createServer((q, r) => r.end('local')).listen(0, '127.0.0.1', async () => {
            const port = server.address().port;
            try { out.local = await (await fetch('http://127.0.0.1:' + port + '/')).text(); } catch (e) { out.local = 'ERR ' + e.message; }
            try { await fetch('https://example.org/'); out.fetch = 'allowed'; } catch (e) { out.fetch = e.code || (e.cause && e.cause.code) || e.message; }
            await new Promise((resolve) => { const s = net.connect(443, '203.0.113.7'); s.on('error', (e) => { out.net = e.code; resolve(); }); s.on('connect', () => { out.net = 'allowed'; resolve(); }); });
            await new Promise((resolve) => { const req = https.get('https://example.org/', () => { out.https = 'allowed'; resolve(); }); req.on('error', (e) => { out.https = e.code; resolve(); }); });
            await new Promise((resolve) => dns.lookup('example.org', (e) => { out.dns = e && e.code; resolve(); }));
            try { await require('dns').promises.lookup('example.org'); out.dnsp = 'allowed'; } catch (e) { out.dnsp = e.code; }
            try { dgram.createSocket('udp4').send('x', 53, '8.8.8.8'); out.udp = 'allowed'; } catch (e) { out.udp = e.code; }
            out.blocked = guard.status().blocked;
            server.close(done);
        });
    `;
    const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 20000 });
    assert.strictEqual(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.strictEqual(out.local, 'local');
    assert.strictEqual(out.fetch, 'ESTRICTOFFLINE');
    assert.strictEqual(out.net, 'ESTRICTOFFLINE');
    assert.strictEqual(out.https, 'ESTRICTOFFLINE');
    assert.strictEqual(out.dns, 'ESTRICTOFFLINE');
    assert.strictEqual(out.dnsp, 'ESTRICTOFFLINE');
    assert.strictEqual(out.udp, 'ESTRICTOFFLINE');
    assert.ok(out.blocked >= 6);
});
