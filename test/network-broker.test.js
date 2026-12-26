/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const { isPublicAddress, resolvePublic } = require('../src/network-guard');
const { CATALOG, createBroker, makeHttpsTransport, buildQuery, describe } = require('../src/network-broker');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-broker-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const HOSTILE = ['127.0.0.1', '127.255.255.254', '0.0.0.0', '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.0.1', '192.168.255.255',
    '169.254.169.254', '169.254.0.1', '100.64.0.1', '100.127.255.255', '192.0.0.1', '192.0.2.1', '198.18.0.1', '198.51.100.1', '203.0.113.1', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'febf::1', 'fc00::1', 'fd00::1', 'fdff::1', 'ff02::1', 'ff0e::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', '::ffff:8.8.8.8', '::127.0.0.1',
    '64:ff9b::7f00:1', '64:ff9b::a00:1', '64:ff9b:1::1', '2002:7f00:1::', '2002:a00:1::', '2001:db8::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', 'fe80::1%eth0',
    '010.0.0.1', '1.2.3', '1.2.3.4.5', '256.1.1.1', 'localhost', 'example.com', '', '  8.8.8.8', '8.8.8.8 '];
const PUBLIC = ['8.8.8.8', '1.1.1.1', '23.45.67.89', '172.15.255.255', '172.32.0.1', '100.63.255.255', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450:4001:81b::200e'];

test('address check: loopback, private, link-local, metadata, multicast, wrapped IPv4 (mapped, NAT64, 6to4, Teredo) and junk are all refused; public ones pass', () => {
    for (const a of HOSTILE) assert.strictEqual(isPublicAddress(a), false, JSON.stringify(a));
    for (const a of PUBLIC) assert.strictEqual(isPublicAddress(a), true, a);
    for (const v of [null, undefined, 5, {}, [], true]) assert.strictEqual(isPublicAddress(v), false);
});

test('name resolution: ONE non-public answer refuses the whole name; empty, failing and non-name hosts are refused', async () => {
    assert.deepStrictEqual(await resolvePublic('api.steampowered.com', async () => [{ address: '8.8.8.8', family: 4 }, { address: '2606:4700:4700::1111', family: 6 }]), ['8.8.8.8', '2606:4700:4700::1111']);
    await assert.rejects(() => resolvePublic('api.steampowered.com', async () => [{ address: '8.8.8.8' }, { address: '10.0.0.5' }]), (e) => e.code === 'ADDRESS_NOT_ALLOWED');
    await assert.rejects(() => resolvePublic('api.steampowered.com', async () => [{ address: '::ffff:127.0.0.1' }]), (e) => e.code === 'ADDRESS_NOT_ALLOWED');
    await assert.rejects(() => resolvePublic('api.steampowered.com', async () => []), (e) => e.code === 'DNS');
    await assert.rejects(() => resolvePublic('api.steampowered.com', async () => { throw new Error('boom'); }), (e) => e.code === 'DNS');
    for (const host of ['127.0.0.1', '::1', 'localhost', '10.0.0.1', 'a b.com', '', 'steam..com', '-a.com', undefined]) {
        await assert.rejects(() => resolvePublic(host, async () => [{ address: '8.8.8.8' }]), (e) => e.code === 'HOST_NOT_ALLOWED', String(host));
    }
});

const OK_BODY = {
    'news.app': '{"appnews":{"appid":440,"newsitems":[]}}',
    'store.search': '{"total":0,"items":[]}',
    'store.details': '{"10":{"success":false}}',
    'store.reviews': '{"success":1,"query_summary":{"num_reviews":0},"reviews":[]}',
    'market.priceoverview': '{"success":true,"lowest_price":"$1.00"}'
};
const PARAMS = {
    'news.app': { appid: 440, count: 3 },
    'store.search': { term: 'portal', cc: 'us', l: 'english' },
    'store.details': { appids: 10, cc: 'us', l: 'english' },
    'store.reviews': { appid: 440, language: 'english', filter: 'recent', num_per_page: 5 },
    'market.priceoverview': { appid: 753, currency: 1, market_hash_name: '440-Card' }
};

function rig(over = {}) {
    const calls = [];
    let clock = 1700000000000;
    const broker = createBroker({
        lookup: over.lookup || (async () => [{ address: '8.8.8.8', family: 4 }]),
        transport: over.transport || (async (req) => { calls.push(req); return { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' }, body: Buffer.from(over.body || OK_BODY[req.path.split('?')[0].includes('GetNews') ? 'news.app' : 'x'] || '{"appnews":{}}') }; }),
        now: () => clock, sleep: async (ms) => { clock += ms; }, log: over.log || null
    });
    return { broker, calls, clock: () => clock, advance: (ms) => { clock += ms; } };
}
const ask = (r, endpoint, params, allowed) => r.broker.request({ moduleId: 'm', endpoint, params, allowed: allowed || [endpoint] });

test('every catalog endpoint: HTTPS, port 443 only (the transport has no port to give), fixed host and path, no redirects, strict limits', async () => {
    for (const [id, def] of Object.entries(CATALOG)) {
        assert.match(def.host, /^[a-z0-9.-]+\.[a-z]+$/, id);
        assert.ok(def.path.startsWith('/') && !def.path.includes('?'), id);
        assert.strictEqual(def.method, 'GET', id);
        assert.ok(def.maxBytes <= 1024 * 1024 && def.timeoutMs <= 10000 && def.minGapMs >= 1500, id);
        const r = rig({ transport: async (req) => ({ status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(OK_BODY[id]) }) });
        const out = await ask(r, id, PARAMS[id]);
        assert.strictEqual(out.status, 200, id);
        assert.strictEqual(out.body, OK_BODY[id]);
        assert.ok(describe(id, PARAMS[id]).startsWith('https://' + def.host + def.path.replace(/\{(\w+)\}/g, (m, n) => String(PARAMS[id][n])) + '?'), id);
    }
});

test('a path parameter is filled only from a validated whole number: no slash, dot or text can reach the path', async () => {
    const r = rig({ body: OK_BODY['store.reviews'] });
    await ask(r, 'store.reviews', PARAMS['store.reviews']);
    assert.strictEqual(r.calls[0].path, '/appreviews/440?language=english&filter=recent&num_per_page=5&json=1&review_type=all&purchase_type=all');
    for (const bad of ['440/../x', '4 40', '-1', '1e3', '440?x=1', 0, 2147483648, 1.5]) await assert.rejects(() => ask(rig({ body: OK_BODY['store.reviews'] }), 'store.reviews', Object.assign({}, PARAMS['store.reviews'], { appid: bad })), (e) => e.code === 'BAD_PARAMS', String(bad));
});

test('what the transport is handed: the checked address, the catalog host, the built path and three fixed headers (no cookie, no authorization, nothing from the module)', async () => {
    const r = rig({ body: OK_BODY['news.app'] });
    await ask(r, 'news.app', { appid: 440, count: 3 });
    assert.strictEqual(r.calls.length, 1);
    const c = r.calls[0];
    assert.strictEqual(c.ip, '8.8.8.8');
    assert.strictEqual(c.host, 'api.steampowered.com');
    assert.strictEqual(c.path, '/ISteamNews/GetNewsForApp/v2/?appid=440&count=3&maxlength=600&format=json');
    assert.deepStrictEqual(Object.keys(c.headers).sort(), ['Accept', 'Accept-Encoding', 'User-Agent']);
    assert.strictEqual(c.headers['Accept-Encoding'], 'identity');
});

test('hostile name resolution: loopback, ::1, private IPv4, link-local IPv6, metadata, mapped and NAT64 answers never reach the transport', async () => {
    for (const address of ['127.0.0.1', '::1', '10.1.2.3', '192.168.1.5', '172.16.9.9', '169.254.169.254', 'fe80::1', 'fc00::5', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '0.0.0.0']) {
        const r = rig({ lookup: async () => [{ address, family: address.includes(':') ? 6 : 4 }] });
        await assert.rejects(() => ask(r, 'store.details', PARAMS['store.details']), (e) => e.code === 'ADDRESS_NOT_ALLOWED' && e.status === 403, address);
        assert.strictEqual(r.calls.length, 0, 'nothing was sent to ' + address);
    }
});

test('DNS rebinding: a name that answers public once and private the next time is checked again on every request, and a mixed answer is refused', async () => {
    let n = 0;
    const r = rig({ body: OK_BODY['store.details'], lookup: async () => [{ address: ++n === 1 ? '8.8.8.8' : '127.0.0.1', family: 4 }], transport: async (req) => { r.calls.push(req); return { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(OK_BODY['store.details']) }; } });
    await ask(r, 'store.details', PARAMS['store.details']);
    r.advance(31 * 60000); // past the cache time of this endpoint: a real request again, so the name is looked up again
    await assert.rejects(() => ask(r, 'store.details', PARAMS['store.details']), (e) => e.code === 'ADDRESS_NOT_ALLOWED');
    assert.strictEqual(r.calls.length, 1);
    const mixed = rig({ lookup: async () => [{ address: '8.8.8.8' }, { address: '192.168.0.9' }] });
    await assert.rejects(() => ask(mixed, 'store.details', PARAMS['store.details']), (e) => e.code === 'ADDRESS_NOT_ALLOWED');
    assert.strictEqual(mixed.calls.length, 0);
});

test('redirects are refused, also to a private address (never followed, never re-sent)', async () => {
    for (const location of ['https://store.steampowered.com/other', 'http://127.0.0.1/x', 'https://10.0.0.1/', '/x']) {
        const r = rig({ transport: async (req) => { r.calls.push(req); return { status: 302, headers: { location }, body: Buffer.alloc(0) }; } });
        await assert.rejects(() => ask(r, 'store.search', PARAMS['store.search']), (e) => e.code === 'REDIRECT_REFUSED', location);
        assert.strictEqual(r.calls.length, 1, 'one request, no second hop');
    }
});

test('a module can name only declared catalog endpoints and plain parameters: no address, port, header, proxy or extra key gets through', async () => {
    const r = rig();
    await assert.rejects(() => ask(r, 'https://evil.example/x', {}, ['https://evil.example/x']), (e) => e.status === 404 && e.code === 'UNKNOWN_ENDPOINT');
    for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '', null, 5]) await assert.rejects(() => ask(r, name, {}, [name]), (e) => e.code === 'UNKNOWN_ENDPOINT', String(name));
    await assert.rejects(() => ask(r, 'news.app', PARAMS['news.app'], ['store.search']), (e) => e.status === 403 && e.code === 'ENDPOINT_NOT_DECLARED');
    await assert.rejects(() => ask(r, 'news.app', PARAMS['news.app'], []), (e) => e.code === 'ENDPOINT_NOT_DECLARED');
    await assert.rejects(() => r.broker.request({ moduleId: 'm', endpoint: 'news.app', params: PARAMS['news.app'], allowed: null }), (e) => e.code === 'ENDPOINT_NOT_DECLARED');
    const bad = [
        { appid: 440, count: 3, headers: { Cookie: 'a=b' } }, { appid: 440, count: 3, Cookie: 'x' }, { appid: 440, count: 3, Authorization: 'Bearer x' }, { appid: 440, count: 3, host: 'evil.example' },
        { appid: 440, count: 3, port: 8080 }, { appid: 440, count: 3, proxy: 'http://x' }, { appid: 440, count: 3, url: 'https://evil.example' }, { appid: 440, count: 3, maxlength: 99999 },
        { appid: 440, count: 3, __proto__x: 1 }, { appid: 440 }, { count: 3 }, {}, { appid: 0, count: 3 }, { appid: -1, count: 3 }, { appid: 1.5, count: 3 }, { appid: '1e3', count: 3 }, { appid: 2147483648, count: 3 },
        { appid: 440, count: 0 }, { appid: 440, count: 51 }, { appid: [440], count: 3 }, { appid: { a: 1 }, count: 3 }, { appid: null, count: 3 }, { appid: 440, count: NaN }, null, 'x', [], 5
    ];
    for (const p of bad) await assert.rejects(() => ask(r, 'news.app', p), (e) => e.code === 'BAD_PARAMS' && e.status === 400, JSON.stringify(p));
    for (const p of [{ term: 'portal', cc: 'xx', l: 'english' }, { term: 'portal', cc: 'us', l: 'klingon' }, { term: '', cc: 'us', l: 'english' }, { term: 'a'.repeat(81), cc: 'us', l: 'english' }, { term: 'a\nb', cc: 'us', l: 'english' }, { term: 'a‮b', cc: 'us', l: 'english' }, { term: 5, cc: 'us', l: 'english' }]) {
        await assert.rejects(() => ask(r, 'store.search', p), (e) => e.code === 'BAD_PARAMS', JSON.stringify(p));
    }
    assert.strictEqual(r.calls.length, 0, 'nothing refused above reached the network');
    // text is only encoded into the query: it cannot add parameters, change the path or the host
    const text = 'x&cc=pl#/../..?a=b%00';
    const q = buildQuery(CATALOG['store.search'], { term: text, cc: 'us', l: 'english' });
    assert.strictEqual(q, 'term=' + encodeURIComponent(text) + '&cc=us&l=english');
    assert.strictEqual(new URL('https://store.steampowered.com/api/storesearch/?' + q).pathname, '/api/storesearch/');
    assert.strictEqual(new URL('https://store.steampowered.com/api/storesearch/?' + q).searchParams.get('term'), text);
});

test('answers are checked: status, redirect, compression, content type, JSON and the expected shape; the size limit comes from the transport', async () => {
    const mk = (res) => rig({ transport: async () => res });
    const json = { 'content-type': 'application/json' };
    await assert.rejects(() => ask(mk({ status: 500, headers: json, body: Buffer.from('{}') }), 'news.app', PARAMS['news.app']), (e) => e.code === 'HTTP_500');
    await assert.rejects(() => ask(mk({ status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('{"appnews":{}}') }), 'news.app', PARAMS['news.app']), (e) => e.code === 'BAD_FORMAT');
    await assert.rejects(() => ask(mk({ status: 200, headers: Object.assign({ 'content-encoding': 'gzip' }, json), body: Buffer.from('{"appnews":{}}') }), 'news.app', PARAMS['news.app']), (e) => e.code === 'BAD_FORMAT');
    await assert.rejects(() => ask(mk({ status: 200, headers: json, body: Buffer.from('<html>') }), 'news.app', PARAMS['news.app']), (e) => e.code === 'BAD_FORMAT');
    await assert.rejects(() => ask(mk({ status: 200, headers: json, body: Buffer.from('{"other":1}') }), 'news.app', PARAMS['news.app']), (e) => e.code === 'BAD_FORMAT');
    await assert.rejects(() => ask(mk({ status: 200, headers: json, body: Buffer.from('[]') }), 'store.details', PARAMS['store.details']), (e) => e.code === 'BAD_FORMAT');
    await assert.rejects(() => ask(mk({ status: 200, headers: json, body: Buffer.from('{"success":"yes"}') }), 'market.priceoverview', PARAMS['market.priceoverview']), (e) => e.code === 'BAD_FORMAT');
    await assert.rejects(() => ask(rig({ transport: async () => { throw Object.assign(new Error('x'), { code: 'TOO_LARGE', status: 502 }); } }), 'news.app', PARAMS['news.app']), (e) => e.code === 'TOO_LARGE');
});

test('a 429 pauses that module+endpoint (Retry-After honoured, at least a minute) without sending more; other endpoints and modules are not paused', async () => {
    let n = 0;
    const r = rig({ transport: async (req) => { r.calls.push(req); return ++n === 1 ? { status: 429, headers: { 'retry-after': '120' }, body: Buffer.alloc(0) } : { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(OK_BODY['news.app']) }; } });
    const start = r.clock();
    await assert.rejects(() => ask(r, 'news.app', PARAMS['news.app']), (e) => e.code === 'RATE_LIMITED' && e.status === 429 && e.retryAt === start + 120000);
    await assert.rejects(() => ask(r, 'news.app', PARAMS['news.app']), (e) => e.code === 'RATE_LIMITED');
    assert.strictEqual(r.calls.length, 1, 'no second request while paused');
    assert.strictEqual(r.broker.blockedUntil('m', 'news.app'), start + 120000);
    assert.strictEqual(r.broker.blockedUntil('other', 'news.app'), 0);
    assert.strictEqual((await r.broker.request({ moduleId: 'other', endpoint: 'news.app', params: PARAMS['news.app'], allowed: ['news.app'] })).status, 200);
    r.advance(121000);
    assert.strictEqual((await ask(r, 'news.app', PARAMS['news.app'])).status, 200);
});

test('rate and concurrency: one request at a time per module and endpoint, spaced by the endpoint gap, at most four at once overall', async () => {
    let active = 0; let peak = 0; const starts = [];
    let clock = 0;
    const broker = createBroker({
        lookup: async () => [{ address: '8.8.8.8' }], now: () => clock, sleep: async (ms) => { clock += ms; },
        transport: async () => { active++; peak = Math.max(peak, active); starts.push(clock); await new Promise((x) => setImmediate(x)); active--; return { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(OK_BODY['store.details']) }; }
    });
    await Promise.all(Array.from({ length: 5 }, () => broker.request({ moduleId: 'm', endpoint: 'store.details', params: PARAMS['store.details'], allowed: ['store.details'] })));
    assert.strictEqual(peak, 1, 'one at a time for the same module and endpoint');
    for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= CATALOG['store.details'].minGapMs - 1, 'gap ' + (starts[i] - starts[i - 1]));
    active = 0; peak = 0; starts.length = 0;
    await Promise.all(Array.from({ length: 10 }, (_, i) => broker.request({ moduleId: 'mod' + i, endpoint: 'store.details', params: PARAMS['store.details'], allowed: ['store.details'] })));
    assert.ok(peak <= 4, 'peak ' + peak);
});

test('the log gets only the module, the endpoint, the status and the time: never parameters or answers', async () => {
    const lines = [];
    const r = rig({ log: { info: (t) => lines.push(t) }, body: OK_BODY['store.search'], transport: async () => ({ status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(OK_BODY['store.search']) }) });
    await ask(r, 'store.search', { term: 'SECRET-SEARCH-TEXT', cc: 'us', l: 'english' });
    assert.strictEqual(lines.length, 1);
    assert.match(lines[0], /m store\.search status 200/);
    assert.ok(!/SECRET|portal|items/.test(lines[0]));
});

// ---- the real transport against a local HTTPS server (a throw-away certificate made with openssl; skipped, not faked, where openssl is missing) ----
function makeCert(name) {
    const key = path.join(tmp, name + '.key'); const crt = path.join(tmp, name + '.crt');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '2', '-subj', '/CN=' + name, '-addext', 'subjectAltName=DNS:' + name], { stdio: 'ignore' });
    return { key: fs.readFileSync(key), cert: fs.readFileSync(crt) };
}
let haveOpenssl = true;
try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); } catch (e) { haveOpenssl = false; }

