/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const P = require('../src/ipc-protocol');
const { startModule, LIMITS } = require('../src/module-host');
const { tmpDir, testProvider } = require('./helpers-modules');

const root = tmpDir('vsa-ipc-');
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

// deterministic pseudo-random numbers (mulberry32), so a failure can be repeated
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function randomJson(rand, depth = 0) {
    const r = rand();
    if (depth > 4 || r < 0.25) return [null, true, false, Math.floor(rand() * 1e6), rand() * 100 - 50, 'text ' + Math.floor(rand() * 1e9), '', 'ünï‮code'][Math.floor(rand() * 8)];
    if (r < 0.6) return Array.from({ length: Math.floor(rand() * 5) }, () => randomJson(rand, depth + 1));
    const o = {};
    for (let i = 0, n = Math.floor(rand() * 5); i < n; i++) o['k' + Math.floor(rand() * 50)] = randomJson(rand, depth + 1);
    return o;
}

function splitRandom(buf, rand) {
    const parts = [];
    for (let i = 0; i < buf.length;) { const n = 1 + Math.floor(rand() * Math.min(buf.length - i, 40)); parts.push(buf.subarray(i, i + n)); i += n; }
    return parts;
}

test('frames: any split of the byte stream gives the same messages (property, 300 random streams)', () => {
    const rand = rng(1);
    for (let n = 0; n < 300; n++) {
        const messages = Array.from({ length: 1 + Math.floor(rand() * 4) }, () => ({ v: 1, t: 'x', data: randomJson(rand) }));
        const stream = Buffer.concat(messages.map((m) => P.encodeFrame(m)));
        const got = []; const violations = [];
        const reader = P.createFrameReader({ onMessage: (m) => got.push(m), onViolation: (r) => violations.push(r) });
        for (const part of splitRandom(stream, rand)) reader.push(part);
        assert.deepStrictEqual(violations, []);
        assert.deepStrictEqual(got, messages);
        assert.strictEqual(reader.buffered(), 0);
    }
});

test('frames: the length is checked before anything is buffered; empty, oversized, non-JSON and non-object frames are violations, after which input is ignored', () => {
    const run = (bytes, maxFrame = 1000) => {
        const got = []; const v = [];
        const reader = P.createFrameReader({ maxFrame, onMessage: (m) => got.push(m), onViolation: (r) => v.push(r) });
        reader.push(bytes);
        reader.push(P.encodeFrame({ v: 1, t: 'after' }));
        return { got, v, reader };
    };
    const header = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
    let r = run(Buffer.concat([header(1001), Buffer.alloc(10)]));
    assert.deepStrictEqual(r.v, ['a frame larger than the limit']); assert.deepStrictEqual(r.got, []);
    assert.ok(r.reader.buffered() === 0 && r.reader.dead);
    r = run(header(0xffffffff)); assert.deepStrictEqual(r.v, ['a frame larger than the limit']);
    r = run(header(0)); assert.deepStrictEqual(r.v, ['an empty frame']);
    r = run(Buffer.concat([header(5), Buffer.from('{oops')])); assert.deepStrictEqual(r.v, ['a frame that is not JSON']);
    r = run(Buffer.concat([header(2), Buffer.from('[]')])); assert.deepStrictEqual(r.v, ['a message that is not an object']);
    r = run(Buffer.concat([header(1), Buffer.from('5')])); assert.deepStrictEqual(r.v, ['a message that is not an object']);
    assert.deepStrictEqual(r.got, [], 'nothing after a violation is delivered');
    // exactly at the limit is fine, one byte more is not
    const msg = (size) => { const base = JSON.stringify({ v: 1, t: 'x', d: '' }).length; return { v: 1, t: 'x', d: 'a'.repeat(size - base) }; };
    const ok = []; const reader = P.createFrameReader({ maxFrame: 1000, onMessage: (m) => ok.push(m), onViolation: () => assert.fail('no violation') });
    reader.push(P.encodeFrame(msg(1000), 1000));
    assert.strictEqual(ok.length, 1);
    assert.throws(() => P.encodeFrame(msg(1001), 1000), (e) => e.code === 'FRAME_TOO_LARGE');
});

