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
const path = require('node:path');
const zlib = require('node:zlib');
const backup = require('../src/backup');
const { tmpDir } = require('./helpers-modules');

const PASS = 'correct horse battery staple';
const roots = [];
const mk = () => { const d = tmpDir('vsa-bk2-'); roots.push(d); return d; };
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const file = (p, text) => ({ path: p, data: Buffer.from(text) });

test('v2: new backups are written in format 2, open with the passphrase, carry sizes and hashes, and need 16 characters', () => {
    const bytes = backup.seal([file('vsa/tokens.json', '{"a":1}'), file('vsa/state.json', '{}')], PASS);
    assert.strictEqual(bytes.subarray(0, 8).toString(), 'VSABAK2\n');
    const opened = backup.open(bytes, PASS);
    assert.strictEqual(opened.version, 2);
    assert.deepStrictEqual(opened.files.map((f) => f.path), ['vsa/tokens.json', 'vsa/state.json']);
    assert.strictEqual(opened.files[0].data.toString(), '{"a":1}');
    assert.throws(() => backup.seal([file('vsa/state.json', '{}')], 'fifteen chars!!'), /at least 16/);
    assert.throws(() => backup.open(bytes, 'wrong passphrase here'), /Wrong password, or the backup file is damaged/);
    // the readable header says what the file needs; the content is not readable
    assert.ok(!bytes.includes(Buffer.from('tokens')));
});

test('v1: an old backup (format 1, 8-character password) still opens, and the summary says which format it is', () => {
    const old = backup.seal([file('vsa/tokens.json', '{"old":true}')], 'oldpass8', Date.now, { version: 1 });
    assert.strictEqual(old.subarray(0, 8).toString(), 'VSABAK1\n');
    const opened = backup.open(old, 'oldpass8');
    assert.strictEqual(opened.version, 1);
    assert.strictEqual(backup.summarize(opened).version, 1);
    assert.ok(backup.summarize(opened).notRestored.some((x) => /module/.test(x)));
});

test('v2: a changed header (any parameter) fails the check, and parameters beyond the limits are refused BEFORE the password is used', () => {
    const bytes = backup.seal([file('vsa/state.json', '{}')], PASS);
    const length = bytes.readUInt16BE(8);
    const header = JSON.parse(bytes.subarray(10, 10 + length).toString());
    const rebuild = (h) => {
        const text = Buffer.from(JSON.stringify(h));
        const len = Buffer.alloc(2); len.writeUInt16BE(text.length);
        return Buffer.concat([bytes.subarray(0, 8), len, text, bytes.subarray(10 + length)]);
    };
    // lowering the cost is a change of the authenticated header: refused by the check, not accepted
    assert.throws(() => backup.open(rebuild(Object.assign({}, header, { N: 1 << 15 })), PASS), /Wrong password, or the backup file is damaged/);
    const started = Date.now();
    for (const bad of [{ N: 1 << 24 }, { N: 3 }, { N: 1 << 10 }, { r: 64 }, { p: 16 }, { N: 131073 }]) {
        assert.throws(() => backup.open(rebuild(Object.assign({}, header, bad)), PASS), /key settings|unknown format/, JSON.stringify(bad));
    }
    assert.ok(Date.now() - started < 2000, 'refused without doing the expensive key derivation');
    assert.throws(() => backup.open(rebuild(Object.assign({}, header, { extra: 1 })), PASS), /unknown format/);
    assert.throws(() => backup.open(rebuild(Object.assign({}, header, { v: 3 })), PASS), /unknown format/);
    const tooLong = Buffer.from(bytes); tooLong.writeUInt16BE(60000, 8);
    assert.throws(() => backup.open(tooLong, PASS), /unknown format/);
});

