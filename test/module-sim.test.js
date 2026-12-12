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
const { simulate } = require('../src/module-sim');
const bundled = require('../src/bundled-modules');

const SUP = { level: 'supported', backend: 'bwrap', reasons: [] };
const NONE = { level: 'unsupported', reasons: ['no bubblewrap'] };
function mod(manifest) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-sim-'));
    fs.writeFileSync(path.join(d, 'module.json'), JSON.stringify({ id: 'simtest', title: 'T', version: '1.0.0', entry: 'server.js', view: 'view.js', ...manifest }));
    fs.writeFileSync(path.join(d, 'server.js'), "'use strict';\nmodule.exports = { create() { return {}; } };\n");
    fs.writeFileSync(path.join(d, 'view.js'), "'use strict';\nmodule.exports = { render() { return ''; } };\n");
    return d;
}

test('a read-only module can read the community views, cannot reach the internet or secrets, and the answer says it is not proof', () => {
    const r = simulate(mod({ needs: ['farmRead'] }), { providerStatus: SUP });
    assert.ok(r.can.some((c) => /farmRead/.test(c.what)));
    assert.ok(r.cannot.some((c) => /internet/.test(c.what)));
    assert.ok(r.cannot.some((c) => /tokens, passwords/.test(c.what)));
    assert.deepStrictEqual(r.network, []);
    assert.match(r.notProof, /not evidence that the module is safe/);
});
test('"network" shows exactly the broker catalog, nothing else', () => {
    const r = simulate(mod({ needs: ['network'] }), { providerStatus: SUP });
    const { CATALOG } = require('../src/network-broker');
    assert.deepStrictEqual(r.network.map((x) => x.id).sort(), Object.keys(CATALOG).sort());
    assert.ok(r.depends.some((d) => /Network Broker/.test(d.why)));
});
test('needs that policy refuses are listed as "cannot": secrets for a non-built-in module, removed and unknown ones', () => {
    const r = simulate(mod({ needs: ['twofa', 'tokens', 'bogus'] }), { providerStatus: SUP });
    for (const n of ['twofa', 'tokens', 'bogus']) assert.ok(r.cannot.some((c) => c.what === 'use "' + n + '"'), n);
    assert.strictEqual(r.scanVerdict, 'blocked');
});
test('with no system sandbox the answer says the module host would refuse to launch it', () => {
    const r = simulate(mod({ needs: [] }), { providerStatus: NONE });
    assert.strictEqual(r.sandbox.enforced, false); assert.match(r.sandbox.meaning, /refuses to launch/);
});
test('every shipped module can be simulated, and none of them is shown as able to read secrets', () => {
    for (const name of bundled.names()) {
        const r = simulate(bundled.folderOf(name), { providerStatus: SUP, builtin: name === 'twofa' });
        assert.ok(r.id, name);
        if (name !== 'twofa') assert.ok(r.cannot.some((c) => /tokens, passwords/.test(c.what)), name);
    }
});
test('a missing folder does not throw', () => { const r = simulate('/nonexistent-vsa-folder', { providerStatus: SUP }); assert.strictEqual(r.scanVerdict, 'blocked'); });
