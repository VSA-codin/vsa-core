/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const nc = require('../src/notify-channels');

const fail = (m) => { throw new Error('Invalid config: ' + m); };
const V = (raw) => nc.validateChannels(raw, fail);
const DISCORD = 'https://discord.com/api/webhooks/123/SECRETSECRET';

test('off by default; a channel needs an address to be on; unknown channels and settings are refused', () => {
    assert.deepStrictEqual(V(undefined), {});
    assert.deepStrictEqual(V({ ntfy: {} }).ntfy, { enabled: false, url: '', events: ['problems'], allowHttp: false, allowPrivate: false });
    assert.throws(() => V({ ntfy: { enabled: true } }), /url" is empty/);
    assert.throws(() => V({ slack: {} }), /unknown channels/);
    assert.throws(() => V({ ntfy: { colour: 1 } }), /unknown settings/);
    assert.throws(() => V({ ntfy: { events: ['everything'] } }), /events must be a list/);
});
test('addresses: https only, no credentials in the address, private targets only with an explicit flag', () => {
    assert.throws(() => V({ webhook: { enabled: true, url: 'http://example.com/x' } }), /https/);
    assert.throws(() => V({ webhook: { enabled: true, url: 'https://u:p@example.com/x' } }), /user name/);
    assert.throws(() => V({ webhook: { enabled: true, url: 'https://192.168.1.5/x' } }), /private or local/);
    assert.throws(() => V({ webhook: { enabled: true, url: 'https://localhost/x' } }), /local name/);
    assert.throws(() => V({ webhook: { enabled: true, url: 'https://169.254.169.254/latest' } }), /private or local/);
    assert.throws(() => V({ webhook: { enabled: true, url: 'not a url' } }), /web address/);
    assert.ok(V({ webhook: { enabled: true, url: 'https://192.168.1.5/x', allowPrivate: true } }).webhook.enabled);
    assert.ok(V({ ntfy: { enabled: true, url: 'http://192.168.1.5/topic', allowHttp: true, allowPrivate: true } }).ntfy.enabled);
    assert.ok(V({ discord: { enabled: true, url: DISCORD } }).discord.enabled);
});
test('Chat-bot HTML becomes plain text; control characters are removed; length is bounded', () => {
    assert.strictEqual(nc.plainText('<b>Farm</b> done &amp; <i>ok</i><br>line2 &lt;x&gt;\u0007'), 'Farm done & ok\nline2 <x>');
    assert.ok(nc.plainText('a'.repeat(5000)).length <= 1800);
});
function rig(extra = {}) {
    const calls = []; let t = 1000000; let status = 204;
    const fetchFn = async (url, init) => { calls.push({ url, init }); if (status === 'throw') throw new Error('connect failed to ' + url); return { status }; };
    const ch = nc.createChannels({ channels: V({ ntfy: { enabled: true, url: 'https://ntfy.example.org/mytopic', events: ['problems', 'test'] }, discord: { enabled: true, url: DISCORD, events: ['problems', 'farm'] }, webhook: { enabled: true, url: 'https://hooks.example.org/in/KEY123', events: ['farm'] }, ...extra }), fetchFn, now: () => t, backoffMs: [] });
    return { ch, calls, tick: (ms) => { t += ms; }, setStatus: (s) => { status = s; } };
}
test('each channel gets only its own event kinds; payloads are plain, never follow redirects, mention nobody', async () => {
    const r = rig();
    const a = await r.ch.send('problems', '<b>Account ab***d signed out</b>');
    assert.deepStrictEqual(a.sent.sort(), ['discord', 'ntfy']);
    const b = await r.ch.send('farm', 'Farming finished for ab***d');
    assert.deepStrictEqual(b.sent.sort(), ['discord', 'webhook']);
    for (const c of r.calls) assert.strictEqual(c.init.redirect, 'manual');
    const d = r.calls.find((c) => c.url.includes('discord')); assert.deepStrictEqual(JSON.parse(d.init.body).allowed_mentions, { parse: [] });
    const w = r.calls.find((c) => c.url.includes('hooks.example')); assert.deepStrictEqual(Object.keys(JSON.parse(w.init.body)).sort(), ['at', 'kind', 'source', 'text']);
    assert.strictEqual(r.calls.find((c) => c.url.includes('ntfy')).init.body, 'Account ab***d signed out');
});
test('an identical text within 10 minutes is merged with a counter; after that it is sent again', async () => {
    const r = rig();
    await r.ch.send('problems', 'Steam is down'); const n = r.calls.length;
    r.tick(60000); const again = await r.ch.send('problems', 'Steam is down');
    assert.strictEqual(r.calls.length, n); assert.ok(again.skipped.filter((s) => s.why !== 'event not selected').every((s) => s.why === 'same text merged'));
    r.tick(11 * 60000); await r.ch.send('problems', 'Steam is down');
    const last = r.calls[r.calls.length - 1]; assert.match(last.init.body, /1 more like this/);
});
test('the hourly cap holds per channel and releases after an hour', async () => {
    const r = rig();
    for (let i = 0; i < nc.MAX_PER_HOUR; i++) await r.ch.send('problems', 'message ' + i);
    const over = await r.ch.send('problems', 'one too many'); assert.ok(over.skipped.some((s) => s.why === 'hourly limit'));
    assert.ok(r.ch.status().find((s) => s.name === 'ntfy').droppedByLimit >= 1);
    r.tick(3600001); assert.ok((await r.ch.send('problems', 'later')).sent.includes('ntfy'));
});
test('a failing channel never throws, its error never holds the address or the secret path, and it recovers', async () => {
    const r = rig(); r.setStatus('throw');
    const a = await r.ch.send('problems', 'x'); assert.deepStrictEqual(a.sent, []);
    const st = JSON.stringify(r.ch.status()); assert.ok(!st.includes('SECRETSECRET') && !st.includes('discord.com/api') && !st.includes('mytopic'));
    r.setStatus(500); r.tick(11 * 60000); await r.ch.send('problems', 'y');
    assert.match(r.ch.status().find((s) => s.name === 'discord').lastError, /HTTP 500/);
    r.setStatus(204); r.tick(11 * 60000); assert.ok((await r.ch.send('problems', 'z')).sent.length >= 1);
    assert.strictEqual(r.ch.status().find((s) => s.name === 'discord').lastError, null);
});
test('test connection sends one message regardless of event selection, and reports an unknown or empty channel', async () => {
    const r = rig();
    assert.deepStrictEqual(await r.ch.test('webhook'), { ok: true });
    assert.match(JSON.parse(r.calls[0].init.body).text, /test message/);
    assert.strictEqual((await r.ch.test('slack')).ok, false);
    assert.strictEqual(nc.createChannels({ channels: {} }).any(), false);
});
