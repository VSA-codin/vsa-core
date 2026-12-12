/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFileBroker, PER_MINUTE } = require('../src/file-broker');

function area() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-'));
    const root = path.join(dir, 'saves'); const outside = path.join(dir, 'secret');
    fs.mkdirSync(path.join(root, 'sub'), { recursive: true }); fs.mkdirSync(outside);
    fs.writeFileSync(path.join(root, 'a.sav'), 'hello'); fs.writeFileSync(path.join(root, 'sub', 'b.sav'), 'bee');
    fs.writeFileSync(path.join(outside, 'pw.txt'), 'top secret');
    return { dir, root, outside };
}
const code = (fn) => { try { fn(); } catch (e) { return e.code; } return 'NO ERROR'; };

test('reads a file and lists a folder inside the root; audits both', () => {
    const a = area(); const log = [];
    const b = createFileBroker({ roots: { saves: a.root }, audit: (e, d) => log.push([e, d]) });
    assert.strictEqual(b.readFile('saves', 'a.sav').toString(), 'hello');
    assert.strictEqual(b.readFile('saves', 'sub/b.sav').toString(), 'bee');
    assert.deepStrictEqual(b.list('saves').map(({ mtimeMs, ...rest }) => { assert.ok(mtimeMs === null || Number.isFinite(mtimeMs)); return rest; }), [{ name: 'a.sav', type: 'file', size: 5 }, { name: 'sub', type: 'dir', size: null }]);
    assert.deepStrictEqual(log.map((x) => x[0]), ['file-broker.read', 'file-broker.read', 'file-broker.list']);
    assert.ok(!JSON.stringify(log).includes('hello'));
    assert.strictEqual(b.readOnly, true); assert.strictEqual(b.writeFile, undefined);
});

test('refuses traversal, absolute and odd paths, unknown roots', () => {
    const a = area(); const b = createFileBroker({ roots: { saves: a.root } });
    for (const p of ['../secret/pw.txt', 'sub/../../secret/pw.txt', '/etc/passwd', 'C:/x', 'a\\b', 'a\u0000b', '..']) assert.ok(['BAD_PATH', 'OUTSIDE'].includes(code(() => b.readFile('saves', p))), p);
    assert.strictEqual(code(() => b.readFile('nope', 'a.sav')), 'NO_ROOT');
    assert.strictEqual(code(() => b.readFile('saves', 5)), 'BAD_PATH');
    assert.strictEqual(code(() => b.readFile('saves', 'x'.repeat(300))), 'BAD_PATH');
    assert.strictEqual(code(() => b.readFile('saves', 'missing.sav')), 'NOT_FOUND');
});

test('a link to a file or a folder outside the root is refused; links are left out of listings', { skip: process.platform === 'win32' }, () => {
    const a = area(); const log = [];
    fs.symlinkSync(path.join(a.outside, 'pw.txt'), path.join(a.root, 'link.txt'));
    fs.symlinkSync(a.outside, path.join(a.root, 'dirlink'));
    const b = createFileBroker({ roots: { saves: a.root }, audit: (e) => log.push(e) });
    assert.strictEqual(code(() => b.readFile('saves', 'link.txt')), 'SYMLINK');
    assert.strictEqual(code(() => b.readFile('saves', 'dirlink/pw.txt')), 'OUTSIDE');
    assert.strictEqual(code(() => b.list('saves', 'dirlink')), 'OUTSIDE');
    assert.deepStrictEqual(b.list('saves').map((x) => x.name), ['a.sav', 'sub']);
    assert.ok(log.filter((e) => e.endsWith('.refused')).length >= 3);
});

test('size limit, directories, rate limit, bad roots', () => {
    const a = area();
    fs.writeFileSync(path.join(a.root, 'big.bin'), Buffer.alloc(100));
    const b = createFileBroker({ roots: { saves: a.root }, maxBytes: 50 });
    assert.strictEqual(code(() => b.readFile('saves', 'big.bin')), 'TOO_BIG');
    assert.strictEqual(code(() => b.readFile('saves', 'sub')), 'NOT_FILE');
    assert.strictEqual(code(() => b.list('saves', 'a.sav')), 'NOT_DIR');
    let t = 0; const c = createFileBroker({ roots: { saves: a.root }, now: () => t });
    for (let i = 0; i < PER_MINUTE; i++) c.readFile('saves', 'a.sav');
    assert.strictEqual(code(() => c.readFile('saves', 'a.sav')), 'RATE');
    t = 60000; assert.strictEqual(c.readFile('saves', 'a.sav').length, 5);
    assert.throws(() => createFileBroker({ roots: { saves: 'relative/dir' } }), /absolute/);
    assert.throws(() => createFileBroker({ roots: { Bad: a.root } }), /bad root/);
    assert.throws(() => createFileBroker({ roots: { saves: path.join(a.root, 'a.sav') } }), /not a folder/);
});

test('an audit callback that throws does not break a read', () => {
    const a = area();
    const b = createFileBroker({ roots: { saves: a.root }, audit: () => { throw new Error('x'); } });
    assert.strictEqual(b.readFile('saves', 'a.sav').length, 5);
});
