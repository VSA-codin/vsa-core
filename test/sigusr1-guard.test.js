/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawn } = require('node:child_process');

const GUARD = path.join(__dirname, '..', 'src', 'sigusr1-guard.js');
const skip = process.platform === 'win32' ? 'Windows has no SIGUSR1' : false;

// starts a process (with or without the guard), sends it SIGUSR1 the way a module could (process._debugProcess), returns what it printed on stderr
function probe(withGuard) {
    return new Promise((resolve) => {
        const code = (withGuard ? "require(" + JSON.stringify(GUARD) + ").install();" : '') + "process.stdout.write('ready\\n'); setTimeout(() => process.exit(0), 1500);";
        const child = spawn(process.execPath, ['--inspect-port=0', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
        let err = '';
        child.stderr.on('data', (d) => { err += d; });
        child.stdout.on('data', () => { try { process._debugProcess(child.pid); } catch (e) { err += 'ERR ' + e.message; } });
        child.on('exit', () => resolve(err));
    });
}

test('without the guard a SIGUSR1 opens the Node debugger (so the check below can fail)', { skip }, async () => {
    assert.match(await probe(false), /Debugger listening/);
});

test('with the guard the same signal opens nothing', { skip }, async () => {
    assert.doesNotMatch(await probe(true), /Debugger listening/);
});

test('the program installs the guard first, before it loads anything else', () => {
    const src = require('node:fs').readFileSync(path.join(__dirname, '..', 'bin', 'vsa-idle.js'), 'utf8');
    const firstRequire = src.indexOf('require(');
    assert.ok(firstRequire > 0);
    assert.ok(src.startsWith("#!/usr/bin/env node") && src.slice(firstRequire).startsWith("require('../src/sigusr1-guard').install()"));
});