// builds a correctly encrypted v2 file around any manifest, to test what the reader does with a hostile one
function craft(manifest, gzip = (m) => zlib.gzipSync(Buffer.from(JSON.stringify(m)))) {
    const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
    const header = Buffer.from(JSON.stringify({ v: 2, kdf: 'scrypt', N: 1 << 15, r: 8, p: 1, salt: salt.toString('base64'), iv: iv.toString('base64') }));
    const len = Buffer.alloc(2); len.writeUInt16BE(header.length);
    const aad = Buffer.concat([Buffer.from('VSABAK2\n'), len, header]);
    const cipher = crypto.createCipheriv('aes-256-gcm', crypto.scryptSync(PASS, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }), iv);
    cipher.setAAD(aad);
    const body = Buffer.concat([cipher.update(gzip(manifest)), cipher.final()]);
    return Buffer.concat([aad, body, cipher.getAuthTag()]);
}
const entry = (p, text, extra = {}) => {
    const data = Buffer.from(text);
    return Object.assign({ path: p, mode: 0o600, size: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'), data: data.toString('base64') }, extra);
};

test('v2: hostile manifests are refused whole: wrong size or hash, non-canonical Base64, duplicate or unknown paths, unknown fields, too many files', () => {
    const good = { version: 2, createdAt: 'x', files: [entry('vsa/state.json', '{}')] };
    assert.strictEqual(backup.open(craft(good), PASS).files.length, 1);
    const cases = {
        'size': { files: [entry('vsa/state.json', '{}', { size: 5 })] },
        'hash': { files: [entry('vsa/state.json', '{}', { sha256: '0'.repeat(64) })] },
        'base64 with newline': { files: [entry('vsa/state.json', '{}', { data: Buffer.from('{}').toString('base64') + '\n' })] },
        'base64 not canonical': { files: [entry('vsa/state.json', '{}', { data: 'e30' })] },
        'duplicate': { files: [entry('vsa/state.json', '{}'), entry('vsa/state.json', '{}')] },
        'unknown path': { files: [entry('vsa/evil.js', '{}')] },
        'traversal': { files: [entry('vsa/../../etc/x', '{}')] },
        'module code': { files: [entry('r4r-config/../../modules/x.js', '{}')] },
        'unknown file field': { files: [entry('vsa/state.json', '{}', { run: true })] },
        'no files': { files: [] },
        'too many': { files: Array.from({ length: 301 }, (_, i) => entry('r4r-config/f' + i + '.json', '{}')) }
    };
    for (const [name, patch] of Object.entries(cases)) {
        assert.throws(() => backup.open(craft(Object.assign({ version: 2, createdAt: 'x' }, patch)), PASS), /backup/i, name);
    }
    assert.throws(() => backup.open(craft(Object.assign({}, good, { extra: 1 })), PASS), /unknown format/);
});

test('v2: a decompression bomb and an oversized file are refused', () => {
    const bomb = craft({}, () => zlib.gzipSync(Buffer.alloc(500 * 1024 * 1024)));
    assert.throws(() => backup.open(bomb, PASS), /Wrong password, or the backup file is damaged/);
    assert.throws(() => backup.open(Buffer.alloc(300 * 1024 * 1024), PASS), /too large/);
    const big = Buffer.alloc(33 * 1024 * 1024);
    assert.throws(() => backup.seal([{ path: 'vsa/state.json', data: big }], PASS), /too large/);
});

// ---- restore ----
function target() {
    const root = mk();
    const dirs = { vsa: path.join(root, 'vsa'), r4rConfig: path.join(root, 'cfg'), r4rApp: path.join(root, 'app') };
    for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    return { root, dirs };
}
const files = [file('vsa/state.json', '{"new":1}'), file('vsa/stats.json', '{"new":2}'), file('r4r-config/notes/a.json', '{"new":3}')];

test('plan: a symbolic link anywhere below the data folder, a link as the file itself, a directory and a hard-linked file are refused', () => {
    const t = target();
    const outside = path.join(t.root, 'outside'); fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(t.dirs.r4rConfig, 'notes'));
    assert.throws(() => backup.plan(files, t.dirs), /link is in the way/);
    fs.unlinkSync(path.join(t.dirs.r4rConfig, 'notes'));

    fs.writeFileSync(path.join(outside, 'x'), 'precious');
    fs.symlinkSync(path.join(outside, 'x'), path.join(t.dirs.vsa, 'state.json'));
    assert.throws(() => backup.plan(files, t.dirs), /link is in the way/);
    fs.unlinkSync(path.join(t.dirs.vsa, 'state.json'));

    fs.mkdirSync(path.join(t.dirs.vsa, 'state.json'));
    assert.throws(() => backup.plan(files, t.dirs), /not a regular file/);
    fs.rmdirSync(path.join(t.dirs.vsa, 'state.json'));

    fs.writeFileSync(path.join(outside, 'h'), 'h');
    fs.linkSync(path.join(outside, 'h'), path.join(t.dirs.vsa, 'state.json'));
    assert.throws(() => backup.plan(files, t.dirs), /hard links/);
    assert.strictEqual(fs.readFileSync(path.join(outside, 'x'), 'utf8'), 'precious');
});

test('plan: the data folder itself may be a link (a mounted volume); a plan shows what exists', () => {
    const t = target();
    const real = path.join(t.root, 'volume'); fs.mkdirSync(real);
    const linked = Object.assign({}, t.dirs, { vsa: path.join(t.root, 'vsa-link') });
    fs.symlinkSync(real, linked.vsa);
    fs.writeFileSync(path.join(real, 'state.json'), 'old');
    const planned = backup.plan(files, linked);
    assert.deepStrictEqual(planned.map((p) => p.exists), [true, false, false]);
    assert.ok(planned[0].target.startsWith(real));
});

test('apply: writes all files, keeps the old ones as .before-restore, leaves no temporary file, owner-only mode', () => {
    const t = target();
    fs.writeFileSync(path.join(t.dirs.vsa, 'state.json'), 'old');
    const planned = backup.plan(files, t.dirs);
    assert.strictEqual(backup.apply(files, planned), 3);
    assert.strictEqual(fs.readFileSync(path.join(t.dirs.vsa, 'state.json'), 'utf8'), '{"new":1}');
    assert.strictEqual(fs.readFileSync(path.join(t.dirs.vsa, 'state.json.before-restore'), 'utf8'), 'old');
    assert.strictEqual(fs.readFileSync(path.join(t.dirs.r4rConfig, 'notes', 'a.json'), 'utf8'), '{"new":3}');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(t.dirs.vsa, 'stats.json')).mode & 0o077, 0);
    const all = [t.dirs.vsa, t.dirs.r4rConfig + '/notes'].flatMap((d) => fs.readdirSync(d));
    assert.ok(!all.some((n) => /\.restore-/.test(n)));
});

