/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildFrame } = require('../src/web/module-frame');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-frame-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const NONCE = 'AbCdEfGhIjKlMnOpQrStUv';
const PUBLIC = path.join(__dirname, '..', 'src', 'web', 'public');
const view = (text) => { const f = path.join(tmp, 'v' + Math.random().toString(36).slice(2) + '.js'); fs.writeFileSync(f, text); return f; };
const b64 = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('base64');

test('the frame policy allows exactly the inline blocks of the document, by hash, and nothing else', () => {
    const { html, csp } = buildFrame({ id: 'demo', nonce: NONCE, viewFile: view('window.vsaCore.registerModule({ id: "demo", render() {} });') });
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
    assert.strictEqual(scripts.length, 3);
    assert.strictEqual(styles.length, 1);
    for (const s of scripts) assert.ok(csp.includes("'sha256-" + b64(s) + "'"), 'script hash is in the policy');
    assert.ok(csp.includes("style-src 'sha256-" + b64(styles[0]) + "'"));
    for (const part of ["default-src 'none'", "connect-src 'none'", "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'", 'img-src data:']) assert.ok(csp.includes(part), part);
    assert.ok(!/unsafe-inline|unsafe-eval|'self'\s*;?.*script-src/.test(csp.replace("frame-ancestors 'self'", '')), 'no unsafe sources');
    assert.match(html, /<meta name="vsa-frame" content="demo\|AbCdEfGhIjKlMnOpQrStUv">/);
});

test('a view script cannot close its own block or smuggle markup into the document', () => {
    const { html } = buildFrame({ id: 'demo', nonce: NONCE, viewFile: view('var a = "</script><img src=x onerror=alert(1)>"; var b = "</style>";') });
    assert.strictEqual((html.match(/<script>/g) || []).length, 3);
    assert.strictEqual((html.match(/<\/script>/g) || []).length, 3);
    assert.ok(!/<\/script><img/i.test(html), 'the closing tag inside the text is escaped');
});

test('bad ids, bad nonces and oversized views are refused', () => {
    const ok = view('//');
    for (const id of ['', 'A', '../x', 'x y', 'a"b', 'a'.repeat(40)]) assert.throws(() => buildFrame({ id, nonce: NONCE, viewFile: ok }), /id/);
    for (const nonce of [undefined, '', 'short', 'x'.repeat(65), 'has space padding1', '"><script>']) assert.throws(() => buildFrame({ id: 'demo', nonce, viewFile: ok }), /nonce/);
    assert.throws(() => buildFrame({ id: 'demo', nonce: NONCE, viewFile: view('a'.repeat(600 * 1024)) }), /too large/);
});

test('the panel page no longer loads module scripts and does not give modules its own page', () => {
    const app = fs.readFileSync(path.join(PUBLIC, 'app.js'), 'utf8');
    assert.ok(!/view\.js/.test(app), 'no script injection');
    assert.ok(!/window\.vsaCore/.test(app), 'no shared registration object on the panel page');
    assert.match(app, /setAttribute\('sandbox', 'allow-scripts'\)/);
    assert.ok(!/allow-same-origin|allow-top-navigation|allow-popups|allow-modals|allow-forms/.test(app.replace(/\/\/.*$/gm, '')), 'no extra sandbox permissions');
    assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'web', 'server.js'), 'utf8'), /"frame-src 'self'"/);
});

test('the in-frame kit never touches the network, storage, cookies or the parent page', () => {
    const kit = fs.readFileSync(path.join(PUBLIC, 'module-kit.js'), 'utf8').replace(/\/\/.*$/gm, '');
    for (const bad of [/\bfetch\s*\(/, /XMLHttpRequest/, /localStorage|sessionStorage|indexedDB/, /document\.cookie/, /window\.top\b/, /window\.parent\b(?!;)(?<!ev\.source !== window\.parent)/, /\beval\s*\(|new Function/, /WebSocket|EventSource|sendBeacon/]) assert.ok(!bad.test(kit), String(bad));
});