test('frames: a flood of random bytes never throws and never makes the reader hold more than one frame plus one chunk (fuzz, 2000 streams)', () => {
    const rand = rng(2);
    for (let n = 0; n < 2000; n++) {
        const max = 4096;
        let violations = 0; let messages = 0;
        const reader = P.createFrameReader({ maxFrame: max, onMessage: () => { messages++; }, onViolation: () => { violations++; } });
        const chunks = 1 + Math.floor(rand() * 6);
        for (let c = 0; c < chunks; c++) {
            const chunk = Buffer.alloc(Math.floor(rand() * 3000));
            for (let i = 0; i < chunk.length; i++) chunk[i] = rand() < 0.3 ? 0 : Math.floor(rand() * 256);
            reader.push(chunk);
            assert.ok(reader.buffered() <= max + 4 + 3000, 'buffered ' + reader.buffered());
        }
        assert.ok(violations <= 1, 'one violation at most');
    }
});

test('a 3 GB frame header followed by endless data is stopped at the header: nothing is accumulated', () => {
    const header = Buffer.alloc(4); header.writeUInt32BE(3 * 1024 * 1024 * 1024 - 1);
    let violated = 0;
    const reader = P.createFrameReader({ onMessage: () => assert.fail(), onViolation: () => { violated++; } });
    reader.push(header);
    for (let i = 0; i < 50; i++) reader.push(Buffer.alloc(65536, 1));
    assert.strictEqual(violated, 1);
    assert.strictEqual(reader.buffered(), 0);
});

const VALID_FROM_MODULE = [
    { v: 1, t: 'ready' }, { v: 1, t: 'init-error', message: 'x' }, { v: 1, t: 'log', level: 'warn', text: 'hello' },
    { v: 1, t: 'cap', id: 7, name: 'farmRead.list', args: [] }, { v: 1, t: 'cap', id: 8, name: 'network.request', args: ['news.app', { appid: 440, count: 3 }] },
    { v: 1, t: 'res', id: 3, ok: true, value: { a: [1, 2, { b: null }] } }, { v: 1, t: 'res', id: 3, ok: true }, { v: 1, t: 'res', id: 4, ok: false, error: { message: 'nope', status: 404 } }
];
const VALID_FROM_HOST = [
    { v: 1, t: 'init', entry: '/x/server.js', options: { a: 1 }, caps: ['farmRead'], moduleData: null }, { v: 1, t: 'init', entry: '/x/server.js', options: {}, caps: [], moduleData: '/d' },
    { v: 1, t: 'req', id: 1, method: 'GET', route: 'state', body: null }, { v: 1, t: 'req', id: 2, method: 'POST', route: 'x', body: { a: [1] } },
    { v: 1, t: 'cap-res', id: 5, ok: true, value: [1] }, { v: 1, t: 'cap-res', id: 5, ok: false, error: { message: 'm', status: 403, code: 'X', retryAt: 5 } },
    { v: 1, t: 'cancel', id: 9 }, { v: 1, t: 'stop' }
];

