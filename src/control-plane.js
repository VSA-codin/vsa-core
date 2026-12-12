/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Control plane / data plane seam (spec 12.12). The panel (control plane: pages, sign-in, roles, audit) never touches the engine
// (data plane: accounts, queues, statistics, the Vault) directly. It gets this narrow, versioned interface instead:
//
//   - only the methods named in CONTRACT exist; everything else on the engine object is invisible to the panel;
//   - every argument is checked for type, range and size before the engine sees it (objects: no __proto__ / constructor keys, bounded depth and size);
//   - every answer is copied (the panel cannot change engine objects) and checked: a value that looks like a login token, a sealed
//     secret or an API token is replaced and counted instead of being sent to a browser;
//   - an error leaves as { message, status, code } only (no stack, no engine object);
//   - a call that does not answer in time is reported as 504 (the engine call itself is not cancelled; the operation list tells what it did);
//   - at most MAX_IN_FLIGHT slow calls run at once.
//
// This is a process-internal seam, not a process boundary: panel and engine still run in one Node process (a bug that runs code in the
// panel process can still reach the engine's memory). The seam makes the panel's reach explicit, small and testable; it is the first
// step towards moving the panel into its own process.
// Who may call what is decided by the panel's role table (src/web/roles.js), not here.

const API_VERSION = 1;
const MAX_IN_FLIGHT = 32;
const MAX_RESULT_BYTES = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30000;
const LONG_TIMEOUT_MS = 180000;

