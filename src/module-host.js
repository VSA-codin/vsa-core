/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Runs a panel module in its own process, under the Node permission model, and serves it a short list of capabilities.
//
// What this changes compared with loading the module into the main process (which the program no longer does):
//  - the module cannot read the data folder (tokens.json), the folder with the encryption keys, or any file its manifest did
//    not list; it can write only into the folders listed as "write"; it cannot start programs or workers;
//  - the encryption keys exist only in the main process: a module gets answers (a Guard code, yes/no flags, "copy the sessions
//    now"), never the secret files, and the web sessions (cookies) of the accounts never reach it at all;
//  - a capability the owner did not grant (config.json: modules[].grant) fails with 403.
// What it does NOT change: the module still has the network unless the system-level sandbox is used (the permission model does not restrict it; the Network Broker, src/network-broker.js, is the way a bundled module reaches the internet) and the login tokens
// of the "tokens" capability if you grant it (the 2FA page needs one to sign the account in). A module you do not trust should
// not be listed at all.

const path = require('path');
const { JIT_OPERATIONS } = require('./jit');
const flow = require('./flow');
const { FLOW_EXEMPT } = flow;
const { PROTOCOL_VERSION, MAX_FRAME, encodeFrame, createFrameReader, validateFromModule, checkJson, createRateLimiter } = require('./ipc-protocol');
const fs = require('fs');
const os = require('os');

const CHILD_FILE = path.join(__dirname, 'module-child.js');
const PROTOCOL_FILE = path.join(__dirname, 'ipc-protocol.js'); // the child reads this one file besides itself
const OFFLINE_FILE = path.join(__dirname, 'offline.js'); // and, in Strict Offline, this one (the guard)
const ROOT = path.join(__dirname, '..');
const REQUEST_TIMEOUT_MS = 90000;
const START_TIMEOUT_MS = 15000;
const MAX_RESTARTS = 5;
const RESTART_WINDOW_MS = 10 * 60 * 1000;
// Read-only capabilities (farmRead, statsRead, accountStatusRead) answer with plain numbers, public names and opaque ids; they change nothing.
const CAPABILITIES = Object.freeze(['profileNames', 'sessions', 'twofa', 'farmRead', 'statsRead', 'accountStatusRead', 'resourceRead', 'fileRead', 'gameMetadata', 'events', 'network', 'deliver']);
// The calls a module may make, per capability: the host answers these and nothing else (anything else is 404, whatever the object holds).
const CAPABILITY_METHODS = Object.freeze({
    profileNames: Object.freeze([null]), // the capability is itself one function
    sessions: Object.freeze(['list', 'renew', 'exportSessions']),
    // the 2FA service of the program (src/twofa-service.js): list, set-up state, ONE code on request, begin/finish/cancel a set-up. No token, no secret.
    twofa: Object.freeze(['state', 'codes', 'code', 'begin', 'finish', 'cancel']),
    farmRead: Object.freeze(['list']),
    statsRead: Object.freeze(['summary']),
    accountStatusRead: Object.freeze(['list']),
    resourceRead: Object.freeze(['profile', 'snapshot']),
    // the File Access Broker (src/file-broker.js): list and read pieces of files inside the folders the owner chose; nothing is written
    fileRead: Object.freeze(['roots', 'list', 'read']),
    // Shared Intelligence (src/shared-intelligence.js): public game names and an owner count; read only
    gameMetadata: Object.freeze(['get', 'search', 'status']),
    events: Object.freeze(['publish', 'recent']),
    // the Network Broker (src/network-broker.js): catalog endpoints only, no addresses
    network: Object.freeze(['request', 'blockedUntil']),
    // the Destination Broker (src/destination-broker.js): send a message you built and signed to a destination the OWNER named; no address, no answer body
    deliver: Object.freeze(['list', 'send'])
});
// A module from outside can hold only these, whatever its manifest or the config says.
const COMMUNITY_CAPABILITIES = Object.freeze(['farmRead', 'statsRead', 'accountStatusRead']);
const MAX_CAP_ARGS_BYTES = 4096;
const MAX_CAP_RESULT_BYTES = 512 * 1024;
// Limits of the protocol (src/ipc-protocol.js): none of them can be raised by a module.
const LIMITS = Object.freeze({
    parallel: 4,            // requests running in the module at once; more wait in the queue
    pending: 32,            // running + waiting; more are refused with 429
    capInFlight: 8,         // capability calls of the module being answered at once
    capCallsPer10s: 400,    // per capability name
    capTimeoutMs: 60000,    // one capability call
    messagesPer10s: 3000,   // all messages of the module; more is a protocol violation
    logsPer10s: 100,        // log lines; the rest are dropped
    heapMb: 256,            // V8 old-space limit of the module's process (--max-old-space-size): a module that needs more is stopped by Node, not by us
    frameMs: 10000          // a frame that was started must be complete within this time
});