test('schemas: every valid message passes; wrong version, unknown type, missing or extra keys, wrong types and out-of-range ids do not', () => {
    for (const m of VALID_FROM_MODULE) assert.strictEqual(P.validateFromModule(m), null, JSON.stringify(m));
    for (const m of VALID_FROM_HOST) assert.strictEqual(P.validateFromHost(m), null, JSON.stringify(m));
    const bad = (fn, list) => list.forEach((m) => assert.notStrictEqual(fn(m), null, JSON.stringify(m)));
    bad(P.validateFromModule, [
        { t: 'ready' }, { v: 2, t: 'ready' }, { v: '1', t: 'ready' }, { v: 1, t: 'nope' }, { v: 1 }, { v: 1, t: 5 }, { v: 1, t: 'ready', extra: 1 },
        { v: 1, t: 'log', level: 'error', text: 'x' }, { v: 1, t: 'log', level: 'info', text: 'x'.repeat(501) }, { v: 1, t: 'log', level: 'info' },
        { v: 1, t: 'cap', id: 0, name: 'a.b', args: [] }, { v: 1, t: 'cap', id: -1, name: 'a.b', args: [] }, { v: 1, t: 'cap', id: 1.5, name: 'a.b', args: [] }, { v: 1, t: 'cap', id: 2 ** 31, name: 'a.b', args: [] },
        { v: 1, t: 'cap', id: 1, name: '', args: [] }, { v: 1, t: 'cap', id: 1, name: 'x'.repeat(65), args: [] }, { v: 1, t: 'cap', id: 1, name: 5, args: [] }, { v: 1, t: 'cap', id: 1, name: 'a', args: {} }, { v: 1, t: 'cap', id: 1, name: 'a', args: new Array(17).fill(1) },
        { v: 1, t: 'cap', id: 1, name: 'a', args: [], more: 1 }, { v: 1, t: 'res', id: 1, ok: 'yes' }, { v: 1, t: 'res', id: 1, ok: false }, { v: 1, t: 'res', id: 1, ok: false, error: 'x' },
        { v: 1, t: 'res', id: 1, ok: false, error: { message: 'm', status: 99 } }, { v: 1, t: 'res', id: 1, ok: false, error: { message: 'm', status: 600 } }, { v: 1, t: 'res', id: 1, ok: false, error: { message: 'm', extra: 1 } },
        { v: 1, t: 'res', id: 1, ok: true, error: { message: 'm' } }, { v: 1, t: 'init-error' }, null, 5, 'x', [], undefined
    ]);
    bad(P.validateFromHost, [
        { v: 1, t: 'init', entry: '', options: {}, caps: [], moduleData: null }, { v: 1, t: 'init', entry: '/x', options: [], caps: [], moduleData: null }, { v: 1, t: 'init', entry: '/x', options: {}, caps: new Array(17).fill('a'), moduleData: null },
        { v: 1, t: 'init', entry: '/x', options: {}, caps: [5], moduleData: null }, { v: 1, t: 'init', entry: '/x', options: {}, caps: [] }, { v: 1, t: 'req', id: 0, method: 'GET', route: 'x', body: null },
        { v: 1, t: 'req', id: 1, method: '', route: 'x', body: null }, { v: 1, t: 'req', id: 1, method: 'GET', route: 'x'.repeat(201), body: null }, { v: 1, t: 'req', id: 1, method: 'GET', body: null },
        { v: 1, t: 'cancel' }, { v: 1, t: 'cancel', id: 'a' }, { v: 1, t: 'stop', x: 1 }, { v: 1, t: 'cap-res', id: 1, ok: true, extra: 1 }, { v: 3, t: 'stop' }
    ]);
});

test('JSON limits: depth, number of values, text length, list length, key count and "__proto__" are checked; a 200000-deep value does not overflow the stack', () => {
    assert.strictEqual(P.checkJson({ a: [1, 'x', null, true, { b: 2 }] }), null);
    let deep = []; for (let i = 0; i < 200000; i++) deep = [deep];
    assert.strictEqual(P.checkJson(deep), 'nested too deeply');
    let ok = 1; for (let i = 0; i < 11; i++) ok = [ok];
    assert.strictEqual(P.checkJson(ok), null);
    assert.strictEqual(P.checkJson([ok]), 'nested too deeply');
    assert.ok(P.checkJson('x'.repeat(262145)));
    assert.ok(P.checkJson(new Array(5001).fill(0)));
    const many = {}; for (let i = 0; i < 501; i++) many['k' + i] = 1; assert.ok(P.checkJson(many));
    assert.ok(P.checkJson(JSON.parse('{"__proto__": {"x": 1}}')), 'an own __proto__ key is refused');
    assert.ok(P.checkJson({ ['k'.repeat(101)]: 1 }));
    assert.ok(P.checkJson(new Array(5000).fill([1, 2, 3, 4])), 'too many values in total');
    for (const bad of [undefined, () => 1, Symbol('x'), 10n, NaN, Infinity]) assert.ok(P.checkJson(bad), String(typeof bad));
});

