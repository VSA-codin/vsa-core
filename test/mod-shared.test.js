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
const { readJson, writeJson, createJsonl } = require('../modules/_shared/store');
const { plainText, cleanLabel, parseAppId } = require('../modules/_shared/text');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-shared-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

test('readJson / writeJson: atomic write, missing file, damaged file moved aside, oversized file refused', () => {
    const f = path.join(tmp, 'a', 'x.json');
    assert.deepStrictEqual(readJson(f, { n: 1 }), { value: { n: 1 }, damaged: false });
    writeJson(f, { n: 2 });
    assert.deepStrictEqual(readJson(f, null).value, { n: 2 });
    assert.deepStrictEqual(fs.readdirSync(path.dirname(f)), ['x.json']);
    fs.writeFileSync(f, '{"n": ');
    const bad = readJson(f, { n: 0 });
    assert.strictEqual(bad.damaged, true);
    assert.deepStrictEqual(bad.value, { n: 0 });
    assert.ok(fs.existsSync(f + '.damaged'));
    writeJson(f, { big: 'x'.repeat(2000) });
    assert.strictEqual(readJson(f, 'fallback', { maxBytes: 100 }).value, 'fallback');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(f + '.damaged').mode & 0o077, 0, 'private files');
});

test('jsonl: append and read, a torn last line is skipped and not glued to the next record', () => {
    const f = path.join(tmp, 'log.jsonl');
    const log = createJsonl(f);
    log.append({ t: 1, a: 1 });
    log.append({ t: 2, a: 2 });
    fs.appendFileSync(f, '{"t":3,"a"');                   // the process was killed in the middle of a write
    const again = createJsonl(f);
    again.append({ t: 4, a: 4 });
    const read = again.readAll();
    assert.deepStrictEqual(read.records.map((r) => r.a), [1, 2, 4]);
    assert.strictEqual(read.skipped, 1);
    assert.throws(() => again.append({ a: 1 }));         // no timestamp
    fs.appendFileSync(f, '[1,2]\n{"t":"x"}\nnull\n');
    assert.strictEqual(again.readAll().records.length, 3);
});

test('jsonl: retention and size limit drop the oldest, keep the newest', () => {
    const f = path.join(tmp, 'ret.jsonl');
    let clock = 10 * 86400000;
    const log = createJsonl(f, { retentionMs: 3 * 86400000, maxBytes: 2000, now: () => clock });
    for (let i = 0; i < 5; i++) log.append({ t: clock - i * 86400000, i });          // i = 0 is today, i = 4 is four days old
    assert.strictEqual(log.compact(), 4, 'a record exactly at the limit is kept, older ones are dropped');
    assert.deepStrictEqual(log.readAll().records.map((r) => r.i).sort(), [0, 1, 2, 3]);
    const small = createJsonl(path.join(tmp, 'size.jsonl'), { retentionMs: 1e12, maxBytes: 1000, now: () => clock });
    for (let i = 0; i < 100; i++) small.append({ t: clock + i, pad: 'x'.repeat(40) });
    const after = small.readAll().records;
    assert.ok(fs.statSync(small.file).size <= 1000, 'file stays within its limit');
    assert.strictEqual(after[after.length - 1].t, clock + 99, 'newest record kept');
});

test('text: plainText removes markup, BBCode, images, control characters and direction tricks', () => {
    assert.strictEqual(plainText('<script>alert(1)</script><b>Hi</b> &amp; &lt;bye&gt; &#65;'), 'Hi & <bye> A');
    assert.strictEqual(plainText('[h1]Patch[/h1] [url=https://evil.example]link[/url] {STEAM_CLAN_IMAGE}/1/a.png text'), 'Patch link text');
    assert.strictEqual(plainText('a\u0000b‮c​d'), 'a b c d');
    assert.strictEqual(plainText('x'.repeat(50), 10).length, 10);
    assert.strictEqual(plainText(null), '');
    assert.strictEqual(plainText('&#x110000; &#55357;'), '');
    assert.strictEqual(cleanLabel('  a\n\tb  ', 10), 'a b');
    assert.strictEqual(parseAppId('730'), 730);
    assert.strictEqual(parseAppId(730), 730);
    for (const bad of ['0', '-1', '1.5', '1e3', ' ', '', 'abc', 2147483648, 0, -3, 1.2, NaN, null, undefined, {}, [], '99999999999']) assert.strictEqual(parseAppId(bad), null, String(bad));
});
