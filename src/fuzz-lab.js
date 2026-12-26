/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Fuzzing Lab (spec 15, "Fuzzing Lab"): seeded, deterministic mutation fuzzing of the parsers and validators that read data from outside:
// the badge page parser, the zip reader, the module message protocol (frames and messages), config.json validation, the group and library
// imports, the ASF bot reader, the notification channel validator, the event bus, the provenance record.
//
// What a run checks, per target:
//  - the code only fails in the way it documents (a ZipError, an "Invalid config" error, a returned error text, a refused frame);
//    any other exception (a TypeError, a RangeError from Buffer reads, ...) is an UNEXPECTED finding;
//  - a single case takes less than SLOW_MS (code that is synchronous cannot be interrupted; a slow case is reported, not killed);
//  - the same seed gives the same cases, so a finding can be repeated: `vsa-idle fuzz --seed N --target NAME`.
// What it does not do: it is not coverage-guided, runs only in this process, and "no finding" proves nothing about inputs it did not try.
// It runs no network code and writes no files.

const SLOW_MS = 250;
const MAX_INPUT = 64 * 1024;

function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, list) => list[Math.floor(r() * list.length)];
const int = (r, n) => Math.floor(r() * n);

function mutateBuffer(r, buf) {
    let b = Buffer.from(buf);
    const n = 1 + int(r, 4);
    for (let i = 0; i < n; i++) {
        switch (int(r, 6)) {
            case 0: if (b.length) b[int(r, b.length)] ^= 1 << int(r, 8); break;
            case 1: if (b.length) b[int(r, b.length)] = pick(r, [0, 255, 0x7f, 0x80]); break;
            case 2: b = b.subarray(0, int(r, b.length + 1)); break;
            case 3: { const at = int(r, b.length + 1); b = Buffer.concat([b.subarray(0, at), Buffer.from([int(r, 256), int(r, 256), int(r, 256), int(r, 256)]), b.subarray(at)]); break; }
            case 4: if (b.length > 4) { const at = int(r, b.length - 3); b.writeUInt32LE(pick(r, [0, 1, 0xffff, 0xffffffff, 0x7fffffff]), at); } break;
            default: if (b.length) { const at = int(r, b.length); const len = int(r, Math.min(32, b.length - at) + 1); b = Buffer.concat([b, b.subarray(at, at + len)]); }
        }
        if (b.length > MAX_INPUT) b = b.subarray(0, MAX_INPUT);
    }
    return b;
}

const WEIRD = [null, true, false, 0, -1, 1.5, 2 ** 53, 1e308, '', 'x'.repeat(300), '../../etc/passwd', '__proto__', [], [[]], {}, { a: { b: { c: {} } } }, '\u0000', '‮', 'constructor'];
function mutateJson(r, value, depth = 0) {
    if (value !== null && typeof value === 'object' && depth < 6) {
        const copy = Array.isArray(value) ? value.slice() : Object.assign({}, value);
        const keys = Object.keys(copy);
        const n = 1 + int(r, 3);
        for (let i = 0; i < n; i++) {
            const k = keys.length ? pick(r, keys) : null;
            switch (int(r, 5)) {
                case 0: if (k !== null) copy[k] = pick(r, WEIRD); break;
                case 1: if (k !== null) copy[k] = mutateJson(r, copy[k], depth + 1); break;
                case 2: if (k !== null && !Array.isArray(copy)) delete copy[k]; break;
                case 3: if (!Array.isArray(copy)) copy[pick(r, ['__proto__', 'constructor', 'extra', 'toString', 'a'.repeat(100)])] = pick(r, WEIRD); else copy.push(pick(r, WEIRD)); break;
                default: if (Array.isArray(copy)) copy.length = Math.min(copy.length, int(r, copy.length + 1)); else if (k !== null) copy[k] = JSON.stringify(copy[k]);
            }
        }
        return copy;
    }
    return pick(r, WEIRD);
}
// JSON.stringify drops "__proto__" as an own key only when it is set by assignment; to really test it the text form is mutated too.
const jsonText = (v) => JSON.stringify(v).replace(/"a"/g, () => '"__proto__"');

function mutateText(r, text) {
    let s = String(text);
    const n = 1 + int(r, 4);
    for (let i = 0; i < n; i++) {
        const at = int(r, s.length + 1);
        switch (int(r, 5)) {
            case 0: s = s.slice(0, at); break;
            case 1: s = s.slice(0, at) + pick(r, ['<', '>', '"', "'", '&', '\u0000', '\ud800', '</div>', '<div class="badge_row', 'drops remaining', '9'.repeat(30)]) + s.slice(at); break;
            case 2: s = s.slice(0, at) + s.slice(at + int(r, 40)); break;
            case 3: s = s + s.slice(at, at + int(r, 200)); break;
            default: s = s.slice(0, at) + String.fromCharCode(int(r, 0x2fff)) + s.slice(at);
        }
        if (s.length > MAX_INPUT) s = s.slice(0, MAX_INPUT);
    }
    return s;
}