// With "lazyModules" a module's process starts at its first request and is ended after this much silence (it starts again at the next one).
const IDLE_STOP_MS = 10 * 60 * 1000;

// The flag that turns the permission model on, or null when this Node cannot (then isolation is refused, not skipped).
function permissionFlags(flags = process.allowedNodeEnvironmentFlags) {
    const on = ['--permission', '--experimental-permission'].find((f) => flags.has(f));
    return on ? { on, addons: flags.has('--allow-addons') } : null;
}

// Folders the module may touch, from its manifest "sandbox": { read: [...], write: [...], addons: bool }.
// Placeholders: {MODULE} the module folder, {ROOT} this program's folder, {R4R_DATA}, {R4R_CONTROL}. Relative paths start at the module folder.
// "data": true gives the module ONE folder of its own, <data folder>/modules/<id>, for reading and writing (its history, its presets).
// It lives outside the program folder, so an update does not remove it, and the module cannot reach anything next to it (tokens.json, keys).
function sandboxPaths(manifestSandbox, { dir, options = {}, env = process.env, home = os.homedir(), id = null, dataRoot = null }) {
    const sb = manifestSandbox && typeof manifestSandbox === 'object' ? manifestSandbox : {};
    const resolved = require('./paths').resolveDirs({ env, home, root: ROOT });
    const vars = {
        MODULE: dir,
        ROOT,
        R4R_DATA: options.dataDir ? path.resolve(options.dataDir) : resolved.r4rApp,
        R4R_CONTROL: options.controlDir ? path.resolve(options.controlDir) : resolved.r4rControl
    };
    const expand = (p) => {
        if (typeof p !== 'string' || !p || p.length > 300 || /[\0,]/.test(p)) throw new Error('a sandbox path is not valid.');
        const text = p.replace(/\{(MODULE|ROOT|R4R_DATA|R4R_CONTROL)\}/g, (m, name) => vars[name]);
        if (/[{}]/.test(text)) throw new Error('unknown placeholder in the sandbox path "' + p + '".');
        return path.resolve(dir, text);
    };
    const list = (value) => (Array.isArray(value) ? value : []).slice(0, 20).map(expand);
    const read = [CHILD_FILE, PROTOCOL_FILE, OFFLINE_FILE, dir, path.join(ROOT, 'node_modules'), path.join(ROOT, 'package.json')].concat(list(sb.read));
    const write = list(sb.write);
    let moduleData = null;
    if (sb.data === true && dataRoot && id) {
        if (!/^[a-z][a-z0-9-]{1,23}$/.test(id)) throw new Error('the module id is not valid for a data folder.');
        moduleData = path.join(path.resolve(dataRoot), 'modules', id);
        read.push(moduleData);
        write.push(moduleData);
    }
    return { read: [...new Set(read)], write: [...new Set(write)], addons: sb.addons === true, vars, moduleData };
}

function childEnv(vars, env = process.env) {
    const out = { R4R_DATA_DIR: vars.R4R_DATA, R4R_CONTROL_DIR: vars.R4R_CONTROL, VSA_MODULE_CHILD: '1' };
    if (env.VSA_STRICT_OFFLINE === '1') out.VSA_STRICT_OFFLINE = '1'; // the module process gets the same network guard (src/offline.js)
    // only what a child needs to find its home and time zone; nothing about keys, credentials or the data folder
    for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'TZ', 'LANG']) if (env[name] !== undefined) out[name] = env[name];
    return out;
}

