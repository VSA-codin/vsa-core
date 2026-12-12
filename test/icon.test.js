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
const http = require('node:http');
const { createWebServer } = require('../src/web/server');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-idle-icon-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 1)]);

function get(port, route, headers = {}) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: route, headers: { Host: '127.0.0.1:' + port, ...headers } }, (res) => {
            const chunks = [];
            res.on('data', (d) => chunks.push(d));
            res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(chunks) }));
        }).on('error', reject);
    });
}

async function panel(iconDir) {
    const p = createWebServer({ controller: { snapshot: () => ({}), logs: () => [] }, token: 'd'.repeat(64), port: 0, iconDir, log: { warn() {} } });
    const addr = await p.listen();
    return { p, port: addr.port };
}

test('/icon serves the built-in mark without a sign-in when no icon file exists', async () => {
    const { p, port } = await panel(path.join(tmp, 'none'));
    try {
        const res = await get(port, '/icon');
        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.type, 'image/svg+xml');
        assert.strictEqual((await get(port, '/icon', { Host: 'evil.example' })).status, 403);
    } finally { await p.close(); }
});

test('/icon serves the person\'s own PNG from the data folder', async () => {
    const dir = path.join(tmp, 'mine');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'icon.png'), png());
    const { p, port } = await panel(dir);
    try {
        const res = await get(port, '/icon');
        assert.strictEqual(res.type, 'image/png');
        assert.deepStrictEqual(res.body, png());
    } finally { await p.close(); }
});

test('/icon ignores a text or script file renamed to .png and files that are too large', async () => {
    const dir = path.join(tmp, 'bad');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'icon.png'), '<svg onload="alert(1)"></svg>'.padEnd(64, ' '));
    fs.writeFileSync(path.join(dir, 'icon.jpg'), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(600 * 1024)]));
    const { p, port } = await panel(dir);
    try {
        const res = await get(port, '/icon');
        assert.strictEqual(res.type, 'image/svg+xml', 'falls back to the built-in mark');
    } finally { await p.close(); }
});

test('the built-in icon is a plain animated SVG: no script, style, link or outside reference', () => {
    const svg = fs.readFileSync(path.join(__dirname, '..', 'src', 'web', 'public', 'icon.svg'), 'utf8');
    assert.ok(svg.includes('<animate '), 'the dot hops');
    assert.ok(svg.includes('repeatCount="indefinite"'));
    assert.ok(!/<script|<style|<foreignObject|<image|<a\s|xlink:href|href=|onload|@import|url\(\s*['"]?https?:/i.test(svg), 'nothing active or external');
    assert.ok(svg.length < 4096);
});
