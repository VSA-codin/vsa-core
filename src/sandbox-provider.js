/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The system-level sandbox for modules that do not ship with this program (spec 4.4).
//
// The Node permission model (src/module-host.js) is a second layer, not a wall: it has known gaps, and it does not limit the
// network. A module from outside therefore starts ONLY when this file has proved, on this machine, that it can put the module's
// process into its own namespaces: no network, no view of the processes of the service, no view of the owner's home folder, the
// data folder or the keys, only the files the module needs, and a private /tmp. If it cannot prove that, the module stays off and the
// reason is shown. Nothing here falls back to something weaker.
//
// Levels:  supported    a backend works here and passed the self-test (the only level that lets an outside module start)
//          degraded     tools for namespaces exist but no backend passed the test: nothing starts
//          unsupported  no backend for this system: nothing starts
// Backends: Linux with bubblewrap ("bwrap"). Windows and macOS have none yet (UNSUPPORTED, so outside modules do not run there).
// The self-test needs a real bubblewrap; it was NOT RUN by the author (the build machine has none). The code is written so that
// a failing test means "off", never "on".

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const LEVELS = Object.freeze(['supported', 'degraded', 'unsupported']);

function findOnPath(name, env = process.env, platform = process.platform) {
    if (platform === 'win32') return null;
    for (const dir of String(env.PATH || '/usr/bin:/bin').split(':')) {
        if (!dir || !path.isAbsolute(dir)) continue;
        const file = path.join(dir, name);
        try { fs.accessSync(file, fs.constants.X_OK); if (fs.statSync(file).isFile()) return file; } catch (err) { /* next */ }
    }
    return null;
}

const exists = (p) => { try { fs.accessSync(p); return true; } catch (err) { return false; } };

// Pure: the argument list for bubblewrap. Everything not listed here does not exist inside.
//   read / write: folders from the module's manifest plus its own data folder (already expanded, absolute)
//   env: the small environment the module gets (nothing else is passed; there is no inherited variable)
function bwrapArgs({ nodePath, childFile, execArgv = [], read = [], write = [], env = {}, exist = exists, ipcChannel = false }) {
    const args = ['--unshare-user', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try', '--unshare-net',
        '--die-with-parent', '--new-session', '--cap-drop', 'ALL', '--clearenv',
        '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp'];
    // the runtime: system libraries and the node program, read-only
    for (const dir of ['/usr', '/lib', '/lib64', '/bin', '/sbin']) if (exist(dir)) args.push('--ro-bind', dir, dir);
    const nodeReal = (() => { try { return fs.realpathSync(nodePath); } catch (err) { return nodePath; } })();
    if (!/^\/(usr|bin|sbin|lib)/.test(nodeReal)) args.push('--ro-bind', path.dirname(nodeReal), path.dirname(nodeReal));
    const seen = new Set();
    for (const p of read) if (path.isAbsolute(p) && !seen.has(p) && exist(p)) { seen.add(p); args.push('--ro-bind', p, p); }
    for (const p of write) if (path.isAbsolute(p) && !seen.has(p) && exist(p)) { seen.add(p); args.push('--bind', p, p); }
    // (a module talks to the program over its standard input and output, see src/ipc-protocol.js; the Node message channel is only for the self-test)
    const full = Object.assign({ HOME: '/tmp', TMPDIR: '/tmp' }, ipcChannel ? { NODE_CHANNEL_FD: '3', NODE_CHANNEL_SERIALIZATION_MODE: 'json' } : {}, env);
    for (const [k, v] of Object.entries(full)) if (typeof v === 'string' && /^[A-Z_][A-Z0-9_]*$/.test(k) && !/[\0]/.test(v)) args.push('--setenv', k, v);
    args.push('--', nodeReal, ...execArgv, childFile);
    return args;
}

// What the self-test program checks inside the sandbox. It prints one JSON line to stdout.
// "allowed" are the folders that are bound in on purpose (the folder of the node program, which may live under /home):
// /home and /root may exist only as the parents of those folders, and nothing else may be visible below them.
function probeScript(allowed = [], roots = ['/home', '/root']) {
    return [
        "const fs=require('fs'),os=require('os'),path=require('path');const r={};const ALLOWED=" + JSON.stringify(allowed) + ",ROOTS=" + JSON.stringify(roots) + ";",
        "r.noNet=Object.entries(os.networkInterfaces()).every(([n,l])=>n==='lo'||l.every(a=>a.internal));",
        "try{r.procs=fs.readdirSync('/proc').filter(n=>/^\\d+$/.test(n)).length}catch(e){r.procs=-1}",
        "const under=(p,a)=>p===a||p.startsWith(a+'/');",
        "function leaks(d,n){if(n>40)return 1;let c=0;let l;try{l=fs.readdirSync(d)}catch(e){return 0}",
        "for(const e of l){const f=path.join(d,e);if(ALLOWED.some(a=>under(f,a)))continue;if(ALLOWED.some(a=>under(a,f))){c+=leaks(f,n+1);continue}c++}return c}",
        "r.noHome=ROOTS.every(d=>leaks(d,0)===0);",
        "r.noEtcShadow=!fs.existsSync('/etc/shadow');",
        "try{fs.writeFileSync('/tmp/x','1');r.tmp=true}catch(e){r.tmp=false}",
        "try{fs.writeFileSync('/usr/x','1');r.usrWritable=true}catch(e){r.usrWritable=false}",
        "console.log(JSON.stringify(r));"
    ].join('');
}
const PROBE = probeScript([]);