test('schemas: fuzz. 20000 mutated messages in both directions never throw; the validators answer null or a fixed text', () => {
    const rand = rng(3);
    const mutate = (m) => {
        const o = JSON.parse(JSON.stringify(m));
        const keys = Object.keys(o);
        switch (Math.floor(rand() * 6)) {
            case 0: delete o[keys[Math.floor(rand() * keys.length)]]; break;
            case 1: o['x' + Math.floor(rand() * 9)] = randomJson(rand); break;
            case 2: o[keys[Math.floor(rand() * keys.length)]] = randomJson(rand); break;
            case 3: o[keys[Math.floor(rand() * keys.length)]] = [0, -1, 1e308, 2 ** 31, 2 ** 53, 'x'.repeat(70000), {}, [], null][Math.floor(rand() * 9)]; break;
            case 4: o.t = ['ready', 'cap', 'res', 'req', 'init', 'stop', 'cancel', 'log', 'cap-res', '__proto__', 'constructor', ''][Math.floor(rand() * 12)]; break;
            default: o.v = [1, 2, 0, '1', null][Math.floor(rand() * 5)];
        }
        return o;
    };
    let accepted = 0;
    for (let n = 0; n < 20000; n++) {
        const fromModule = rand() < 0.5;
        const list = fromModule ? VALID_FROM_MODULE : VALID_FROM_HOST;
        const fn = fromModule ? P.validateFromModule : P.validateFromHost;
        const r = fn(mutate(list[Math.floor(rand() * list.length)]));
        assert.ok(r === null || typeof r === 'string');
        if (r === null) accepted++;
    }
    assert.ok(accepted > 0 && accepted < 20000);
    for (const junk of [null, undefined, 0, 'x', [], [1], () => 1, Symbol('s')]) { assert.strictEqual(typeof P.validateFromModule(junk), 'string'); assert.strictEqual(typeof P.validateFromHost(junk), 'string'); }
});

test('rate limiter: a fixed window per key', () => {
    let t = 0;
    const allow = P.createRateLimiter({ limit: 3, windowMs: 1000, now: () => t });
    assert.deepStrictEqual([1, 2, 3, 4, 5].map(() => allow('a')), [true, true, true, false, false]);
    assert.strictEqual(allow('b'), true, 'another key has its own count');
    t = 1000; assert.strictEqual(allow('a'), true, 'a new window');
});

// ---- the real thing: a hostile module in its own process, speaking the raw protocol ----
const RAW = `'use strict';
const fs = require('fs');
const frame = (m) => { const p = Buffer.from(JSON.stringify(Object.assign({ v: 1 }, m))); const h = Buffer.alloc(4); h.writeUInt32BE(p.length); return Buffer.concat([h, p]); };
const writeAll = (buf) => { let off = 0; while (off < buf.length) { try { off += fs.writeSync(1, buf, off); } catch (e) { if (e.code !== 'EAGAIN') throw e; } } };
const raw = (m) => writeAll(frame(m));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let active = 0; let peak = 0;
exports.create = () => ({ async handle({ route, body }) {
  switch (route) {
    case 'pid': return process.pid;
    case 'ok': return { ok: true, body };
    case 'bigheader': { const h = Buffer.alloc(4); h.writeUInt32BE(0x7fffffff); writeAll(h); await sleep(5000); return null; }
    case 'garbage': writeAll(Buffer.from('\\u0000\\u0001 this is not a frame at all, just text that looks like a huge length')); await sleep(5000); return null;
    case 'notjson': { const p = Buffer.from('{nope'); const h = Buffer.alloc(4); h.writeUInt32BE(p.length); writeAll(Buffer.concat([h, p])); await sleep(5000); return null; }
    case 'badtype': raw({ t: 'selfdestruct' }); await sleep(5000); return null;
    case 'badversion': writeAll((() => { const p = Buffer.from(JSON.stringify({ v: 9, t: 'ready' })); const h = Buffer.alloc(4); h.writeUInt32BE(p.length); return Buffer.concat([h, p]); })()); await sleep(5000); return null;
    case 'oldid': raw({ t: 'cap', id: 50, name: 'farmRead.list', args: [] }); await sleep(100); raw({ t: 'cap', id: 49, name: 'farmRead.list', args: [] }); await sleep(5000); return null;
    case 'sameid': raw({ t: 'cap', id: 60, name: 'farmRead.list', args: [] }); raw({ t: 'cap', id: 60, name: 'farmRead.list', args: [] }); await sleep(5000); return null;
    case 'unknownres': raw({ t: 'res', id: 123456, ok: true, value: 1 }); await sleep(5000); return null;
    case 'flood': { const one = frame({ t: 'log', level: 'info', text: 'x' }); writeAll(Buffer.concat(new Array(3200).fill(one))); await sleep(5000); return null; }
    case 'secret': raw({ t: 'cap', id: 70, name: 'SECRET-NAME-' + 'z'.repeat(20), args: ['SECRET-ARGUMENT'] }); await sleep(300); raw({ t: 'cap', id: 71, name: 'twofa.code', args: ['SECRET-LOGIN'] }); await sleep(300); return 'done';
    case 'slow': await sleep(body.ms); return 'late';
    case 'concurrency': { active++; peak = Math.max(peak, active); await sleep(150); active--; return peak; }
    case 'hugeresult': return 'x'.repeat(2 * 1024 * 1024);
    case 'cycle': { const a = {}; a.a = a; return a; }
    case 'undef': return { a: undefined, b: new Date(0), c: [undefined] };
    case 'console': console.log('stray output from a module'); process.stdout.write('more\\n'); return 'ok';
    case 'floodcalls': { raw({ t: 'cap', id: 100, name: 'farmRead.list', args: [] }); const out = []; for (let i = 101; i < 125; i++) raw({ t: 'cap', id: i, name: 'slow.thing', args: [] }); await sleep(500); return 'sent'; }
    default: return null;
  }
}, stop() {} });
`;