// caps: { profileNames: () -> [[login, name]], sessions: {...}, tokens: {...}, guard: {...} } (the real ones, main process).
// Returns { handle, stop } or throws when the module cannot be isolated.
function startModule({ id, dir, entryFile, options = {}, manifestSandbox = null, grants = [], caps = {}, log = null, env = process.env, execPath = process.execPath, spawnFn = null, requestTimeoutMs = REQUEST_TIMEOUT_MS, frameTimeoutMs = LIMITS.frameMs, dataRoot = null, provider = null, community = false, jit = null, events = null, lazy = false, idleStopMs = IDLE_STOP_MS }) {
    const flags = permissionFlags();
    if (!flags) throw new Error('this Node.js has no permission model (Node.js 22.13 or newer is needed). The module was not started; there is no way to run it without isolation. Update Node.js.');
    const paths = sandboxPaths(manifestSandbox, { dir, options, env, id, dataRoot });
    if (paths.addons && !flags.addons) throw new Error('this module needs native addons and this Node.js cannot allow them under the permission model.');

    for (const folder of paths.write) fs.mkdirSync(folder, { recursive: true, mode: 0o700 }); // a sandbox cannot create its own parent folder
    const execArgv = [flags.on]
        .concat(paths.read.map((p) => '--allow-fs-read=' + p))
        .concat(paths.write.map((p) => '--allow-fs-write=' + p))
        .concat(paths.addons ? ['--allow-addons'] : [])
        .concat(['--max-old-space-size=' + LIMITS.heapMb]);
    const granted = grants.filter((g) => CAPABILITIES.includes(g) && (!community || COMMUNITY_CAPABILITIES.includes(g)));
    const spawn = spawnFn || require('child_process').spawn;

    let child = null;
    const idleEnded = new WeakSet(); // processes ended on purpose because nothing asked for them (not a crash)
    let idleTimer = null;
    let ready = null;
    let stopped = false;
    let counter = 1;
    const pending = new Map();   // request id -> { resolve, reject, timer, frame, sent }
    const queue = [];            // ids of requests not yet sent to the module
    let running = 0;             // requests sent and not yet answered
    const late = new Set();      // ids we gave up on (time out, cancel): a late answer is dropped, it is not a violation
    const starts = [];
    let stderr = '';
    // per process
    let lastCapId = 0;
    let capInFlight = 0;
    const capRate = createRateLimiter({ limit: LIMITS.capCallsPer10s, windowMs: 10000 });
    const msgRate = createRateLimiter({ limit: LIMITS.messagesPer10s, windowMs: 10000 });
    const logRate = createRateLimiter({ limit: LIMITS.logsPer10s, windowMs: 10000 });

    const say = (level, text) => { if (log && typeof log[level] === 'function') log[level]('module ' + id + ': ' + text); };
    const validStatus = (s) => (Number.isInteger(s) && s >= 100 && s <= 599 ? s : undefined);
    const errorBody = (err, fallback = 'failed') => ({ message: String(err && err.message ? err.message : fallback).slice(0, 300), status: validStatus(err && err.status), code: err && typeof err.code === 'string' && err.code.length <= 40 ? err.code : undefined, retryAt: err && Number.isFinite(err.retryAt) && err.retryAt >= 0 ? err.retryAt : undefined });

    function reject(error) {
        for (const call of pending.values()) { clearTimeout(call.timer); call.reject(error); }
        pending.clear();
        queue.length = 0;
        running = 0;
        late.clear();
    }

    // The one way to write to the module: a validated, size-limited frame. A module that does not read (its pipe fills up) is stopped.
    function send(message) {
        const c = child;
        if (!c || !c.stdin || c.stdin.destroyed || !c.stdin.writable) throw Object.assign(new Error('The module is not reachable.'), { status: 503 });
        const frame = encodeFrame(Object.assign({ v: PROTOCOL_VERSION }, message), MAX_FRAME);
        if (c.stdin.writableLength > 2 * MAX_FRAME) { violation(c, 'the module does not read its messages'); throw Object.assign(new Error('The module is not reachable.'), { status: 503 }); }
        c.stdin.write(frame);
    }

    // A message the module may not send. Only the module is stopped; the reason is a fixed text, never the data.
    function violation(proc, reason) {
        if (proc !== child) return;
        say('warn', 'protocol violation (' + reason + '); the module was stopped');
        try { proc.kill(); } catch (err) { /* already gone */ }
    }

    const withTimeout = (promise, ms) => new Promise((resolve, rejectTimeout) => {
        const timer = setTimeout(() => rejectTimeout(Object.assign(new Error('The call took too long.'), { status: 504 })), ms);
        Promise.resolve(promise).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); rejectTimeout(e); });
    });

    async function serveCapability(m) {
        const proc = child;
        const reply = (body) => {
            if (proc !== child) return;
            try {
                send(Object.assign({ t: 'cap-res', id: m.id }, body.ok ? { ok: true, value: body.value } : { ok: false, error: body.error }));
            } catch (err) {
                if (err && err.code === 'FRAME_TOO_LARGE') { try { send({ t: 'cap-res', id: m.id, ok: false, error: { message: 'The answer is too large.', status: 502 } }); } catch (e) { /* module gone */ } }
            }
        };
        const started = Date.now();
        let status = 200;
        // the name is the module's own text: it is logged only when it looks like a capability name
        const logName = /^[A-Za-z][A-Za-z0-9]{0,31}(\.[A-Za-z][A-Za-z0-9]{0,31})?$/.test(m.name) ? m.name : '(invalid name)';
        if (capInFlight >= LIMITS.capInFlight) { status = 429; reply({ ok: false, error: { message: 'Too many calls at once.', status: 429 } }); say('warn', 'capability ' + logName + ' answered 429 (too many at once)'); return; }
        const rateKey = String(m.name).split('.')[0];
        if (!capRate(rateKey)) { status = 429; reply({ ok: false, error: { message: 'Too many calls; slow down.', status: 429 } }); return; }
        capInFlight++;
        try {
            const parts = String(m.name).split('.');
            if (parts.length > 2) throw Object.assign(new Error('Unknown capability.'), { status: 404 });
            const [group, method] = parts;
            if (!Object.prototype.hasOwnProperty.call(CAPABILITY_METHODS, group)) throw Object.assign(new Error('Unknown capability.'), { status: 404 });
            if (!granted.includes(group)) throw Object.assign(new Error('This module was not granted "' + group + '".'), { status: 403 });
            // a sensitive operation needs a live, single-use consent made by the panel user a moment ago (src/jit.js); a module cannot make its own
            if (jit && Object.prototype.hasOwnProperty.call(JIT_OPERATIONS, m.name) && !jit.consume({ module: id, op: m.name, account: typeof m.args[0] === 'string' ? m.args[0] : '' })) {
                throw Object.assign(new Error('This operation needs your confirmation in the panel right now.'), { status: 403, code: 'jit-required' });
            }
            // only the listed methods, never a name the object happens to have (constructor, toString, ...)
            if (!CAPABILITY_METHODS[group].includes(method === undefined ? null : method)) throw Object.assign(new Error('Unknown capability.'), { status: 404 });
            const target = method === undefined ? caps[group] : (caps[group] || {})[method];
            if (typeof target !== 'function') throw Object.assign(new Error('Unknown capability.'), { status: 404 });
            const args = m.args;
            if (args.length > 4 || JSON.stringify(args).length > MAX_CAP_ARGS_BYTES) throw Object.assign(new Error('The request is too large.'), { status: 413 });
            const raw = await withTimeout(target.apply(caps[group], args), LIMITS.capTimeoutMs);
            // revoked while this call ran: the answer is dropped, the module never sees it
            if (!granted.includes(group)) throw Object.assign(new Error('This permission was withdrawn.'), { status: 403, code: 'revoked' });
            const text = raw === undefined ? undefined : JSON.stringify(raw);
            const value = text === undefined ? undefined : JSON.parse(text);
            if (value !== undefined && text.length > MAX_CAP_RESULT_BYTES) throw Object.assign(new Error('The answer is too large.'), { status: 502 });
            if (value !== undefined && checkJson(value) !== null) throw Object.assign(new Error('The answer is not plain data.'), { status: 502 });
            // the data-flow policy (src/flow.js): a module that is not meant to handle real ids or secrets is never told them, whatever the capability returned
            if (value !== undefined && !FLOW_EXEMPT.includes(group)) {
                const verdict = flow.check('module-result', value);
                if (!verdict.ok) { say('warn', 'capability ' + logName + ' answer withheld by the data-flow policy (' + verdict.class + ')'); throw Object.assign(new Error('The answer was withheld by the data-flow policy.'), { status: 502, code: 'flow-blocked' }); }
            }
            reply({ ok: true, value: value === undefined ? null : value });
        } catch (err) {
            const body = errorBody(err);
            status = body.status || 500;
            reply({ ok: false, error: body });
        } finally {
            capInFlight--;
            // only names, status and time: never the arguments or the answer
            if (status >= 400) say('warn', 'capability ' + logName + ' answered ' + status + ' (' + (Date.now() - started) + ' ms)');
        }
    }

    function finish(requestId) {
        const call = pending.get(requestId);
        if (!call) return null;
        pending.delete(requestId);
        clearTimeout(call.timer);
        if (call.sent) running = Math.max(0, running - 1);
        pump();
        return call;
    }

    // Sends waiting requests while fewer than LIMITS.parallel are running in the module.
    function pump() {
        while (running < LIMITS.parallel && queue.length) {
            const requestId = queue.shift();
            const call = pending.get(requestId);
            if (!call) continue;
            try { send(call.frame); call.sent = true; running++; } catch (err) {
                pending.delete(requestId);
                clearTimeout(call.timer);
                call.reject(Object.assign(new Error('The module is not reachable.'), { status: 503 }));
            }
        }
    }

    function giveUp(requestId) {
        const call = finish(requestId);
        if (!call) return;
        late.add(requestId);
        if (late.size > 256) late.delete(late.values().next().value);
        if (call.sent) { try { send({ t: 'cancel', id: requestId }); } catch (err) { /* gone */ } }
    }

    function onMessage(proc, m, signal) {
        if (proc !== child) return;
        if (!msgRate('all')) return violation(proc, 'too many messages');
        const bad = validateFromModule(m);
        if (bad) return violation(proc, bad);
        switch (m.t) {
            case 'ready': signal.ready(); return;
            case 'init-error': signal.fail(new Error(m.message)); return;
            case 'log': if (logRate('log')) say(m.level, String(m.text)); return;
            case 'cap':
                if (m.id <= lastCapId) return violation(proc, 'a repeated or old call id');
                lastCapId = m.id;
                serveCapability(m);
                return;
            case 'res': {
                const call = pending.get(m.id);
                if (!call || !call.sent) {
                    if (late.delete(m.id)) return;
                    return violation(proc, 'an answer to a request that does not exist');
                }
                finish(m.id);
                if (m.ok) call.resolve(m.value === undefined ? null : m.value);
                else call.reject(Object.assign(new Error(m.error.message), { status: m.error.status }));
                return;
            }
            default: return;
        }
    }

    function startChild() {
        const recent = starts.filter((t) => Date.now() - t < RESTART_WINDOW_MS);
        if (recent.length >= MAX_RESTARTS) throw Object.assign(new Error('The module keeps stopping; it is not restarted again for a while. See the log.'), { status: 503 });
        starts.length = 0;
        starts.push(...recent, Date.now());

        stderr = '';
        lastCapId = 0;
        capInFlight = 0;
        let proc;
        if (provider) {
            // inside the system-level sandbox (src/sandbox-provider.js): the owner's real home folder is never passed on
            const vars = childEnv(paths.vars, env);
            for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) delete vars[name];
            proc = provider.launch({ nodePath: execPath, childFile: CHILD_FILE, execArgv, read: paths.read, write: paths.write, env: vars });
        } else {
            proc = spawn(execPath, execArgv.concat([CHILD_FILE]), { env: childEnv(paths.vars, env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
        }
        child = proc;
        if (proc.stderr) proc.stderr.on('data', (d) => { if (stderr.length < 1500) stderr += d; });
        for (const stream of [proc.stdin, proc.stdout, proc.stderr]) if (stream) stream.on('error', () => { /* the exit handler reports it */ });

        ready = new Promise((resolve, rejectReady) => {
            const timer = setTimeout(() => rejectReady(new Error('the module did not start within ' + START_TIMEOUT_MS / 1000 + ' s')), START_TIMEOUT_MS);
            const signal = { ready: () => { clearTimeout(timer); resolve(); }, fail: (error) => { clearTimeout(timer); rejectReady(error); } };
            const reader = createFrameReader({ maxFrame: MAX_FRAME, onMessage: (m) => onMessage(proc, m, signal), onViolation: (reason) => violation(proc, reason) });
            // a module that starts a frame and never finishes it (or sends a length and then nothing) is stopped after frameTimeoutMs
            let partialTimer = null;
            const watch = () => {
                if (partialTimer || !reader.partial()) return;
                const seen = reader.frames;
                partialTimer = setTimeout(() => {
                    partialTimer = null;
                    if (proc !== child || !reader.partial()) return;
                    if (reader.frames === seen) violation(proc, 'a frame that never completed'); else watch();
                }, frameTimeoutMs);
                if (typeof partialTimer.unref === 'function') partialTimer.unref();
            };
            proc.on('exit', () => { if (partialTimer) clearTimeout(partialTimer); });
            proc.stdout.on('data', (chunk) => { reader.push(chunk); watch(); });
            proc.on('exit', (code, sig) => {
                clearTimeout(timer);
                if (child === proc) child = null;
                const detail = stderr.trim().split('\n').slice(-3).join(' | ').slice(0, 300);
                const error = Object.assign(new Error('The module stopped (' + (sig || 'exit ' + code) + ').'), { status: 503 });
                reject(error);
                rejectReady(error);
                const planned = idleEnded.has(proc);
                if (!stopped && !planned && events) { try { events.publish('module.crashed', { source: 'module-host', data: { moduleId: id } }); } catch (err) { /* schema refused: dropped */ } }
                if (!stopped && !planned) say('warn', 'stopped (' + (sig || 'exit ' + code) + ')' + (detail ? ': ' + detail : ''));
            });
            proc.on('error', (err) => { clearTimeout(timer); rejectReady(err); });
            try {
                const bad = checkJson(options);
                if (bad) throw new Error('the module options are not plain data (' + bad + ')');
                send({ t: 'init', entry: path.join(dir, entryFile), options, caps: granted, moduleData: paths.moduleData });
            } catch (err) { clearTimeout(timer); rejectReady(err); }
        });
        ready.catch(() => { /* reported to the caller of handle() */ });
        return ready;
    }

    function touch() {
        if (!lazy) return;
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
            if (stopped || !child) return;
            if (pending.size > 0) return touch(); // still busy: look again later
            const proc = child;
            idleEnded.add(proc);
            try { send({ t: 'stop' }); } catch (err) { /* gone */ }
            child = null;
            const killer = setTimeout(() => { try { proc.kill(); } catch (err) { /* already gone */ } }, 1000);
            if (typeof killer.unref === 'function') killer.unref();
            proc.once('exit', () => clearTimeout(killer));
            say('info', 'ended after ' + Math.round(idleStopMs / 60000) + ' minutes without requests; it starts again at the next one');
        }, idleStopMs);
        if (typeof idleTimer.unref === 'function') idleTimer.unref();
    }

    async function ensure() {
        touch();
        if (stopped) throw Object.assign(new Error('The module was stopped.'), { status: 503 });
        if (!child) await startChild();
        else await ready;
    }

    async function handle({ method, route, body }) {
        try { await ensure(); } catch (err) {
            if (child) { try { child.kill(); } catch (e) { /* already gone */ } child = null; }
            throw Object.assign(new Error(String(err.message).slice(0, 300)), { status: err.status || 503 });
        }
        if (typeof method !== 'string' || method.length < 1 || method.length > 10 || typeof route !== 'string' || route.length > 200) throw Object.assign(new Error('Bad request.'), { status: 400 });
        if (body !== undefined && checkJson(body) !== null) throw Object.assign(new Error('Bad request.'), { status: 400 });
        if (pending.size >= LIMITS.pending) throw Object.assign(new Error('The module is busy; try again in a moment.'), { status: 429 });
        return new Promise((resolve, rejectCall) => {
            const requestId = counter++;
            // the time limit covers waiting in the queue and running; on expiry the module is told to drop it
            const timer = setTimeout(() => { giveUp(requestId); rejectCall(Object.assign(new Error('The module did not answer in time.'), { status: 504 })); }, requestTimeoutMs);
            pending.set(requestId, { resolve, reject: rejectCall, timer, sent: false, frame: { t: 'req', id: requestId, method, route, body: body === undefined ? null : body } });
            queue.push(requestId);
            pump();
        });
    }

    // Instant revocation (spec 12.5). Withdraws capabilities (all when none are named), cancels the module's single-use consents, drops the answers of calls
    // still running and, when nothing is left to grant (or stop is true), ends the process (asks, then kills after killAfterMs).
    // The report keeps the four facts apart; "noActiveAccess" is true only when every one of them is proven:
    //   withdrawn: the capability left the module's list; blocked: a probe call was refused by the same check the real calls use;
    //   consentsCancelled: how many JIT grants were removed; processEnded: the process exited (null when there was none), noActiveAccess: all of it.
    async function revoke({ capabilities = null, stop: endProcess = false, killAfterMs = 3000 } = {}) {
        const names = Array.isArray(capabilities) && capabilities.length ? capabilities.filter((c) => typeof c === 'string') : granted.slice();
        const before = granted.slice();
        const withdrawn = [];
        for (const name of names) {
            const i = granted.indexOf(name);
            if (i !== -1) { granted.splice(i, 1); withdrawn.push(name); }
        }
        for (const name of withdrawn) { if (events) { try { events.publish('module.permission.revoked', { source: 'module-host', data: { moduleId: id, capability: name } }); } catch (err) { /* schema refused: dropped */ } } }
        const consentsCancelled = jit ? jit.revokeModule(id) : 0;
        const inFlight = capInFlight;
        const blocked = withdrawn.every((name) => !granted.includes(name));
        const wasRunning = Boolean(child);
        let processEnded = wasRunning ? false : null;
        if ((endProcess || granted.length === 0) && wasRunning) {
            const proc = child;
            const exited = new Promise((resolve) => proc.once('exit', () => resolve(true)));
            stop();
            const timer = new Promise((resolve) => { const t = setTimeout(() => resolve(false), killAfterMs); if (typeof t.unref === 'function') t.unref(); });
            processEnded = await Promise.race([exited, timer]);
            if (!processEnded) {
                try { proc.kill('SIGKILL'); } catch (err) { /* already gone */ }
                processEnded = await Promise.race([exited, new Promise((resolve) => { const t = setTimeout(() => resolve(false), 2000); if (typeof t.unref === 'function') t.unref(); })]);
            }
        }
        say('warn', 'permission withdrawn: ' + (withdrawn.join(', ') || 'nothing') + (processEnded === true ? '; the process was ended' : ''));
        const noActiveAccess = blocked && consentsCancelled >= 0 && (processEnded === true || processEnded === null || granted.length > 0) && !withdrawn.some((n) => granted.includes(n));
        return {
            requested: names, withdrawn, notGranted: names.filter((n) => !before.includes(n)),
            nextCallsBlocked: blocked, consentsCancelled, callsRunningAtWithdrawal: inFlight,
            processEnded, remainingGrants: granted.slice(),
            // false while capabilities remain: the module still has those, by design
            noActiveAccess: noActiveAccess && granted.length === 0 && (processEnded === true || processEnded === null)
        };
    }

    // Controlled close: the module is asked to stop; one second later it is ended anyway.
    function stop() {
        stopped = true;
        if (idleTimer) clearTimeout(idleTimer);
        const proc = child;
        reject(Object.assign(new Error('The module was stopped.'), { status: 503 }));
        if (proc) {
            try { send({ t: 'stop' }); } catch (err) { /* gone */ }
            const timer = setTimeout(() => { try { proc.kill(); } catch (err) { /* already gone */ } }, 1000);
            if (typeof timer.unref === 'function') timer.unref();
            proc.once('exit', () => clearTimeout(timer));
        }
    }

    if (!lazy) startChild().catch(() => { /* the first request reports it */ });
    say('info', 'runs in its own process' + (provider ? ' inside the system sandbox (' + provider.status.backend + ')' : ' (Node permission model only)') + ' (' + (granted.length ? 'granted: ' + granted.join(', ') : 'no capabilities') + ')');
    // memory and CPU time of the process now (Linux; null when it is not running or this system cannot tell)
    const metrics = () => (child && child.pid ? require('./proc-metrics').sample(child.pid) : null);
    return { handle, stop, revoke, granted, sandbox: paths, metrics };
}

module.exports = { startModule, sandboxPaths, permissionFlags, childEnv, CAPABILITIES, CAPABILITY_METHODS, COMMUNITY_CAPABILITIES, LIMITS };
