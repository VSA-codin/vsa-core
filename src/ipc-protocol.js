/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The message protocol between the main program and a module's process (spec 4.8). Version 1.
//
//  Transport: the module's standard input (main -> module) and standard output (module -> main) carry FRAMES:
//             4 bytes (unsigned, big endian) = length of the payload, then the payload: one JSON object, UTF-8.
//             The length is checked BEFORE any payload is buffered, so a module cannot make the program hold or parse more than one
//             frame of at most MAX_FRAME bytes (plus the one chunk being read). A bad frame is a protocol violation: the module is stopped.
//  Messages:  every message has "v": 1 and a "t" (type) from the lists below, with EXACTLY the listed keys and checked types and sizes.
//
//  module -> main   ready | init-error {message} | log {level, text} | cap {id, name, args} | res {id, ok, value | error}
//  main -> module   init {entry, options, caps, moduleData} | req {id, method, route, body} | cap-res {id, ok, value | error}
//                   | cancel {id} | stop
//
// Everything here is pure (no I/O), so the tests can throw random bytes and mutated messages at it.

const PROTOCOL_VERSION = 1;
const MAX_FRAME = 1024 * 1024; // both directions
const HEADER_BYTES = 4;
const MAX_ID = 2147483647;

const JSON_LIMITS = Object.freeze({ maxDepth: 12, maxNodes: 20000, maxString: 262144, maxArray: 5000, maxKeys: 500, maxKeyLength: 100 });
const FORBIDDEN_KEYS = new Set(['__proto__']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Checks a value that came out of JSON.parse (or is about to go into JSON.stringify): depth, node count, string, array and key limits,
// finite numbers, no "__proto__" key. Iterative, so a deeply nested value cannot overflow the stack. Returns null or a short reason.
function checkJson(value, limits = JSON_LIMITS) {
    const stack = [[value, 1]];
    let nodes = 0;
    while (stack.length) {
        const [v, depth] = stack.pop();
        if (++nodes > limits.maxNodes) return 'too many values';
        if (depth > limits.maxDepth) return 'nested too deeply';
        if (v === null || typeof v === 'boolean') continue;
        if (typeof v === 'number') { if (!Number.isFinite(v)) return 'a number that is not finite'; continue; }
        if (typeof v === 'string') { if (v.length > limits.maxString) return 'a text that is too long'; continue; }
        if (Array.isArray(v)) {
            if (v.length > limits.maxArray) return 'a list that is too long';
            for (const x of v) stack.push([x, depth + 1]);
            continue;
        }
        if (typeof v === 'object') {
            const keys = Object.keys(v);
            if (keys.length > limits.maxKeys) return 'an object with too many keys';
            for (const k of keys) {
                if (k.length > limits.maxKeyLength || FORBIDDEN_KEYS.has(k)) return 'a key that is not allowed';
                stack.push([v[k], depth + 1]);
            }
            continue;
        }
        return 'a value that is not JSON'; // undefined, function, symbol, bigint
    }
    return null;
}

// -> Buffer (header + payload). Throws when the payload would be larger than maxFrame.
function encodeFrame(message, maxFrame = MAX_FRAME) {
    const payload = Buffer.from(JSON.stringify(message), 'utf8');
    if (payload.length === 0 || payload.length > maxFrame) throw Object.assign(new Error('The message is larger than ' + maxFrame + ' bytes.'), { code: 'FRAME_TOO_LARGE' });
    const out = Buffer.allocUnsafe(HEADER_BYTES + payload.length);
    out.writeUInt32BE(payload.length, 0);
    payload.copy(out, HEADER_BYTES);
    return out;
}

// push(chunk) with any split of the byte stream gives the same messages. onViolation(reason) is called once, after which the reader
// ignores all further input. Reasons are fixed texts (never part of the data).
function createFrameReader({ maxFrame = MAX_FRAME, onMessage, onViolation }) {
    let chunks = [];
    let have = 0;      // bytes in chunks
    let need = null;   // payload length once the header is known
    let dead = false;
    let frames = 0;

    const fail = (reason) => { if (!dead) { dead = true; chunks = []; have = 0; onViolation(reason); } };
    const take = (n) => {
        const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, have);
        const out = all.subarray(0, n);
        const rest = all.subarray(n);
        chunks = rest.length ? [rest] : [];
        have = rest.length;
        return out;
    };

    function push(chunk) {
        if (dead || !Buffer.isBuffer(chunk) || !chunk.length) return;
        chunks.push(chunk);
        have += chunk.length;
        while (!dead) {
            if (need === null) {
                if (have < HEADER_BYTES) return;
                need = take(HEADER_BYTES).readUInt32BE(0);
                if (need === 0) return fail('an empty frame');
                if (need > maxFrame) return fail('a frame larger than the limit');
            }
            if (have < need) return;
            const payload = take(need);
            need = null;
            let message;
            try { message = JSON.parse(payload.toString('utf8')); } catch (err) { return fail('a frame that is not JSON'); }
            if (!isObject(message)) return fail('a message that is not an object');
            frames++;
            onMessage(message);
        }
    }

    // partial(): a frame was started and not finished; frames: how many whole frames came so far (the host uses both to give up on a frame that never completes)
    return { push, get dead() { return dead; }, get frames() { return frames; }, partial: () => !dead && (have > 0 || need !== null), buffered: () => have };
}

