/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DOCS = ['SECURITY-PHILOSOPHY.md', 'THREAT-MODEL.md', 'SECURITY-INVARIANTS.md', 'MAINTAINER-CONTINUITY.md', 'NOTIFICATIONS.md'];

test('the security documents only name files and tests that exist', () => {
    for (const d of DOCS) {
        const text = fs.readFileSync(path.join(ROOT, 'docs', d), 'utf8');
        for (const m of text.matchAll(/`((?:test|src|docs|scripts)\/[A-Za-z0-9_./-]+\.(?:js|md|json))`/g)) assert.ok(fs.existsSync(path.join(ROOT, m[1])), d + ' names ' + m[1] + ' which does not exist');
    }
});

test('every invariant that names a guarantee test names a test title that exists in that file', () => {
    const text = fs.readFileSync(path.join(ROOT, 'docs', 'SECURITY-INVARIANTS.md'), 'utf8');
    const guar = fs.readFileSync(path.join(ROOT, 'test', 'guarantees.test.js'), 'utf8');
    for (const m of text.matchAll(/"((?:the |no |joining |Telegram |artwork )[^"]{6,}?)(?: \.\.\.)?"/g)) {
        const probe = m[1].replace(/ \.\.\.$/, '').slice(0, 40).replace(/\\"/g, '"');
        assert.ok(guar.includes(probe), 'no guarantee test starts with "' + probe + '"');
    }
});

test('the philosophy document keeps its refusals: no claim of safety, no telemetry', () => {
    const t = fs.readFileSync(path.join(ROOT, 'docs', 'SECURITY-PHILOSOPHY.md'), 'utf8');
    assert.match(t, /ban-proof/); assert.match(t, /No telemetry/); assert.match(t, /Never claimed/);
});