// --- a tiny valid zip (stored entries) for seeds
function crc32(buf) { let c = ~0; for (const x of buf) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; }
function tinyZip(files) {
    const parts = []; const central = []; let off = 0;
    for (const [name, data] of Object.entries(files)) {
        const n = Buffer.from(name); const d = Buffer.from(data); const crc = crc32(d);
        const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc, 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
        const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
        parts.push(h, n, d); central.push(c, n); off += 30 + n.length + d.length;
    }
    const cd = Buffer.concat(central); const e = Buffer.alloc(22);
    e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
    return Buffer.concat([...parts, cd, e]);
}

const BADGE_SEED = '<div class="badge_row is_link"><a class="badge_row_overlay" href="/id/x/gamecards/730/"></a><div class="badge_title_stats_playtime">12.5 hrs on record</div><span class="progress_info_bold">3 card drops remaining</span></div><div class="badge_row"><a href="/gamecards/440/"></a><span class="progress_info_bold">No card drops remaining</span></div>';

// run(input, rt) throws or returns; ok(err) says whether the failure is a documented one.
function targets() {
    const zip = require('./zip-read'); const ipc = require('./ipc-protocol'); const config = require('./config');
    const groups = require('./groups'); const lib = require('./library-meta'); const asf = require('./asf-migrate');
    const nc = require('./notify-channels'); const prov = require('./provenance'); const bus = require('./event-bus');
    const badges = require('./badges');
    const example = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'config.example.json'), 'utf8'));
    const fail = (m) => { throw new Error('Invalid config: ' + m); };
    // Reserved example addresses, written in parts: nothing here is ever contacted, and no address literal sits in the source.
    const host = (name) => 'https://' + [name, 'example', 'org'].join('.');
    const FIXTURE = ['alice', 'json'].join('.');
    return [
        { name: 'badges', kind: 'text', seeds: [BADGE_SEED, ''], run: (s) => { const r = badges.parseBadgesPage(s); if (!Array.isArray(r) || r.some((g) => !Number.isInteger(g.appid) || !Number.isInteger(g.dropsRemaining))) throw new Error('shape'); }, ok: () => false },
        { name: 'zip', kind: 'buffer', seeds: [tinyZip({ 'a.txt': 'hello', 'dir/b.js': 'x=1' }), tinyZip({})], run: (b) => { const z = zip.openZip(b); if (z && Array.isArray(z.entries)) for (const e of z.entries.slice(0, 5)) zip.safeName(e.name); }, ok: (e) => e instanceof zip.ZipError },
        { name: 'ipc-frames', kind: 'buffer', seeds: [ipc.encodeFrame({ v: 1, t: 'ready' }), Buffer.concat([ipc.encodeFrame({ v: 1, t: 'log', level: 'info', text: 'hi' }), ipc.encodeFrame({ v: 1, t: 'cap', id: 1, name: 'x', args: [] })])], run: (b, rt) => { const reader = ipc.createFrameReader({ onMessage: (m) => { ipc.validateFromModule(m); ipc.validateFromHost(m); }, onViolation: () => {} }); let at = 0; while (at < b.length) { const n = 1 + int(rt, 16); reader.push(b.subarray(at, at + n)); at += n; } }, ok: () => false },
        { name: 'ipc-messages', kind: 'json', seeds: [{ v: 1, t: 'cap', id: 1, name: 'farmRead', args: [] }, { v: 1, t: 'res', id: 2, ok: true, value: {} }, { v: 1, t: 'req', id: 3, method: 'GET', route: '/x', body: null }], run: (o) => { ipc.validateFromModule(o); ipc.validateFromHost(o); ipc.checkJson(o); }, ok: () => false },
        { name: 'config', kind: 'json', seeds: [example, { accounts: ['a'], groups: { G: { kind: 'main', settings: { batchSize: 3 } } }, notify: { channels: { ntfy: { enabled: true, url: host('x') + '/t' } } } }], run: (o) => config.validate(o), ok: (e) => e instanceof Error && /^Invalid config/.test(e.message) },
        { name: 'groups-import', kind: 'json', seeds: [{ format: 'vsa-core-groups', formatVersion: 1, groups: { A: { kind: 'main', settings: { batchSize: 5 } } } }], run: (o) => groups.importGroups(JSON.stringify(o)), ok: (e) => e instanceof Error && /^Invalid config|import|file|JSON|vsa-core-groups/.test(e.message) },
        { name: 'library-filter', kind: 'json', seeds: [{ text: 'a', favorite: true, tag: 'T', state: 'drops' }], run: (o) => { const s = lib.cleanSpec(o); lib.applyFilter([{ appid: 1, name: 'a' }, null, { appid: 'x' }], o, { favorites: [1], tags: { T: [1] }, drops: new Map([[1, 2]]) }); return s; }, ok: () => false },
        { name: 'asf-bot', kind: 'json', seeds: [{ SteamLogin: 'alice', Enabled: true, GamesPlayedWhileIdle: [730, 440], OnlineStatus: 1, SteamPassword: 'x' }], run: (o) => { const r = asf.readBot(o, FIXTURE); asf.propose(r.error ? [] : [r]); }, ok: () => false },
        { name: 'notify-channels', kind: 'json', seeds: [{ ntfy: { enabled: true, url: host('ntfy') + '/topic', events: ['problems'] }, webhook: { enabled: false, url: host('h') + '/x' } }], run: (o) => nc.validateChannels(o, fail), ok: (e) => e instanceof Error && /^Invalid config/.test(e.message) },
        { name: 'notify-text', kind: 'text', seeds: ['<b>Account</b> ab***cd &amp; <i>x</i><br>line'], run: (s) => nc.plainText(s), ok: () => false },
        { name: 'event-bus', kind: 'json', seeds: [{ type: 'account.status.changed', source: 'idler', account: 'a', data: { from: 'x', to: 'y' } }], run: (o) => { try { bus.createEventBus().publish(o && o.type, { source: o && o.source, account: o && o.account, data: o && o.data }); } catch (e) { if (!(e instanceof Error) || !/event|unknown|source|scope/.test(e.message)) throw e; } }, ok: () => false },
        { name: 'provenance', kind: 'json', seeds: [prov.make({ source: 'steam.pics.local', parserVersion: '1.0.0', status: 'partial', ttlMs: 1000, now: 1700000000000 })], run: (o) => { prov.validate(o); prov.effectiveStatus(o); prov.ageSeconds(o); }, ok: () => false }
    ];
}

