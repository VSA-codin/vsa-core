/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fuzz = require('../src/fuzz-lab');
const LM = require('../src/library-meta');
const G = require('../src/groups');
const { createEventBus } = require('../src/event-bus');
const { validate } = require('../src/config');

test('fuzz lab: several seeds find nothing unexpected in any target (a failure prints the case)', () => {
    for (const seed of [1, 2, 3, 7, 42]) {
        const r = fuzz.run({ seed, iterations: 400 });
        const findings = r.results.flatMap((x) => [...x.unexpected.map((u) => x.target + ' ' + JSON.stringify(u)), ...x.slow.map((s) => x.target + ' slow ' + JSON.stringify(s))]);
        assert.deepStrictEqual(findings, [], 'seed ' + seed);
        assert.strictEqual(r.verdict, 'PASS');
    }
});

test('fuzz lab: the same seed gives the same counts; targets are listed; bad arguments are refused', () => {
    const a = fuzz.run({ seed: 5, iterations: 100, target: 'zip' }); const b = fuzz.run({ seed: 5, iterations: 100, target: 'zip' });
    assert.deepStrictEqual(a, b);
    assert.ok(a.results[0].rejectedAsDocumented > 0 && a.results[0].accepted > 0, 'the zip seeds are valid and the mutations break some of them');
    assert.ok(fuzz.targets().length >= 12);
    assert.throws(() => fuzz.run({ seed: -1 }), /seed/); assert.throws(() => fuzz.run({ iterations: 0 }), /iterations/); assert.throws(() => fuzz.run({ target: 'nope' }), /unknown target/);
});

test('fuzz lab: a target that fails in an undocumented way is reported as FAIL (the lab can fail)', () => {
    const real = fuzz.targets; // the lab itself is checked through a broken parser inside run()
    const zip = require('../src/zip-read'); const orig = zip.openZip;
    zip.openZip = () => { throw new TypeError('boom'); };
    try { const r = fuzz.run({ seed: 1, iterations: 5, target: 'zip' }); assert.strictEqual(r.verdict, 'FAIL'); assert.match(r.results[0].unexpected[0].error, /boom/); } finally { zip.openZip = orig; }
    assert.ok(real);
});

test('regressions found by the lab: names that are properties of every object are not found by a plain lookup', () => {
    const m = LM.createLibraryMeta();
    for (const name of ['constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
        assert.throws(() => m.addTag([1], name), /tag is/, name);
        assert.deepStrictEqual(LM.cleanSpec({ tag: name }), null, name);
        assert.deepStrictEqual(LM.applyFilter([{ appid: 1, name: 'a' }], { text: 'a' }, { tags: {} }).length, 1);
    }
    const bus = createEventBus();
    for (const type of ['constructor', 'toString', '__proto__', {}, null, 5]) assert.throws(() => bus.publish(type, { source: 'x1' }), /unknown/);
    assert.throws(() => bus.subscribe(['constructor'], () => {}), /unknown/);
    assert.throws(() => validate({ accounts: [], groups: { constructor: { kind: 'main' } } }), /group name/);
    assert.throws(() => validate(JSON.parse('{"accounts":[],"groups":{"__proto__":{"kind":"main"}}}')), /group name/);
    assert.strictEqual(G.overrideFor({ own: { settings: { batchSize: 2 } } }, { group: 'constructor' }).group, 'constructor');
    assert.strictEqual(G.planPreset({}, 'Alts', 'low-ram').created, true);
    assert.strictEqual({}.polluted, undefined);
});