test('real transport: connects to the checked address, verifies the certificate for the host NAME, sends the Host header, no cookies, size and time limits, and re-checks the socket address', { skip: haveOpenssl ? false : 'openssl is not installed (NOT RUN)' }, async () => {
    const good = makeCert('api.steampowered.com');
    const seen = [];
    const server = https.createServer(good, (req, res) => {
        seen.push({ host: req.headers.host, cookie: req.headers.cookie, ua: req.headers['user-agent'], url: req.url });
        if (req.url.startsWith('/big')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('x'.repeat(5000)); return; }
        if (req.url.startsWith('/slow')) return;
        res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"appnews":{}}');
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    try {
        const t = makeHttpsTransport({ port, ca: good.cert, isAllowed: () => true });
        const base = { ip: '127.0.0.1', host: 'api.steampowered.com', timeoutMs: 2000, maxBytes: 1000, headers: { 'User-Agent': 'VSA-test' } };
        const ok = await t(Object.assign({ path: '/ok' }, base));
        assert.strictEqual(ok.status, 200);
        assert.strictEqual(ok.body.toString(), '{"appnews":{}}');
        assert.strictEqual(seen[0].host, 'api.steampowered.com', 'the Host header is the catalog name, not the address');
        assert.strictEqual(seen[0].cookie, undefined, 'no cookie is ever sent');
        assert.strictEqual(seen[0].ua, 'VSA-test');
        await assert.rejects(() => t(Object.assign({ path: '/big' }, base)), (e) => e.code === 'TOO_LARGE');
        await assert.rejects(() => t(Object.assign({ path: '/slow' }, base, { timeoutMs: 200 })), (e) => e.code === 'TIMEOUT');
        // the certificate must be valid for the host NAME: another name on the same address fails verification
        await assert.rejects(() => t(Object.assign({ path: '/ok' }, base, { host: 'store.steampowered.com' })), (e) => e.code === 'NETWORK');
        // a certificate for another name (or none we trust) fails
        const other = makeHttpsTransport({ port, ca: makeCert('elsewhere.example').cert, isAllowed: () => true });
        await assert.rejects(() => other(Object.assign({ path: '/ok' }, base)), (e) => e.code === 'NETWORK');
        // with the default address check the socket to 127.0.0.1 is refused even though the certificate is fine
        const strict = makeHttpsTransport({ port, ca: good.cert });
        await assert.rejects(() => strict(Object.assign({ path: '/ok' }, base)), (e) => e.code === 'ADDRESS_NOT_ALLOWED');
    } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
});

test('the broker with the default transport never reaches a local server even when DNS says so (no certificate needed: refused before connecting)', async () => {
    let hit = 0;
    const server = https.createServer(haveOpenssl ? makeCert('api.steampowered.com') : {}, () => { hit++; });
    if (!haveOpenssl) return;
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
        const broker = createBroker({ lookup: async () => [{ address: '127.0.0.1', family: 4 }] });
        await assert.rejects(() => broker.request({ moduleId: 'm', endpoint: 'news.app', params: PARAMS['news.app'], allowed: ['news.app'] }), (e) => e.code === 'ADDRESS_NOT_ALLOWED');
        assert.strictEqual(hit, 0);
    } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
});

