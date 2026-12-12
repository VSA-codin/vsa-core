/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
// Spec 12.36: the panel and module frames must not depend on any outside host (fonts, CDN libraries, icons, analytics).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { buildFrame } = require('../src/web/module-frame');

const PUB = path.join(__dirname, '..', 'src', 'web', 'public');
const files = fs.readdirSync(PUB);
// XML namespace URIs inside SVG are identifiers, not requests.
const NS = /^http:\/\/www\.w3\.org\/(2000\/svg|1999\/xlink|1999\/xhtml)/;

test('panel files contain no absolute http(s) or protocol-relative URL that could be loaded', () => {
    for (const f of files) {
        const text = fs.readFileSync(path.join(PUB, f), 'utf8');
        for (const m of text.matchAll(/(?:https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}[^\s"'`)<>]*/gi)) {
            const url = m[0];
            if (NS.test(url)) continue;
            // only a problem when used as a load target
            const ctx = text.slice(Math.max(0, m.index - 20), m.index);
            assert.ok(!/(src|href|url\(|@import|fetch\(|action)\s*[=(:]?\s*["']?$/i.test(ctx), f + ' loads ' + url);
        }
    }
});

test('index.html loads only local scripts and styles and has no inline script or style', () => {
    const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
    for (const m of html.matchAll(/<(?:script|link|img|iframe)\b[^>]*>/gi)) {
        const tag = m[0];
        const ref = /(?:src|href)="([^"]*)"/i.exec(tag);
        if (!ref) continue;
        assert.ok(!/^(?:[a-z]+:)?\/\//i.test(ref[1]), 'external reference: ' + tag);
        assert.ok(ref[1] === '/icon' || files.includes(path.basename(ref[1])), 'missing local file: ' + ref[1]);
    }
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'inline script');
    assert.ok(!/<style\b/i.test(html), 'inline style element');
});

test('css has no remote @import or url()', () => {
    const css = fs.readFileSync(path.join(PUB, 'style.css'), 'utf8');
    assert.ok(!/@import\s+(?:url\()?["']?(?:https?:)?\/\//i.test(css));
    for (const m of css.matchAll(/url\(\s*["']?([^"')]+)/gi)) assert.ok(/^data:|^[^:/]/.test(m[1]) || m[1].startsWith('/'), 'remote url(): ' + m[1]);
    assert.ok(!/@font-face[^}]*src:[^}]*https?:/i.test(css));
});

test('panel CSP names no host: every source is self, none or a data/hash form', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'web', 'server.js'), 'utf8');
    const m = /const CSP = \[([\s\S]*?)\]\.join/.exec(src);
    assert.ok(m, 'CSP not found');
    const directives = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    assert.ok(directives.length >= 8);
    for (const d of directives) {
        for (const tok of d.split(/\s+/).slice(1)) assert.match(tok, /^'(self|none)'$/, 'unexpected source in: ' + d);
    }
    assert.ok(directives.includes("default-src 'none'"));
});

test('module frame CSP allows only hashes, data images and nothing else', () => {
    const f = path.join(require('node:os').tmpdir(), 'vsa-asset-view-' + process.pid + '.js');
    fs.writeFileSync(f, 'void 0;');
    try {
        const { csp, html } = buildFrame({ id: 'demo', nonce: 'a'.repeat(32), viewFile: f });
        for (const d of csp.split('; ')) {
            for (const tok of d.split(/\s+/).slice(1)) assert.match(tok, /^'(sha256-[A-Za-z0-9+/=]+|none|self)'$|^data:$/, 'unexpected source in: ' + d);
        }
        assert.match(csp, /connect-src 'none'/);
        assert.ok(!/(?:src|href)="(?:https?:)?\/\//i.test(html), 'frame html loads an outside file');
    } finally { fs.rmSync(f, { force: true }); }
});
