/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
// Destination Broker: sealed addresses, owner-chosen events, public-address checks, signature-only headers, limits.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createVault } = require('../src/vault');
const db = require('../src/destination-broker');
const bridge = require('../modules/integration-bridge/bridge');

let failures = 0;
async function t(name, fn) { try { await fn(); console.log('ok - ' + name); } catch (e) { failures++; console.log('not ok - ' + name + '\n  ' + (e && e.stack || e)); } }
const rejects = async (fn, code) => { try { await fn(); } catch (e) { assert.ok(e instanceof db.DestinationError, 'wrong error ' + e); if (code) assert.strictEqual(e.code, code); return; } assert.fail('should have thrown ' + (code || '')); };

(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dest-'));
    const vault = createVault({ dir });
    const dest = db.createDestinations({ dir, vault });
    const URL1 = 'https://hooks.example.com/secret-token-123';
    const env = (ev, extra = {}) => bridge.envelope('s'.repeat(32), Object.assign({ event: ev }, extra), Date.now());
    const calls = [];
    const transport = async (o) => { calls.push(o); return { status: 204 }; };
    const sender = (over = {}) => db.createSender(Object.assign({ destinations: dest, transport, lookup: async () => [{ address: '93.184.216.34' }] }, over));

    await t('parseUrl accepts a plain https address and refuses the rest', () => {
        assert.strictEqual(db.parseUrl(URL1).port, 443);
        for (const u of ['http://hooks.example.com/x', 'https://user:pw@hooks.example.com/x', 'https://1.2.3.4/x', 'https://localhost/x', 'https://hooks.example.com:8443/x', 'https://hooks/x', 'ftp://a.example.com/x', 'https://a.example.com/x#f', 'https://a.example.com/ x'])
            assert.throws(() => db.parseUrl(u), db.DestinationError, u);
        assert.strictEqual(db.parseUrl('http://127.0.0.1:8080/x', { allowPrivate: true }).port, 8080);
    });
    await t('add seals the address and never lists it', () => {
        const d = dest.add({ name: 'news-hook', url: URL1, events: ['steam.news.item.detected'] });
        assert.strictEqual(d.host, 'hooks.example.com');
        const raw = fs.readFileSync(path.join(dir, db.FILE), 'utf8');
        assert.ok(!raw.includes('secret-token-123'), 'address is in plain text');
        assert.ok(!JSON.stringify(dest.list()).includes('secret-token'));
        assert.strictEqual(dest.open('news-hook').url, URL1);
        if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(dir, db.FILE)).mode & 0o077, 0);
    });
    await t('add refuses bad names, duplicates, missing events', () => {
        assert.throws(() => dest.add({ name: 'Bad Name', url: URL1, events: ['a.b'] }), db.DestinationError);
        assert.throws(() => dest.add({ name: 'news-hook', url: URL1, events: ['a.b'] }), db.DestinationError);
        assert.throws(() => dest.add({ name: 'other', url: URL1, events: [] }), db.DestinationError);
        assert.throws(() => dest.add({ name: 'other', url: URL1, events: ['NOT AN EVENT'] }), db.DestinationError);
    });
    await t('send posts to the checked IP with only signature headers', async () => {
        const r = await sender().send({ moduleId: 'm', name: 'news-hook', envelope: env('steam.news.item.detected') });
        assert.deepStrictEqual(r, { status: 204, ok: true });
        const c = calls[calls.length - 1];
        assert.strictEqual(c.ip, '93.184.216.34'); assert.strictEqual(c.host, 'hooks.example.com'); assert.strictEqual(c.path, '/secret-token-123');
        assert.deepStrictEqual(Object.keys(c.headers).sort(), ['content-type', 'x-vsa-nonce', 'x-vsa-signature', 'x-vsa-timestamp']);
    });
    await t('send refuses an event the owner did not allow', async () => { await rejects(() => sender().send({ moduleId: 'm', name: 'news-hook', envelope: env('farm.progress.updated') }), 'EVENT_NOT_ALLOWED'); });
    await t('send refuses unknown destination, extra headers, bad body', async () => {
        await rejects(() => sender().send({ moduleId: 'm', name: 'nope', envelope: env('steam.news.item.detected') }), 'NO_DESTINATION');
        const e = env('steam.news.item.detected'); e.headers.authorization = 'x';
        await rejects(() => sender().send({ moduleId: 'm', name: 'news-hook', envelope: e }), 'BAD_HEADERS');
        await rejects(() => sender().send({ moduleId: 'm', name: 'news-hook', envelope: { body: 'x'.repeat(9000), headers: env('a.b').headers } }), 'BAD_BODY');
        await rejects(() => sender().send({ moduleId: 'm', name: 'news-hook', envelope: { body: '[1]', headers: env('a.b').headers } }), 'BAD_BODY');
    });
    await t('send refuses private addresses and mixed answers', async () => {
        for (const a of ['127.0.0.1', '10.0.0.5', '169.254.169.254', '192.168.1.1', '::1'])
            await rejects(() => sender({ lookup: async () => [{ address: a }] }).send({ moduleId: 'm', name: 'news-hook', envelope: env('steam.news.item.detected') }), 'ADDRESS_NOT_ALLOWED');
        await rejects(() => sender({ lookup: async () => [{ address: '93.184.216.34' }, { address: '10.0.0.1' }] }).send({ moduleId: 'm', name: 'news-hook', envelope: env('steam.news.item.detected') }), 'ADDRESS_NOT_ALLOWED');
    });
    await t('allow-private permits LAN but never the metadata range', async () => {
        dest.add({ name: 'lan-hook', url: 'http://192.168.1.20:8080/in', events: ['steam.news.item.detected'], allowPrivate: true });
        const r = await sender({ lookup: async () => [] }).send({ moduleId: 'm', name: 'lan-hook', envelope: env('steam.news.item.detected') });
        assert.ok(r.ok);
        dest.add({ name: 'meta-hook', url: 'http://169.254.169.254/latest', events: ['steam.news.item.detected'], allowPrivate: true });
        await rejects(() => sender().send({ moduleId: 'm', name: 'meta-hook', envelope: env('steam.news.item.detected') }), 'ADDRESS_NOT_ALLOWED');
    });
    await t('Strict Offline, redirects and failures', async () => {
        await rejects(() => sender({ strictOffline: () => true }).send({ moduleId: 'm', name: 'news-hook', envelope: env('steam.news.item.detected') }), 'OFFLINE');
        await rejects(() => sender({ transport: async () => ({ status: 302 }) }).send({ moduleId: 'm', name: 'news-hook', envelope: env('steam.news.item.detected') }), 'REDIRECT_REFUSED');
        await rejects(() => sender({ transport: async () => { throw new Error('boom secret-token-123'); } }).send({ moduleId: 'm', name: 'news-hook', envelope: env('steam.news.item.detected') }), 'NETWORK');
        await rejects(() => sender({ gate: () => ({ ok: false }) }).send({ moduleId: 'm', name: 'news-hook', envelope: env('steam.news.item.detected') }), 'GOVERNOR');
    });
    await t('rate limit per module and audit never holds the address or body', async () => {
        const lines = []; let clock = 1000000;
        const s = sender({ now: () => clock, audit: (ev, d) => lines.push(ev + ' ' + JSON.stringify(d)) });
        for (let i = 0; i < db.PER_MODULE_PER_MINUTE; i++) await s.send({ moduleId: 'rl', name: 'news-hook', envelope: env('steam.news.item.detected', { secret: 'BODYSECRET' }) });
        await rejects(() => s.send({ moduleId: 'rl', name: 'news-hook', envelope: env('steam.news.item.detected') }), 'RATE');
        clock += 61000;
        await s.send({ moduleId: 'rl', name: 'news-hook', envelope: env('steam.news.item.detected') });
        const all = lines.join('\n');
        assert.ok(!all.includes('secret-token') && !all.includes('BODYSECRET') && !all.includes('hooks.example.com'));
        assert.ok(/destination\.sent/.test(all));
    });
    await t('remove', () => { assert.ok(dest.remove('news-hook')); assert.ok(!dest.remove('news-hook')); assert.strictEqual(dest.open('news-hook'), null); });

    fs.rmSync(dir, { recursive: true, force: true });
    if (failures) { console.log(failures + ' failed'); process.exit(1); }
})();
