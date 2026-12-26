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
const { create } = require('../modules/community-game-db/server');
const G = require('../modules/community-game-db/gamedb');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-gdb-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
function harness(dir = fs.mkdtempSync(path.join(tmp, 'd-'))) {
    const mod = create({ moduleData: dir, deps: { now: () => 1000 } });
    return { mod, dir, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}
const pair = () => { const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519'); const der = publicKey.export({ format: 'der', type: 'spki' }); return { privateKey, raw: der.subarray(der.length - 32).toString('base64'), pem: publicKey.export({ format: 'pem', type: 'spki' }) }; };
const ds = (extra = {}) => Object.assign({ format: G.FORMAT, name: 'Test set', version: '1', license: 'CC-BY-4.0', publisher: 'Someone', entries: [
    { appid: 10, field: 'deck', value: 'playable', status: 'community', source: 'forum post', date: '2026-11-01' }, { appid: 10, field: 'linux', value: 'proton', status: 'verified', source: 'own test', date: '2026-11-02' }, { appid: 20, field: 'tag', value: 'coop', status: 'community', source: 'wiki', date: null }] }, extra);
const sign = (d, key) => Object.assign({}, d, { signature: crypto.sign(null, Buffer.from(G.canonical(G.parseDataset(JSON.stringify(d))), 'utf8'), key).toString('base64') });

test('an unsigned dataset is imported as "unsigned"; every entry keeps source, status, date and the dataset license', async () => {
    const h = harness();
    const r = await h.post('import', { text: JSON.stringify(ds()) }); assert.strictEqual(r.dataset.trust, 'unsigned'); assert.strictEqual(r.dataset.entries, 3);
    const l = await h.post('lookup', { appid: 10 });
    assert.deepStrictEqual(l.rows.map((x) => [x.field, x.value, x.status, x.source, x.date, x.license, x.trust]), [['deck', 'playable', 'community', 'forum post', '2026-11-01', 'CC-BY-4.0', 'unsigned'], ['linux', 'proton', 'verified', 'own test', '2026-11-02', 'CC-BY-4.0', 'unsigned']]);
    assert.strictEqual((await h.post('lookup', { appid: 999 })).rows.length, 0);
});

test('a signature counts only against a key you added; a wrong signature is refused; removing the key removes "verified"', async () => {
    const h = harness(); const k = pair(); const other = pair();
    const signed = sign(ds(), k.privateKey);
    await assert.rejects(h.post('import', { text: JSON.stringify(signed) }), (e) => e.status === 400 && /signature does not match/.test(e.message), 'no key added yet');
    await h.post('key/add', { key: k.raw, label: 'Publisher' });
    await assert.rejects(h.post('key/add', { key: k.pem, label: 'Same' }), (e) => e.status === 409);
    assert.strictEqual((await h.post('import', { text: JSON.stringify(signed) })).dataset.trust, 'verified');
    const tampered = JSON.parse(JSON.stringify(signed)); tampered.entries[0].value = 'unsupported';
    await assert.rejects(h.post('import', { text: JSON.stringify(tampered) }), (e) => e.status === 400);
    await assert.rejects(h.post('import', { text: JSON.stringify(sign(ds({ version: '2' }), other.privateKey)) }), (e) => e.status === 400);
    assert.strictEqual((await h.get('state')).datasets[0].trust, 'verified');
    await h.post('key/remove', { id: (await h.get('state')).keys[0].id });
    assert.strictEqual((await h.get('state')).datasets[0].trust, 'invalid', 'its key is gone, so it is no longer verified');
});

test('importing a dataset with the same name replaces it; limits; delete', async () => {
    const h = harness();
    await h.post('import', { text: JSON.stringify(ds()) });
    const r = await h.post('import', { text: JSON.stringify(ds({ version: '2', entries: [ds().entries[0]] })) }); assert.strictEqual(r.replaced, true);
    assert.strictEqual((await h.get('state')).datasets.length, 1); assert.strictEqual((await h.get('state')).datasets[0].entries, 1);
    for (let i = 0; i < G.MAX_DATASETS - 1; i++) await h.post('import', { text: JSON.stringify(ds({ name: 'S' + i })) });
    await assert.rejects(h.post('import', { text: JSON.stringify(ds({ name: 'one too many' })) }), /At most/);
    await h.post('delete', { id: (await h.get('state')).datasets[0].id }); assert.strictEqual((await h.get('state')).datasets.length, G.MAX_DATASETS - 1);
    await assert.rejects(h.post('delete', { id: 'nope' }), (e) => e.status === 404);
});

test('conflicting values from two datasets are both shown and flagged', async () => {
    const h = harness();
    await h.post('import', { text: JSON.stringify(ds()) });
    await h.post('import', { text: JSON.stringify(ds({ name: 'Other', entries: [{ appid: 10, field: 'deck', value: 'unsupported', status: 'disputed', source: 'a video', date: '2026-11-05' }] })) });
    const l = await h.post('lookup', { appid: 10 }); assert.deepStrictEqual(l.conflicts, [{ field: 'deck', values: ['playable', 'unsupported'] }]); assert.strictEqual(l.rows.filter((x) => x.field === 'deck').length, 2);
});

test('a bad dataset changes nothing: wrong format, missing license/source, bad values, duplicates, bad dates, text instead of values', async () => {
    const h = harness(); await h.post('import', { text: JSON.stringify(ds()) });
    const before = JSON.stringify(await h.get('state'));
    const e0 = ds().entries[0];
    const bad = [{ format: 'x' }, { license: '' }, { version: '' }, { entries: [Object.assign({}, e0, { source: '' })] }, { entries: [Object.assign({}, e0, { value: 'great' })] }, { entries: [Object.assign({}, e0, { field: 'price' })] }, { entries: [e0, e0] }, { entries: [Object.assign({}, e0, { date: '2026-13-40' })] }, { entries: [Object.assign({}, e0, { appid: 0 })] }, { entries: 'no' }, { signature: 'not base64!' }];
    for (const b of bad) await assert.rejects(h.post('import', { text: JSON.stringify(Object.assign(ds({ name: 'Bad' }), b)) }), (e) => e.status === 400, JSON.stringify(b).slice(0, 50));
    await assert.rejects(h.post('import', { text: '{not json' }), (e) => e.status === 400);
    await assert.rejects(h.post('import', { text: 'x'.repeat(1600000) }), (e) => e.status === 413 || e.status === 400);
    assert.strictEqual(JSON.stringify(await h.get('state')), before);
    const tag = await h.post('import', { text: JSON.stringify(ds({ name: 'Markup', entries: [{ appid: 5, field: 'note', value: '<script>x</script> hello', status: 'unknown', source: 's' }] })) });
    assert.ok(!(await h.post('lookup', { appid: 5 })).rows[0].value.includes('<'), 'plain text only'); assert.ok(tag.dataset);
});

test('state and trust survive a restart; keys must be Ed25519', async () => {
    const h = harness(); const k = pair();
    await h.post('key/add', { key: k.pem, label: 'P' }); await h.post('import', { text: JSON.stringify(sign(ds(), k.privateKey)) });
    const again = harness(h.dir); assert.strictEqual((await again.get('state')).datasets[0].trust, 'verified'); assert.strictEqual((await again.get('state')).damaged, false);
    for (const bad of ['', 'AAAA', 'x'.repeat(3000), '-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----']) await assert.rejects(again.post('key/add', { key: bad, label: 'x' }), (e) => e.status === 400);
    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'pem', type: 'spki' });
    await assert.rejects(again.post('key/add', { key: rsa, label: 'rsa' }), /Ed25519/);
    await assert.rejects(again.post('nope', {}), (e) => e.status === 404);
});