test('apply: an interruption while writing OR while swapping puts everything back exactly as it was', () => {
    for (const [stage, index] of [['write', 1], ['write', 2], ['commit', 0], ['commit', 1], ['commit', 2]]) {
        const t = target();
        fs.writeFileSync(path.join(t.dirs.vsa, 'state.json'), 'old-state');
        fs.writeFileSync(path.join(t.dirs.vsa, 'stats.json'), 'old-stats');
        const before = fs.readdirSync(t.dirs.vsa).sort();
        const planned = backup.plan(files, t.dirs);
        assert.throws(() => backup.apply(files, planned, (s, i) => { if (s === stage && i === index) throw new Error('power cut'); }), /undone; nothing was changed/);
        assert.strictEqual(fs.readFileSync(path.join(t.dirs.vsa, 'state.json'), 'utf8'), 'old-state', stage + index);
        assert.strictEqual(fs.readFileSync(path.join(t.dirs.vsa, 'stats.json'), 'utf8'), 'old-stats', stage + index);
        assert.deepStrictEqual(fs.readdirSync(t.dirs.vsa).sort(), before, 'no temporary or kept file is left: ' + stage + index);
        assert.strictEqual(fs.existsSync(path.join(t.dirs.r4rConfig, 'notes')), false, 'a folder made for the restore is removed again');
    }
});