let seq = 0;
function start(over = {}) {
    const dir = path.join(root, 'm' + (seq++)); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'server.js'), over.code || RAW);
    const lines = [];
    const host = startModule(Object.assign({ id: 'ipc-probe', dir, entryFile: 'server.js', provider: testProvider(), community: false, dataRoot: dir, grants: ['farmRead'], caps: { farmRead: { list: () => [] } }, log: { info: (t) => lines.push('I ' + t), warn: (t) => lines.push('W ' + t) } }, over.opts || {}));
    return { host, lines, call: (route, body) => host.handle({ method: 'POST', route, body: body === undefined ? null : body }) };
}

test('a module that breaks the protocol is stopped at once: oversized frame, garbage, bad JSON, unknown type, wrong version, repeated or old ids, an answer to nothing. The reason is a fixed text, and the next request starts it again', async () => {
    for (const [route, reason] of [['bigheader', /frame larger than the limit/], ['garbage', /never completed/], ['notjson', /not JSON/], ['badtype', /unknown message type/], ['badversion', /protocol version/], ['oldid', /repeated or old call id/], ['sameid', /repeated or old call id/], ['unknownres', /request that does not exist/]]) {
        const m = start({ opts: { frameTimeoutMs: 300 } });
        try {
            const pid1 = await m.call('pid');
            await assert.rejects(() => m.call(route), (e) => e.status === 503 && /stopped/.test(e.message), route);
            assert.ok(m.lines.some((l) => /protocol violation/.test(l) && reason.test(l)), route + ': ' + m.lines.join(' | '));
            const next = await m.call('pid');
            assert.notStrictEqual(next, pid1, 'a new process after ' + route);
            assert.strictEqual((await m.call('ok', { fine: 1 })).ok, true, 'and it works again');
        } finally { m.host.stop(); }
    }
});

test('a module that keeps breaking the rules is not restarted again and again (5 starts in 10 minutes)', async () => {
    const m = start();
    try {
        let last = null;
        for (let i = 0; i < 7; i++) { try { await m.call('bigheader'); } catch (e) { last = e; } }
        assert.match(last.message, /keeps stopping/);
        assert.strictEqual(last.status, 503);
    } finally { m.host.stop(); }
});

test('a flood of messages (3200 in a moment) is a violation; capability calls above the limit at once are answered with 429, not a stop', async () => {
    const m = start();
    try {
        await assert.rejects(() => m.call('flood'), (e) => e.status === 503);
        assert.ok(m.lines.some((l) => /too many messages/.test(l)));
        const slowCaps = { farmRead: { list: () => new Promise((r) => setTimeout(() => r([]), 400)) }, slow: { thing: () => new Promise((r) => setTimeout(() => r(1), 400)) } };
        const n = start({ opts: { caps: slowCaps } });
        try {
            assert.strictEqual(await n.call('floodcalls'), 'sent');
            assert.ok(n.lines.some((l) => /answered 429 \(too many at once\)/.test(l)) || n.lines.some((l) => /answered 404/.test(l)), 'calls above the limit never reach the capability');
            assert.ok(!n.lines.some((l) => /protocol violation/.test(l)), 'a burst of valid calls is not a violation');
        } finally { n.host.stop(); }
    } finally { m.host.stop(); }
});

