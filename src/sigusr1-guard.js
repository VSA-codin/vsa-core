/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Node starts its debugger (an open inspector port on 127.0.0.1:9229, which gives full control of the process) when the process receives SIGUSR1,
// and `process._debugProcess(pid)` lets any process of the same user send that signal. A module running only under the Node permission model
// (no system sandbox: bundled modules, or any module on a system without bubblewrap) could therefore open the Core's inspector and take it over.
// Installing a listener for SIGUSR1 stops Node from starting the debugger on that signal (checked on Node 22: no "Debugger listening" appears).
// This must run in the Core before any module is started. It does nothing on Windows, which has no SIGUSR1.

let installed = false;
let received = 0;

function install(onSignal) {
    if (installed || process.platform === 'win32') return false;
    process.on('SIGUSR1', () => { received += 1; if (typeof onSignal === 'function') onSignal(received); });
    installed = true;
    return true;
}

module.exports = { install, count: () => received };