class ControlApiError extends Error {
    constructor(message, status = 500, code = 'ENGINE') { super(message); this.name = 'ControlApiError'; this.status = status; this.code = code; }
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function plainObject(v, maxBytes = 64 * 1024) {
    let keys = 0;
    const walk = (x, depth) => {
        if (depth > 6) return false;
        if (x === null || ['string', 'number', 'boolean'].includes(typeof x)) return typeof x !== 'number' || Number.isFinite(x);
        if (Array.isArray(x)) { if (x.length > 500) return false; return x.every((y) => walk(y, depth + 1)); }
        if (typeof x !== 'object') return false;
        const proto = Object.getPrototypeOf(x);
        if (proto !== Object.prototype && proto !== null) return false;
        for (const k of Object.keys(x)) { if (FORBIDDEN_KEYS.has(k) || ++keys > 2000) return false; if (!walk(x[k], depth + 1)) return false; }
        return true;
    };
    if (!walk(v, 0)) return false;
    try { return JSON.stringify(v).length <= maxBytes; } catch (e) { return false; }
}

const T = {
    int: (min, max) => (v) => Number.isInteger(v) && v >= min && v <= max,
    str: (max, min = 0) => (v) => typeof v === 'string' && v.length >= min && v.length <= max && !v.includes('\u0000'),
    bool: (v) => typeof v === 'boolean',
    obj: (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && plainObject(v),
    strArr: (maxItems, maxLen) => (v) => Array.isArray(v) && v.length <= maxItems && v.every((s) => typeof s === 'string' && s.length <= maxLen),
    any: (v) => v === undefined || v === null || plainObject(v, 16 * 1024),
    opt: (check) => (v) => v === undefined || check(v)
};
const ID = T.int(0, 999);

// name -> { args: [checks], long?: true (slow call, longer time limit), binary?: true (the answer is an image) }
const CONTRACT = Object.freeze({
    snapshot: { args: [] }, logs: { args: [] }, report: { args: [] }, system: { args: [] }, settings: { args: [] }, accountSettings: { args: [] },
    stats: { args: [T.int(1, 90)] },
    updateSettings: { args: [T.obj] }, updateFarm: { args: [T.obj] }, updateUi: { args: [T.obj] }, updateAccountSettings: { args: [ID, T.obj] },
    setPersona: { args: [T.any] },
    pause: { args: [ID] }, resume: { args: [ID] }, farmCheckNow: { args: [ID] }, quarantine: { args: [ID, T.any] },
    library: { args: [ID] }, libraryMeta: { args: [] }, libraryMetaOp: { args: [T.obj] }, libraryView: { args: [ID, T.any] }, libraryExport: { args: [ID, T.str(8), (v) => v === null || v === undefined || T.str(24)(v)] }, copySelection: { args: [ID, ID] }, art: { args: [T.int(0, 4294967295)], binary: true }, avatar: { args: [ID], binary: true },
    removeAccount: { args: [ID, T.str(80)], long: true }, forgetPreview: { args: [ID, T.str(80)] }, forgetRun: { args: [ID, T.str(80), T.strArr(30, 40)], long: true },
    operations: { args: [] }, cancelOperation: { args: [T.str(64, 1)] },
    moduleCenter: { args: [] }, moduleSet: { args: [T.str(80, 1), T.bool] },
    oversight: { args: [] }, inboxOp: { args: [T.str(10, 1), (v) => v === undefined || v === null || T.str(40, 1)(v)] },
    group: { args: [] }, groupJoin: { args: [T.any] },
    qrState: { args: [] }, qrStart: { args: [] }, qrCancel: { args: [] },
    sendBackupNow: { args: [], long: true },
    resources: { args: [] }, setResourceProfile: { args: [T.any] },
    rep4rep: { args: [] }, rep4repInsights: { args: [] }, sharedIntelligence: { args: [] }, sharedIntelligenceClear: { args: [(v) => v === null || T.str(48, 2)(v)] }, rep4repRun: { args: [] }, rep4repUpdate: { args: [T.obj] }
});
const DATA_CONTRACT = Object.freeze({ status: { args: [] }, accounts: { args: [] }, farming: { args: [] }, stats: { args: [T.int(1, 90)] } });

// Values that must never reach a browser: a Steam refresh / access token (JWT), a sealed secret, a local API token.
const SECRET_SHAPES = [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, /vsa-enc\d*\./, /\bvsa_[A-Za-z0-9_-]{40,}\b/];
const looksSecret = (s) => SECRET_SHAPES.some((re) => re.test(s));

function scrub(value, counter) {
    if (typeof value === 'string') { if (looksSecret(value)) { counter.n++; return '[removed]'; } return value; }
    if (Array.isArray(value)) return value.map((x) => scrub(x, counter));
    if (value && typeof value === 'object') { const out = {}; for (const k of Object.keys(value)) out[k] = scrub(value[k], counter); return out; }
    return value;
}

function createControlApi(engine, { onEvent = null, timeoutMs = DEFAULT_TIMEOUT_MS, longTimeoutMs = LONG_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
    const counters = { calls: 0, errors: 0, refusedArguments: 0, timeouts: 0, secretShapedValuesRemoved: 0, busy: 0, lastError: '' };
    let inFlight = 0;
    const event = (name, data) => { if (onEvent) { try { onEvent(name, data); } catch (e) { /* the log never breaks a call */ } } };

    function fail(err) {
        counters.errors++;
        const status = err && Number.isInteger(err.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
        const out = new ControlApiError(String(err && err.message !== undefined ? err.message : 'Failed.').slice(0, 300), status, typeof (err && err.code) === 'string' ? err.code.slice(0, 40) : 'ENGINE');
        counters.lastError = out.message.slice(0, 120);
        out.stack = undefined; // nothing of the engine's stack leaves
        return out;
    }

    function clean(spec, result) {
        if (spec.binary) {
            if (result === null || result === undefined) return null;
            if (Buffer.isBuffer(result) || result instanceof Uint8Array) return Buffer.from(result); // a copy
            throw new ControlApiError('The engine answered with the wrong kind of value.', 502, 'BAD_ANSWER');
        }
        if (result === undefined) return undefined;
        let text;
        try { text = JSON.stringify(result); } catch (e) { throw new ControlApiError('The engine answered with a value that cannot be sent.', 502, 'BAD_ANSWER'); }
        if (text === undefined) return undefined;
        if (text.length > MAX_RESULT_BYTES) throw new ControlApiError('The engine answered with more data than the panel may take.', 502, 'TOO_BIG');
        const c = { n: 0 };
        const copy = scrub(JSON.parse(text), c);
        if (c.n) { counters.secretShapedValuesRemoved += c.n; event('controlplane.secret-shaped-value', { count: c.n }); }
        return copy;
    }

    function wrap(name, spec, fn, thisArg) {
        return (...args) => {
            counters.calls++;
            if (args.length > spec.args.length) { counters.refusedArguments++; throw new ControlApiError('Too many arguments for ' + name + '.', 400, 'BAD_ARGUMENT'); }
            for (let i = 0; i < spec.args.length; i++) {
                if (!spec.args[i](args[i])) { counters.refusedArguments++; throw new ControlApiError('Bad argument ' + (i + 1) + ' of ' + name + '.', 400, 'BAD_ARGUMENT'); }
            }
            let result;
            try { result = fn.apply(thisArg, args); } catch (err) { throw fail(err); }
            if (result && typeof result.then === 'function') {
                if (inFlight >= MAX_IN_FLIGHT) { counters.busy++; throw new ControlApiError('The engine is busy with other requests. Try again in a moment.', 503, 'BUSY'); }
                inFlight++;
                const limit = spec.long ? longTimeoutMs : timeoutMs;
                return new Promise((resolve, reject) => {
                    let done = false;
                    const timer = setTimer(() => {
                        if (done) return; done = true; inFlight--; counters.timeouts++;
                        reject(new ControlApiError('The engine did not answer in time. The operation may still be running: see the operations list.', 504, 'TIMEOUT'));
                    }, limit);
                    if (timer && typeof timer.unref === 'function') timer.unref();
                    result.then((v) => {
                        if (done) return; done = true; clearTimer(timer); inFlight--;
                        try { resolve(clean(spec, v)); } catch (e) { reject(fail(e)); }
                    }, (err) => { if (done) return; done = true; clearTimer(timer); inFlight--; reject(fail(err)); });
                });
            }
            try { return clean(spec, result); } catch (err) { throw fail(err); }
        };
    }

    // Resolved at call time: the engine may hand over a method after the panel was created (the QR sign-in is attached later).
    const dataProxy = () => new Proxy({}, {
        get(_, name) {
            const spec = Object.prototype.hasOwnProperty.call(DATA_CONTRACT, name) ? DATA_CONTRACT[name] : null;
            const target = engine.apiData;
            if (!spec || !target || typeof target[name] !== 'function') return undefined;
            return wrap('apiData.' + name, spec, target[name], target);
        }
    });
    const meta = Object.freeze({
        version: API_VERSION,
        methods: () => Object.keys(CONTRACT).filter((k) => typeof engine[k] === 'function').sort(),
        counters: () => Object.assign({}, counters, { inFlight })
    });
    return new Proxy(Object.freeze({}), {
        get(_, name) {
            if (name === 'controlApi') return meta;
            if (name === 'apiData') return engine.apiData && typeof engine.apiData === 'object' ? dataProxy() : undefined;
            const spec = typeof name === 'string' && Object.prototype.hasOwnProperty.call(CONTRACT, name) ? CONTRACT[name] : null;
            if (!spec || typeof engine[name] !== 'function') return undefined;
            return wrap(name, spec, engine[name], engine);
        },
        set() { throw new TypeError('The control API is read only.'); },
        defineProperty() { throw new TypeError('The control API is read only.'); },
        deleteProperty() { throw new TypeError('The control API is read only.'); }
    });
}

module.exports = { createControlApi, ControlApiError, CONTRACT, DATA_CONTRACT, API_VERSION, MAX_IN_FLIGHT, plainObject, looksSecret };