test('apply: a target that became a link after the plan is refused at the last moment', () => {
    const t = target();
    const planned = backup.plan(files, t.dirs);
    const victim = path.join(t.root, 'victim'); fs.writeFileSync(victim, 'mine');
    fs.symlinkSync(victim, path.join(t.dirs.vsa, 'state.json'));
    assert.throws(() => backup.apply(files, planned), /undone/);
    assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'mine');
    assert.ok(fs.lstatSync(path.join(t.dirs.vsa, 'state.json')).isSymbolicLink(), 'untouched');
});

test('what a backup never holds: no module code, no module approvals, no panel or API tokens (so a restore cannot bring them back)', () => {
    for (const bad of ['vsa/module-approvals.json', 'vsa/web-token', 'vsa/api-tokens.json', 'vsa/modules/x/index.js', 'modules/x.js']) assert.strictEqual(backup.safePath(bad), false, bad);
    const t = target();
    for (const n of ['module-approvals.json', 'web-token', 'api-tokens.json']) fs.writeFileSync(path.join(t.dirs.vsa, n), 'x');
    fs.writeFileSync(path.join(t.dirs.vsa, 'tokens.json'), '{}');
    assert.deepStrictEqual(backup.collect(t.dirs).map((f) => f.path), ['vsa/tokens.json']);
});

// ---- run lock and doctor ----
test('run lock: a second service on the same folder is refused, a stale lock is replaced, restore sees a live holder', () => {
    const lock = require('../src/run-lock');
    const dir = mk();
    const mine = lock.acquire(dir);
    assert.strictEqual(lock.holder(dir, process.pid + 1).pid, process.pid, 'seen from another process');
    assert.strictEqual(lock.holder(dir), null, 'seen from the holder itself: nobody else');
    assert.throws(() => lock.acquire(dir, process.pid + 1), (e) => e.code === 'ELOCKED');
    mine.release();
    assert.strictEqual(fs.existsSync(path.join(dir, lock.NAME)), false);
    // a lock of a process that is gone
    fs.writeFileSync(path.join(dir, lock.NAME), JSON.stringify({ pid: 2147483646 }) + '\n');
    assert.strictEqual(lock.holder(dir), null);
    const again = lock.acquire(dir);
    again.release();
    fs.writeFileSync(path.join(dir, lock.NAME), 'not json');
    lock.acquire(dir).release();
});

test('doctor: a short or missing backup passphrase is a warning with the reason, a good one is ok, and nothing is printed from it', async () => {
    const { runChecks } = require('../src/doctor');
    const { createStore } = require('../src/store');
    const { loadConfig } = require('../src/config');
    const a = mk();
    const run = async (cfg) => {
        fs.writeFileSync(path.join(a, 'config.json'), JSON.stringify(cfg));
        const list = await runChecks({ store: createStore(a), loadConfig, configFile: path.join(a, 'config.json'), offline: true, fetchFn: async () => { throw new Error('offline'); } });
        return list.find((r) => r.name === 'Backup passphrase');
    };
    const tg = { enabled: true, botToken: '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw', chatId: '1', sendBackup: true };
    const off = await run({ notify: { telegram: tg } });
    assert.strictEqual(off.status, 'warn');
    assert.match(off.detail, /chat backup is OFF/);
    const short = await run({ notify: { telegram: tg }, backup: { password: 'only-twelve-c' } });
    assert.strictEqual(short.status, 'warn');
    assert.ok(!short.detail.includes('only-twelve-c'));
    const good = await run({ notify: { telegram: tg }, backup: { password: PASS } });
    assert.strictEqual(good.status, 'ok');
    assert.ok(!good.detail.includes(PASS));
    assert.strictEqual(await run({}), undefined, 'no backup setting, no line');
});
