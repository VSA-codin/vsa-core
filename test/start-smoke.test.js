/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// A real start of `vsa-idle run` with the web panel on and one fake saved login. It exists because a reference to a variable that is not in
// scope inside startPanel (v0.94.0: "eventBus is not defined") passed `node --check` and every unit test, and only crashed the service on a
// real start. The fake login is refused by the token check locally, so nothing connects to Steam.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'vsa-idle.js');

test('run starts the web panel and the panel modules without a crash', { timeout: 60000 }, async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-smoke-'));
    const xdg = path.join(home, 'xdg');
    fs.mkdirSync(xdg, { recursive: true });
    const env = Object.assign({}, process.env, { HOME: home, XDG_CONFIG_HOME: xdg, VSA_TEST_KEYS: '' });
    delete env.VSA_TEST_KEYS;
    try {
        assert.strictEqual(spawnSync(process.execPath, [BIN, 'vault', 'init'], { env }).status, 0);
        const dir = path.join(xdg, 'vsa-idle');
        const code = `
            const { createStore } = require(${JSON.stringify(path.join(ROOT, 'src', 'store.js'))});
            const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
            const jwt = b({ alg: 'none' }) + '.' + b({ exp: Math.floor(Date.now() / 1000) + 8640000, sub: '76561190000000001', aud: ['client'] }) + '.' + 'x'.repeat(20);
            createStore(${JSON.stringify(dir)}).setToken('smokeacct', jwt);
            require('fs').writeFileSync(${JSON.stringify(path.join(dir, 'config.json'))}, JSON.stringify({ web: { enabled: true, port: ${20000 + Math.floor(Math.random() * 20000)} } }));`;
        assert.strictEqual(spawnSync(process.execPath, ['-e', code], { env }).status, 0);
        for (const name of ['farm-insights', 'resource-history', 'rotation-intelligence', 'badge-planner', 'farm-intelligence', 'game-hub', 'dlc-tracker', 'inventory-manager', 'achievement-tracker', 'hosting-advisor', 'workflow-studio', 'game-save-manager', 'game-storage-manager', 'knowledge-base', 'community-game-db', 'reports-studio', 'review-pulse', 'deck-linux-explorer', 'workshop-watch', 'integration-bridge', 'fleet-manager']) spawnSync(process.execPath, [BIN, 'module', 'enable', name], { env });

        const child = spawn(process.execPath, [BIN, 'run'], { env });
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { out += d; });
        const exited = new Promise((resolve) => child.on('exit', (c) => resolve(c)));
        const deadline = Date.now() + 25000;
        while (Date.now() < deadline && !/web panel:/.test(out) && child.exitCode === null) await new Promise((r) => setTimeout(r, 250));
        await new Promise((r) => setTimeout(r, 1500));
        const stillUp = child.exitCode === null;
        child.kill('SIGTERM');
        await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
        if (child.exitCode === null) child.kill('SIGKILL');
        assert.ok(!/is not defined|Cannot access .* before initialization/.test(out), out.slice(-800));
        assert.ok(/web panel:/.test(out), 'the web panel did not start:\n' + out.slice(-800));
        assert.ok(stillUp, 'the program exited on its own:\n' + out.slice(-800));
    } finally { fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