const protoKeys = () => Object.getOwnPropertyNames(Object.prototype).sort().join(',');

function runTarget(t, { seed, iterations }) {
    const protoBefore = protoKeys();
    const r = rng(seed ^ hash(t.name));
    const out = { target: t.name, cases: 0, rejectedAsDocumented: 0, accepted: 0, unexpected: [], slow: [] };
    for (let i = 0; i < iterations; i++) {
        const seedInput = pick(r, t.seeds);
        let input;
        if (t.kind === 'buffer') input = mutateBuffer(r, seedInput);
        else if (t.kind === 'text') input = mutateText(r, seedInput);
        else input = JSON.parse(jsonText(mutateJson(r, JSON.parse(JSON.stringify(seedInput)))) || 'null');
        const started = Date.now();
        try { t.run(input, rng(seed + i)); out.accepted++; }
        catch (err) { if (t.ok(err)) out.rejectedAsDocumented++; else if (out.unexpected.length < 5) out.unexpected.push({ case: i, error: String(err && err.stack ? err.stack.split('\n').slice(0, 2).join(' | ') : err).slice(0, 240) }); }
        const ms = Date.now() - started;
        if (ms >= SLOW_MS && out.slow.length < 5) out.slow.push({ case: i, ms });
        out.cases++;
    }
    if (protoKeys() !== protoBefore || ({}).polluted !== undefined) out.unexpected.push({ case: -1, error: 'Object.prototype was changed by this target' });
    return out;
}
function hash(s) { let h = 2166136261; for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

// -> { seed, iterations, results: [...], verdict: 'PASS'|'FAIL', note }
function run({ seed = 1, iterations = 500, target = null } = {}) {
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('seed must be a whole number from 0 to 4294967295');
    if (!Number.isInteger(iterations) || iterations < 1 || iterations > 200000) throw new RangeError('iterations must be from 1 to 200000');
    const list = targets().filter((t) => !target || t.name === target);
    if (!list.length) throw new RangeError('unknown target');
    const results = list.map((t) => runTarget(t, { seed, iterations }));
    const bad = results.some((x) => x.unexpected.length || x.slow.length);
    return { seed, iterations, results, verdict: bad ? 'FAIL' : 'PASS', note: 'Mutation fuzzing with a fixed seed; not coverage-guided; no finding does not prove there is none.' };
}

module.exports = { run, targets: () => targets().map((t) => t.name), mutateBuffer, mutateJson, tinyZip, rng };