function judge(probe) {
    const reasons = [];
    if (!probe || typeof probe !== 'object') return ['the self-test program gave no answer'];
    if (probe.noNet !== true) reasons.push('the sandbox still has a network interface');
    if (!(probe.procs >= 0 && probe.procs <= 8)) reasons.push('the sandbox sees other processes (' + probe.procs + ')');
    if (probe.noHome !== true) reasons.push('the sandbox can see /home or /root');
    if (probe.noEtcShadow !== true) reasons.push('the sandbox can see /etc/shadow');
    if (probe.tmp !== true) reasons.push('the sandbox has no private /tmp');
    if (probe.usrWritable !== false) reasons.push('the sandbox can write to /usr');
    return reasons;
}

// Looks at this machine and runs the self-test. Returns { level, backend, reasons, bwrap }. `run` and `which` are replaceable for tests.
function detect({ platform = process.platform, env = process.env, which = findOnPath, run = spawnSync, nodePath = process.execPath, root = ROOT } = {}) {
    if (platform !== 'linux') {
        return { level: 'unsupported', backend: null, reasons: ['there is no system-level sandbox for ' + platform + ' yet; modules from outside do not run here'], bwrap: null };
    }
    const bwrap = which('bwrap', env, platform);
    if (!bwrap) {
        const hasUnshare = Boolean(which('unshare', env, platform));
        return {
            level: hasUnshare ? 'degraded' : 'unsupported', backend: null, bwrap: null,
            reasons: ['bubblewrap ("bwrap") is not installed; install it (Debian/Ubuntu: sudo apt install bubblewrap) to run modules from outside']
        };
    }
    const args = bwrapArgs({ nodePath, childFile: '-e', execArgv: [], read: [], write: [], env: {} });
    const nodeReal = (() => { try { return fs.realpathSync(nodePath); } catch (err) { return nodePath; } })();
    const allowed = /^\/(usr|bin|sbin|lib)/.test(nodeReal) ? [] : [path.dirname(nodeReal)];
    // the probe replaces the child file: "node -e PROBE"
    const cut = args.length - 1; // the last element is the child file slot ("-e")
    const full = args.slice(0, cut).concat(['-e', probeScript(allowed)]);
    let result;
    try { result = run(bwrap, full, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } }); } catch (err) { result = { error: err }; }
    if (!result || result.error || result.status !== 0) {
        const why = result && result.error ? result.error.code || result.error.message : 'exit ' + (result && result.status) + (result && result.stderr ? ': ' + String(result.stderr).trim().split('\n').slice(-1)[0].slice(0, 160) : '');
        return { level: 'degraded', backend: null, bwrap, reasons: ['bubblewrap is installed but the self-test could not run (' + why + '); user namespaces may be switched off on this system'] };
    }
    let probe = null;
    try { probe = JSON.parse(String(result.stdout).trim().split('\n').pop()); } catch (err) { /* judged below */ }
    const reasons = judge(probe);
    if (reasons.length) return { level: 'degraded', backend: null, bwrap, reasons };
    return { level: 'supported', backend: 'bwrap', bwrap, reasons: [] };
}

// A provider object for the module host: { status, supported, launch(opts) }.
function createProvider(status, { spawn = require('child_process').spawn } = {}) {
    const supported = status.level === 'supported' && status.backend === 'bwrap';
    return {
        status,
        supported,
        // Starts the module's process inside the sandbox; its standard input and output carry the framed messages (src/ipc-protocol.js).
        launch({ nodePath, childFile, execArgv, read, write, env }) {
            if (!supported) throw new Error('no system-level sandbox is available: ' + status.reasons.join('; '));
            const args = bwrapArgs({ nodePath, childFile, execArgv, read, write, env });
            return spawn(status.bwrap, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin' } });
        }
    };
}

let cached = null;
// The provider for this machine, tested once per process.
function getProvider() {
    if (!cached) cached = createProvider(detect());
    return cached;
}
function resetProvider() { cached = null; }

module.exports = { detect, bwrapArgs, judge, createProvider, getProvider, resetProvider, findOnPath, LEVELS, PROBE, probeScript };
