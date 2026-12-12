/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The process that runs ONE panel module (started by src/module-host.js under the Node permission model: it cannot read the data
// folder, the key folder or any file the module's manifest did not list, cannot write outside the folders listed there, and cannot
// start programs or workers). It talks to the main process only through the framed message protocol of src/ipc-protocol.js
// (standard input and output; every frame has a size limit and a schema). What the module may ask the main process for
// ("capabilities": profile names, the QR session copy, login tokens, Guard answers, the network broker) is decided there, by the owner's grant.
//
// A module's own console output is not a message: it is turned into log lines, so it cannot damage the channel by accident.

// Strict Offline: this process may not open a connection to anything outside the machine (src/offline.js)
if (process.env.VSA_STRICT_OFFLINE === '1') require('./offline').install();

const { PROTOCOL_VERSION, MAX_FRAME, encodeFrame, createFrameReader, validateFromHost, checkJson } = require('./ipc-protocol');

const CALL_TIMEOUT_MS = 120000;
const MAX_CALLS_AT_ONCE = 8;

let nextCall = 1;
const waiting = new Map();
const canceled = new Set();
let instance = null;
let initDone = false;

const rawWrite = process.stdout.write.bind(process.stdout);
const send = (message) => {
    try { rawWrite(encodeFrame(Object.assign({ v: PROTOCOL_VERSION }, message), MAX_FRAME)); return true; } catch (err) { if (err && err.code === 'FRAME_TOO_LARGE') return false; return true; }
};
// anything a module prints (console.log, process.stdout.write) becomes a log line
process.stdout.write = (chunk, encoding, callback) => {
    const line = String(chunk).trim().slice(0, 500);
    if (line) send({ t: 'log', level: 'info', text: line });
    const cb = typeof encoding === 'function' ? encoding : callback;
    if (typeof cb === 'function') cb();
    return true;
};

function callHost(name, args) {
    return new Promise((resolve, reject) => {
        if (waiting.size >= MAX_CALLS_AT_ONCE) { reject(Object.assign(new Error('Too many calls at once.'), { status: 429 })); return; }
        const id = nextCall++;
        const timer = setTimeout(() => { waiting.delete(id); reject(Object.assign(new Error('The call took too long.'), { status: 504 })); }, CALL_TIMEOUT_MS);
        waiting.set(id, { resolve, reject, timer });
        if (!send({ t: 'cap', id, name, args })) { clearTimeout(timer); waiting.delete(id); reject(Object.assign(new Error('The request is too large.'), { status: 413 })); }
    });
}

function proxy(group, methods) {
    const out = {};
    for (const method of methods) out[method] = (...args) => callHost(group + '.' + method, args);
    return out;
}

const METHODS = {
    sessions: ['list', 'renew', 'exportSessions'],
    twofa: ['state', 'codes', 'code', 'begin', 'finish', 'cancel'],
    // read-only: one method each, no way to change anything
    farmRead: ['list'],
    statsRead: ['summary'],
    accountStatusRead: ['list'],
    resourceRead: ['profile', 'snapshot'],
    fileRead: ['roots', 'list', 'read'],
    gameMetadata: ['get', 'search', 'status'],
    events: ['publish', 'recent'],
    network: ['request', 'blockedUntil'],
    deliver: ['list', 'send']
};

// A capability the owner did not grant: every call fails with a clear 403.
function denied(group, methods) {
    const out = {};
    for (const method of methods) {
        out[method] = () => Promise.reject(Object.assign(new Error('This module was not granted "' + group + '" (config.json, modules[].grant).'), { status: 403 }));
    }
    return out;
}

const fail = (error) => {
    const status = error && Number.isInteger(error.status) && error.status >= 100 && error.status <= 599 ? error.status : undefined;
    return { message: String(error && error.message ? error.message : 'Module error.').slice(0, 300), status };
};

function init(m) {
    try {
        const granted = new Set(m.caps);
        const log = {
            info: (text) => send({ t: 'log', level: 'info', text: String(text).slice(0, 500) }),
            warn: (text) => send({ t: 'log', level: 'warn', text: String(text).slice(0, 500) })
        };
        const mod = require(m.entry); // the one place that loads a module's code (see test/guarantees.test.js)
        if (!mod || typeof mod.create !== 'function') throw new Error('the entry file must export create().');
        instance = mod.create({
            options: m.options,
            log,
            dataDir: null, // the data folder is not readable here; what a module needs comes through capabilities
            moduleData: typeof m.moduleData === 'string' ? m.moduleData : null, // the module's own folder (manifest sandbox.data), or null
            profileNames: granted.has('profileNames') ? async () => new Map(await callHost('profileNames', [])) : null,
            sessions: granted.has('sessions') ? proxy('sessions', METHODS.sessions) : null,
            twofa: granted.has('twofa') ? proxy('twofa', METHODS.twofa) : denied('twofa', METHODS.twofa),
            farmRead: granted.has('farmRead') ? proxy('farmRead', METHODS.farmRead) : denied('farmRead', METHODS.farmRead),
            statsRead: granted.has('statsRead') ? proxy('statsRead', METHODS.statsRead) : denied('statsRead', METHODS.statsRead),
            resourceRead: granted.has('resourceRead') ? proxy('resourceRead', METHODS.resourceRead) : denied('resourceRead', METHODS.resourceRead),
            accountStatusRead: granted.has('accountStatusRead') ? proxy('accountStatusRead', METHODS.accountStatusRead) : denied('accountStatusRead', METHODS.accountStatusRead),
            fileRead: granted.has('fileRead') ? proxy('fileRead', METHODS.fileRead) : denied('fileRead', METHODS.fileRead),
            gameMetadata: granted.has('gameMetadata') ? proxy('gameMetadata', METHODS.gameMetadata) : denied('gameMetadata', METHODS.gameMetadata),
            events: granted.has('events') ? proxy('events', METHODS.events) : denied('events', METHODS.events),
            network: granted.has('network') ? proxy('network', METHODS.network) : denied('network', METHODS.network),
            deliver: granted.has('deliver') ? proxy('deliver', METHODS.deliver) : denied('deliver', METHODS.deliver)
        });
        if (!instance || typeof instance.handle !== 'function') throw new Error('create() must return an object with handle().');
        send({ t: 'ready' });
    } catch (err) {
        send({ t: 'init-error', message: fail(err).message });
    }
}

async function request(m) {
    let reply;
    try {
        const raw = await instance.handle({ method: m.method, route: m.route, body: m.body });
        // what travels is JSON: undefined properties vanish, a Date becomes text, a cycle or a BigInt is an error here, not a crash in the program
        const value = raw === undefined ? undefined : JSON.parse(JSON.stringify(raw));
        const bad = value === undefined ? null : checkJson(value);
        reply = bad ? { ok: false, error: { message: 'The answer is not plain data (' + bad + ').', status: 502 } } : { ok: true, value: value === undefined ? null : value };
    } catch (err) {
        reply = { ok: false, error: fail(err) };
    }
    if (canceled.delete(m.id)) return; // the main program gave up on it
    if (!send(Object.assign({ t: 'res', id: m.id }, reply))) send({ t: 'res', id: m.id, ok: false, error: { message: 'The answer is too large.', status: 502 } });
}

function onMessage(m) {
    const bad = validateFromHost(m);
    if (bad) { process.exit(2); return; } // the main program never sends this; something is wrong, stop
    switch (m.t) {
        case 'cap-res': {
            const call = waiting.get(m.id);
            if (!call) return;
            waiting.delete(m.id);
            clearTimeout(call.timer);
            if (m.ok) call.resolve(m.value === undefined ? null : m.value);
            else call.reject(Object.assign(new Error(m.error && m.error.message || 'Capability failed.'), { status: m.error && m.error.status, code: m.error && m.error.code, retryAt: m.error && m.error.retryAt }));
            return;
        }
        case 'init':
            if (initDone) return;
            initDone = true;
            init(m);
            return;
        case 'req':
            if (instance) request(m);
            return;
        case 'cancel':
            canceled.add(m.id);
            if (canceled.size > 256) canceled.delete(canceled.values().next().value);
            return;
        case 'stop':
            process.exit(0);
            return;
        default:
            return;
    }
}

const reader = createFrameReader({ maxFrame: MAX_FRAME, onMessage, onViolation: () => process.exit(2) });
process.stdin.on('data', (chunk) => reader.push(chunk));
process.stdin.on('end', () => process.exit(0)); // the main program is gone
process.stdin.on('error', () => process.exit(0));