test('queue and time limits: at most 4 requests run in the module, 32 are held, the 33rd gets 429; a request that times out is cancelled and its late answer is dropped without stopping the module', async () => {
    assert.strictEqual(LIMITS.parallel, 4); assert.strictEqual(LIMITS.pending, 32);
    const m = start({ opts: { requestTimeoutMs: 20000 } });
    try {
        const calls = Array.from({ length: 32 }, () => m.call('concurrency'));
        await assert.rejects(() => m.call('ok'), (e) => e.status === 429);
        const peaks = await Promise.all(calls);
        assert.ok(Math.max(...peaks) <= 4, 'the module never ran more than 4 at once (peak ' + Math.max(...peaks) + ')');
        assert.ok(Math.max(...peaks) >= 2, 'but did run some in parallel');
    } finally { m.host.stop(); }
    const t = start({ opts: { requestTimeoutMs: 150 } });
    try {
        const pid = await t.call('pid');
        await assert.rejects(() => t.call('slow', { ms: 400 }), (e) => e.status === 504);
        await new Promise((r) => setTimeout(r, 600)); // the late answer arrives (or was dropped by the cancel) now
        assert.strictEqual(await t.call('pid'), pid, 'the same process: a late answer is not a violation');
        assert.ok(!t.lines.some((l) => /protocol violation/.test(l)));
    } finally { t.host.stop(); }
});

test('what the module returns: a 2 MB answer is refused (502) and the module lives on; undefined, dates and cycles are handled as JSON; console output is a log line, not a broken channel', async () => {
    const m = start();
    try {
        const pid = await m.call('pid');
        await assert.rejects(() => m.call('hugeresult'), (e) => e.status === 502 && /too (large|long)/.test(e.message));
        await assert.rejects(() => m.call('cycle'), (e) => e.status !== undefined || /circular|JSON/i.test(e.message));
        assert.deepStrictEqual(await m.call('undef'), { b: '1970-01-01T00:00:00.000Z', c: [null] });
        m.lines.length = 0;
        assert.strictEqual(await m.call('console'), 'ok');
        assert.ok(m.lines.some((l) => /stray output from a module/.test(l)) && m.lines.some((l) => /more/.test(l)));
        assert.strictEqual(await m.call('pid'), pid, 'one process through all of it');
    } finally { m.host.stop(); }
});

test('requests the panel could send are checked before they reach the module: deep bodies, long routes and odd methods are refused (400)', async () => {
    const m = start();
    try {
        let deep = 1; for (let i = 0; i < 30; i++) deep = [deep];
        await assert.rejects(() => m.call('ok', deep), (e) => e.status === 400);
        await assert.rejects(() => m.host.handle({ method: 'GET', route: 'x'.repeat(201), body: null }), (e) => e.status === 400);
        await assert.rejects(() => m.host.handle({ method: '', route: 'x', body: null }), (e) => e.status === 400);
        await assert.rejects(() => m.host.handle({ method: 'GET', route: 5, body: null }), (e) => e.status === 400);
        assert.strictEqual((await m.call('ok', { a: [1, { b: 2 }] })).ok, true);
    } finally { m.host.stop(); }
});

test('logs hold only names, status and time: never the arguments, the secret text of a bad capability name or the answers', async () => {
    const m = start({ opts: { caps: { farmRead: { list: () => [] }, twofa: { code: () => 'SECRET-TOKEN-VALUE' } }, grants: ['farmRead'] } });
    try {
        assert.strictEqual(await m.call('secret'), 'done');
        const all = m.lines.join('\n');
        assert.ok(!/SECRET/.test(all), all);
        assert.match(all, /capability \(invalid name\) answered 404|capability .* answered 404/);
        assert.match(all, /capability twofa\.code answered 403/);
    } finally { m.host.stop(); }
});

test('one module breaking the protocol does not touch another module, and stop() ends a module in a controlled way', async () => {
    const bad = start(); const good = start();
    try {
        const goodPid = await good.call('pid');
        await assert.rejects(() => bad.call('bigheader'), (e) => e.status === 503);
        assert.strictEqual(await good.call('pid'), goodPid);
    } finally { bad.host.stop(); good.host.stop(); }
    const s = start();
    await s.call('pid');
    s.host.stop();
    await assert.rejects(() => s.call('pid'), (e) => e.status === 503);
});
