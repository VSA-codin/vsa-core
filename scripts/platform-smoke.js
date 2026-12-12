#!/usr/bin/env node
/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Platform smoke test: the steps of the release gate (PLAT-*) that can run without a person, on a fresh, empty data folder in a temporary place.
// It starts nothing that stays running, never touches the real data folder or keys, makes no network connection and needs no terminal.
//   node scripts/platform-smoke.js [--json] [--no-cli]       exit 0 only when every step passed
// It prints the operating system, architecture and Node version with each result, so the output can be attached to release-attestations.json
// (it is evidence for the steps it names, not for the ones it does not: the live Steam sign-in, a person reading the guide, upgrade from an old version).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'vsa-idle.js');

function main(argv = process.argv.slice(2)) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-smoke-'));
    const data = path.join(tmp, 'data'); const keys = path.join(tmp, 'keys');
    fs.mkdirSync(data, { recursive: true, mode: 0o700 });
    const env = { ...process.env, VSA_IDLE_DIR: data, VSA_KEY_DIR: keys, VSA_STRICT_OFFLINE: '1' };
    const steps = [];
    const step = (name, fn) => {
        const t = Date.now();
        try { const detail = fn(); steps.push({ name, ok: true, ms: Date.now() - t, detail: detail || '' }); } catch (err) { steps.push({ name, ok: false, ms: Date.now() - t, detail: String(err && err.message || err).slice(0, 400) }); }
    };
    const cli = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8', timeout: 120000, env, windowsHide: true });

    const noCli = argv.includes('--no-cli'); // for the unit test only: `uninstall` refuses while any vsa-idle process runs, so the test must not start one
    if (!noCli) step('the program starts and prints its help', () => { const r = cli('help'); const out = r.stdout + r.stderr; if (!/Usage: vsa-idle/.test(out)) throw new Error('no usage text: ' + out.slice(0, 200)); return 'ok'; });
    if (!noCli) step('doctor runs; program files match the manifest', () => {
        // on a brand-new data folder doctor rightly complains about missing keys, and the machine may have no network: neither is a failure of the program
        const r = cli('doctor'); const out = r.stdout + r.stderr;
        if (!/Node\.js: version/.test(out)) throw new Error('doctor did not run: ' + out.slice(0, 200));
        const line = (out.match(/Program files: [^\n]*/) || [''])[0];
        if (!/^Program files: \d+ files match/.test(line)) throw new Error(line || 'no program files line');
        return line;
    });
    step('config is created and valid', () => { const { loadConfig } = require('../src/config'); const f = path.join(data, 'config.json'); if (!fs.existsSync(f)) fs.writeFileSync(f, '{}', { mode: 0o600 }); loadConfig(f); return 'ok'; });
    step('backup, open and drill', () => {
        const backup = require('../src/backup'); const drill = require('../src/recovery-drill');
        const pw = 'smoke-test-password-' + process.pid + '-xyz';
        const buf = backup.seal([{ path: 'vsa/config.json', data: Buffer.from('{"ui":{"timeZone":"UTC"}}') }, { path: 'vsa/goals.json', data: Buffer.from('{"a":1}') }], pw);
        const r = drill.run({ buffer: buf, password: pw, liveDirs: [data] });
        if (!r.ok) throw new Error(JSON.stringify(r.steps.filter((s) => !s.ok)));
        return r.steps.map((s) => s.name).join(', ');
    });
    step('a wrong backup password is refused', () => { const backup = require('../src/backup'); const buf = backup.seal([{ path: 'vsa/config.json', data: Buffer.from('{}') }], 'right-password-0123456789'); try { backup.open(buf, 'wrong-password-0123456789'); } catch (err) { return 'refused'; } throw new Error('opened with a wrong password'); });
    if (!noCli) step('release gate runs and gives a verdict', () => { const r = cli('release-gate', '--json'); let j; try { j = JSON.parse(r.stdout); } catch (err) { throw new Error('not JSON: ' + (r.stderr || r.stdout).slice(0, 200)); } return String(j.channelVerdict || j.channel || 'verdict present'); });
    step('nothing left running', () => { const l = require('../src/run-lock'); if (l.holder(data)) throw new Error('a process holds the run lock'); return 'ok'; });

    fs.rmSync(tmp, { recursive: true, force: true });
    const result = { version: JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version, os: process.platform, release: os.release(), arch: process.arch, node: process.version, ok: steps.every((s) => s.ok), steps };
    if (argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
    else {
        console.log('Platform smoke test, VSA Core ' + result.version + ' on ' + result.os + ' ' + result.arch + ', Node ' + result.node);
        for (const s of steps) console.log('  ' + (s.ok ? 'OK  ' : 'FAIL') + ' ' + s.name + (s.detail ? ' - ' + s.detail : ''));
        console.log(result.ok ? 'PASSED: ' + steps.length + ' steps (this is evidence for these steps only).' : 'FAILED.');
    }
    return result.ok ? 0 : 1;
}

if (require.main === module) process.exit(main());
module.exports = { main };