test('no bundled module opens a connection itself: no http/https/net/tls/dns/fetch in modules/, only the broker client', () => {
    const root = path.join(__dirname, '..', 'modules');
    const files = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.js$/.test(e.name) && e.name !== 'view.js') files.push(p); } };
    walk(root);
    assert.ok(files.length > 10);
    for (const f of files) {
        const code = fs.readFileSync(f, 'utf8');
        assert.ok(!/require\(\s*['"](node:)?(https?|net|tls|dns|dgram|http2|child_process|worker_threads)(\/promises)?['"]\s*\)/.test(code), path.relative(root, f) + ' opens its own connection');
        assert.ok(!/(^|[^.\w])fetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\.connect\s*\(/.test(code.replace(/\/\/.*$/gm, '').replace(/async\s+fetch\s*\(/g, '')), path.relative(root, f) + ' uses a network API');
    }
});

test('the documentation lists every endpoint of the catalog with its host, reason and what is sent', () => {
    const doc = fs.readFileSync(path.join(__dirname, '..', 'docs', 'NETWORK-BROKER.md'), 'utf8');
    for (const [id, def] of Object.entries(CATALOG)) {
        assert.ok(doc.includes('`' + id + '`'), id + ' is documented');
        assert.ok(doc.includes(def.host + def.path), id + ' host and path');
        assert.ok(doc.includes(def.sends), id + ': what is sent');
    }
});

test('the bundled network modules declare exactly the endpoints they use and ask for nothing else', () => {
    for (const [name, endpoints] of [['card-market-watch', ['market.priceoverview']], ['steam-news-watch', ['news.app']], ['steam-store-explorer', ['store.search', 'store.details']], ['review-pulse', ['store.reviews']], ['deck-linux-explorer', ['store.details']], ['game-hub', ['store.details', 'news.app']]]) {
        const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'modules', name, 'module.json'), 'utf8'));
        assert.deepStrictEqual(m.needs.filter((n) => n !== 'events'), ['network'], name);   // "events" (publish three public event types) is the only other need allowed
        assert.deepStrictEqual(m.network.endpoints, endpoints, name);
        // every endpoint host is declared (steam-news-watch also names store.steampowered.com: a link shown to you, never fetched)
        for (const e of endpoints) assert.ok(m.network.hosts.includes(CATALOG[e].host), name + ' declares ' + CATALOG[e].host);
    }
    for (const name of ['account-diary', 'farm-insights', 'resource-history', 'rotation-presets', 'rotation-intelligence', 'stats-studio', 'badge-planner', 'farm-intelligence', 'dlc-tracker', 'inventory-manager', 'achievement-tracker', 'hosting-advisor', 'workflow-studio', 'game-save-manager', 'game-storage-manager', 'knowledge-base', 'community-game-db', 'reports-studio', 'workshop-watch', 'integration-bridge', 'fleet-manager']) {
        const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'modules', name, 'module.json'), 'utf8'));
        assert.ok(!m.needs.includes('network') && !m.network, name + ' has no network');
    }
});
