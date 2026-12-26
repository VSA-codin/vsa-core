/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Throw-away module folders for the scanner, store and loader tests.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function tmpDir(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// makeModule(parent, id, { manifest: {...}, files: { 'server.js': '...' } }) -> folder
function makeModule(parent, id, { manifest = {}, files = {} } = {}) {
    const dir = path.join(parent, id);
    fs.mkdirSync(dir, { recursive: true });
    const m = Object.assign({ id, title: 'Test ' + id, version: '1.0.0', entry: 'server.js', view: 'view.js', needs: [], sandbox: { read: [], write: [], data: true } }, manifest);
    fs.writeFileSync(path.join(dir, 'module.json'), JSON.stringify(m, null, 2));
    const all = Object.assign({
        'server.js': "'use strict';\nmodule.exports = { create() { return { handle() { return null; }, stop() {} }; } };\n",
        'view.js': "'use strict';\n(function () { window.vsaModule = { render(el) { el.textContent = 'ok'; } }; })();\n"
    }, files);
    for (const [name, text] of Object.entries(all)) {
        if (text === null) continue;
        fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
        fs.writeFileSync(path.join(dir, name), text);
    }
    return dir;
}

// A stand-in for the system sandbox in tests: starts the module's process the plain way, with the same pipes the real provider has
// (standard input and output carry the framed messages, src/ipc-protocol.js).
function testProvider(onLaunch = null) {
    const { spawn } = require('node:child_process');
    return {
        supported: true,
        status: { level: 'supported', backend: 'test', reasons: [] },
        launch(o) {
            if (onLaunch) onLaunch(o);
            return spawn(process.execPath, o.execArgv.concat([o.childFile]), { env: o.env, stdio: ['pipe', 'pipe', 'pipe'] });
        }
    };
}

module.exports = { tmpDir, makeModule, testProvider };