// ---- schemas ----
const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const text = (v, max, min = 0) => typeof v === 'string' && v.length >= min && v.length <= max;
const keysOk = (m, required, optional = []) => {
    const keys = Object.keys(m);
    return required.every((k) => keys.includes(k)) && keys.every((k) => required.includes(k) || optional.includes(k));
};

function errorShape(e, withCode) {
    if (!isObject(e)) return false;
    if (!keysOk(e, ['message'], withCode ? ['status', 'code', 'retryAt'] : ['status'])) return false;
    return text(e.message, 300) && (e.status === undefined || int(e.status, 100, 599)) && (e.code === undefined || text(e.code, 40)) && (e.retryAt === undefined || (Number.isFinite(e.retryAt) && e.retryAt >= 0));
}

function resultShape(m, withCode) {
    if (!int(m.id, 1, MAX_ID) || typeof m.ok !== 'boolean') return 'bad id or ok';
    if (m.ok) { if (!keysOk(m, ['v', 't', 'id', 'ok'], ['value'])) return 'wrong keys'; return m.value === undefined ? null : checkJson(m.value); }
    if (!keysOk(m, ['v', 't', 'id', 'ok', 'error'])) return 'wrong keys';
    return errorShape(m.error, withCode) ? null : 'bad error';
}

// message from the module -> null when acceptable, otherwise a short fixed reason
function validateFromModule(m) {
    if (!isObject(m) || m.v !== PROTOCOL_VERSION || typeof m.t !== 'string') return 'unknown protocol version or no type';
    switch (m.t) {
        case 'ready': return keysOk(m, ['v', 't']) ? null : 'wrong keys';
        case 'init-error': return keysOk(m, ['v', 't', 'message']) && text(m.message, 300) ? null : 'bad init-error';
        case 'log': return keysOk(m, ['v', 't', 'level', 'text']) && (m.level === 'info' || m.level === 'warn') && text(m.text, 500) ? null : 'bad log';
        case 'cap': {
            if (!keysOk(m, ['v', 't', 'id', 'name', 'args']) || !int(m.id, 1, MAX_ID) || !text(m.name, 64, 1) || !Array.isArray(m.args) || m.args.length > 16) return 'bad capability call'; // more than 4 is answered with 413 by the host
            // a call larger than 4 KB is answered by the host with 413 (src/module-host.js); it is not a violation
            return checkJson(m.args, { maxDepth: 6, maxNodes: 500, maxString: 65536, maxArray: 50, maxKeys: 50, maxKeyLength: 60 });
        }
        case 'res': return resultShape(m, false);
        default: return 'unknown message type';
    }
}

// message from the main program -> module
function validateFromHost(m) {
    if (!isObject(m) || m.v !== PROTOCOL_VERSION || typeof m.t !== 'string') return 'unknown protocol version or no type';
    switch (m.t) {
        case 'init':
            if (!keysOk(m, ['v', 't', 'entry', 'options', 'caps', 'moduleData']) || !text(m.entry, 1000, 1) || !isObject(m.options) || !Array.isArray(m.caps) || m.caps.length > 16 || !m.caps.every((c) => text(c, 32, 1)) || !(m.moduleData === null || text(m.moduleData, 1000, 1))) return 'bad init';
            return checkJson(m.options);
        case 'req':
            if (!keysOk(m, ['v', 't', 'id', 'method', 'route', 'body']) || !int(m.id, 1, MAX_ID) || !text(m.method, 10, 1) || !text(m.route, 200)) return 'bad request';
            return m.body === undefined ? null : checkJson(m.body);
        case 'cap-res': return resultShape(m, true);
        case 'cancel': return keysOk(m, ['v', 't', 'id']) && int(m.id, 1, MAX_ID) ? null : 'bad cancel';
        case 'stop': return keysOk(m, ['v', 't']) ? null : 'wrong keys';
        default: return 'unknown message type';
    }
}

// A fixed-window counter: allow(key) is false once more than `limit` events happened for that key within `windowMs`.
function createRateLimiter({ limit, windowMs, now = Date.now }) {
    const seen = new Map();
    return function allow(key) {
        const t = now();
        const slot = seen.get(key);
        if (!slot || t - slot.start >= windowMs) { seen.set(key, { start: t, n: 1 }); return true; }
        slot.n++;
        return slot.n <= limit;
    };
}

module.exports = { PROTOCOL_VERSION, MAX_FRAME, MAX_ID, JSON_LIMITS, checkJson, encodeFrame, createFrameReader, validateFromModule, validateFromHost, createRateLimiter };
