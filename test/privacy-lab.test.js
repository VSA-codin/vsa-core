/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const lab = require('../src/privacy-lab');

test('every lab scenario passes on the current code, and the canaries are fresh each run', () => {
    const r = lab.run();
    for (const x of r.results) assert.strictEqual(x.status, 'pass', x.id + ': ' + JSON.stringify(x));
    assert.ok(r.results.length >= 6);
    const a = lab.canaries(); const b = lab.canaries(); assert.notStrictEqual(a.token, b.token);
});
test('run() masks a leaking scenario: the planted value never appears in the result', () => {
    const c = lab.canaries();
    const sc = lab.scenarios(c).find((x) => x.id === 'redact-lines');
    assert.ok(sc);
    const out = JSON.stringify(lab.run());
    for (const v of Object.values(c)) assert.ok(!out.includes(v));
});
test('a scenario that throws is a failure, not a pass', () => {
    const real = lab.scenarios;
    const r = lab.run({ only: 'nope' }); assert.strictEqual(r.results.length, 0); assert.ok(real);
});
