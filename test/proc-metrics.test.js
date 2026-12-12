/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const pm = require('../src/proc-metrics');
const { createObservatory } = require('../src/module-observatory');
const { LIMITS } = require('../src/module-host');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const fake = (procs) => ({
    platform: 'linux',
    readFile: (p) => { const m = /^\/proc\/(\d+)\/(stat|status|task\/\d+\/children)$/.exec(p); const e = m && procs[m[1]]; if (!e) throw new Error('ENOENT'); return m[2] === 'stat' ? e.stat : m[2] === 'status' ? e.status : (e.children || ''); },
    readDir: (p) => { const m = /^\/proc\/(\d+)\/task$/.exec(p); if (!m || !procs[m[1]]) throw new Error('ENOENT'); return [m[1]]; }
});
const stat = (name, ut, st) => '1 (' + name + ') S 1 1 1 0 -1 4194560 1 0 0 0 ' + ut + ' ' + st + ' 0 0 20 0 1 0 1 1 1';

test('proc-metrics sums the process and its children, survives odd names and a process that ended', () => {
    const procs = {
        100: { stat: stat('bwrap (x) y', 100, 20), status: 'VmRSS:\t 1000 kB\n', children: '101 102' },
        101: { stat: stat('node', 200, 80), status: 'VmRSS:\t 50000 kB\n', children: '' }
        // 102 is gone
    };
    const r = pm.sample(100, fake(procs));
    assert.deepStrictEqual(r, { rssBytes: 51000 * 1024, cpuSeconds: 4, processes: 2 });
    assert.strictEqual(pm.sample(999, fake(procs)), null);
});

test('proc-metrics gives null off Linux and for a bad pid, and reads numbers only', () => {
    assert.strictEqual(pm.sample(100, { platform: 'win32' }), null);
    for (const bad of [0, 1, -5, 1.5, '12', null]) assert.strictEqual(pm.sample(bad, { platform: 'linux' }), null);
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'proc-metrics.js'), 'utf8');
    assert.ok(!/cmdline|environ|\/fd\b|maps/.test(src.replace(/\/\/.*$/gm, '')), 'it must not read command lines, environments or file lists');
});

test('the observatory shows measured figures when it has them and says "not measured" when it has not', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-obs-'));
    const obs = createObservatory({ dir });
    const mod = [{ id: 'hosting-advisor', title: 'H', version: '1', source: 'bundled', enabled: true, running: true, restartNeeded: false, needs: [], granted: [], network: null, verdict: 'ok', blocks: [], warnings: [] }];
    const without = obs.view(mod);
    assert.strictEqual(without.modules[0].cpu, null); assert.ok(without.notMeasured.includes('cpu') && without.notMeasured.includes('memory'));
    const withIt = obs.view(mod, new Map([['hosting-advisor', { rssBytes: 1048576, cpuSeconds: 1.5, processes: 2 }]]));
    assert.strictEqual(withIt.modules[0].cpu.seconds, 1.5); assert.strictEqual(withIt.modules[0].memory.rssBytes, 1048576);
    assert.ok(!withIt.notMeasured.includes('cpu') && !withIt.notMeasured.includes('memory'));
    assert.ok(withIt.notMeasured.includes('connectionsActuallyMade'), 'what is still not measured stays listed');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('every module process gets a heap cap', () => {
    assert.strictEqual(LIMITS.heapMb, 256);
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'module-host.js'), 'utf8');
    assert.ok(src.includes("'--max-old-space-size=' + LIMITS.heapMb"));
});
