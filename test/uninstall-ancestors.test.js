/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
// The check "is the service running?" before an uninstall must not count the commands that started the check itself (doctor --deep, conformance run),
// but must still count a real, unrelated vsa-idle process.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const up = require('../src/uninstall-plan');

test('own parents are not reported as a running service; another vsa-idle process still is', () => {
    const proc = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-proc-')); const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-e-'));
    const put = (pid, ppid, cmd) => { fs.mkdirSync(path.join(proc, String(pid))); fs.writeFileSync(path.join(proc, String(pid), 'stat'), pid + ' (node) S ' + ppid + ' 1 1 0\n'); fs.writeFileSync(path.join(proc, String(pid), 'cmdline'), cmd.split(' ').join('\0')); };
    put(process.pid, 4242, 'node test.js'); put(4242, 4000, 'node bin/vsa-idle.js doctor --deep'); put(4000, 1, 'timeout 100 node bin/vsa-idle.js doctor --deep'); put(5000, 1, 'node bin/vsa-idle.js run');
    const r = up.plan({ dataDir: path.join(empty, 'none'), keyDir: null, appRoot: null, tmp: empty, procRoot: proc, systemdDirs: [], inventory: [] });
    assert.deepStrictEqual(r.running.map((x) => x.pid), [5000]);
});
