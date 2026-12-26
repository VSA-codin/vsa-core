/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Local Integration Bridge (spec 22.7). What exists here: integrations (off by default), the events each one may receive, payloads built from a fixed
// list of fields (never free text), HMAC-SHA256 signatures with a timestamp and a one-time nonce, replay protection on verification, a preview of the
// exact payload and its headers, and a history. What does NOT exist: delivery. Core has no destination broker that lets a module send to an address,
// so nothing is sent anywhere; "outbox" records what WOULD be sent and waits. Signing and verification are real and tested; reaching a Discord
// webhook, a script or another program is MISSING until Core gets an owner-approved destination broker.

const crypto = require('crypto');
const { plainText, cleanLabel } = require('../_shared/text');

// A copy of the Core event catalog (src/event-bus.js EVENT_TYPES); a test keeps the two identical.
const EVENTS = Object.freeze({"account.status.changed":{"scope":"account","privacy":"local","data":{"from":"token","to":"token"}},"farm.progress.updated":{"scope":"account","privacy":"local","data":{"games":"int","dropsLeft":"int"}},"farm.read.failed":{"scope":"account","privacy":"local","data":{"kind":"token"}},"resource.threshold.exceeded":{"scope":"global","privacy":"local","data":{"metric":"token","level":"token"}},"steam.game.metadata.updated":{"scope":"global","privacy":"public","data":{"appid":"int"}},"steam.news.item.detected":{"scope":"global","privacy":"public","data":{"appid":"int"}},"market.price.threshold.crossed":{"scope":"global","privacy":"public","data":{"appid":"int","direction":"token"}},"module.crashed":{"scope":"module","privacy":"local","data":{"moduleId":"token"}},"module.permission.revoked":{"scope":"module","privacy":"local","data":{"moduleId":"token","capability":"token"}},"backup.verification.completed":{"scope":"global","privacy":"local","data":{"ok":"bool"}}});

const KINDS = Object.freeze(['outgoing', 'incoming']);
const MAX_INTEGRATIONS = 20;
const MAX_NONCES = 500;
const WINDOW_MS = 5 * 60000;
const MAX_HISTORY = 200;
const MIN_PASS = 0;
const SIG_PREFIX = 'v1=';

class BridgeError extends Error {}
const fail = (m) => { throw new BridgeError(m); };
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function cleanIntegration(input, existing) {
    const name = plainText(cleanLabel(input.name === undefined && existing ? existing.name : input.name, 60), 60); if (!name) fail('An integration needs a name.');
    const kind = input.kind === undefined && existing ? existing.kind : input.kind; if (!KINDS.includes(kind)) fail('kind must be ' + KINDS.join(' or ') + '.');
    const eventsIn = input.events === undefined && existing ? existing.events : input.events;
    if (!Array.isArray(eventsIn) || eventsIn.length > 20) fail('events: a list of at most 20 event names.');
    for (const e of eventsIn) if (!Object.prototype.hasOwnProperty.call(EVENTS, e)) fail('Unknown event "' + plainText(String(e), 60) + '".');
    const destination = input.destination === undefined && existing ? existing.destination : plainText(cleanLabel(input.destination || '', 120), 120);
    // "destination" is the NAME of a destination the owner added in Core; this module never sees or uses an address
    return { name, kind, events: [...new Set(eventsIn)], destination };
}

// The payload is built from the declared fields of the event only. Unknown fields are dropped; a wrong type is refused.
function buildPayload(event, data, at) {
    const def = EVENTS[event]; if (!def) fail('Unknown event.');
    if (!isObj(data)) fail('The event data must be an object.');
    const out = {};
    for (const [k, t] of Object.entries(def.data)) {
        if (!Object.prototype.hasOwnProperty.call(data, k)) fail('The event data is missing "' + k + '".');
        const v = data[k];
        if (t === 'int') { if (!Number.isInteger(v) || v < 0 || v > 2147483647) fail('"' + k + '" must be a whole number.'); out[k] = v; }
        else if (t === 'bool') { if (typeof v !== 'boolean') fail('"' + k + '" must be true or false.'); out[k] = v; }
        else if (t === 'token') { if (typeof v !== 'string' || !/^[a-z0-9_.-]{1,40}$/i.test(v)) fail('"' + k + '" must be a short plain word.'); out[k] = v; }
        else fail('Unsupported field type.');
    }
    return { schema: 1, event, scope: def.scope, privacy: def.privacy, at: new Date(at).toISOString(), data: out };
}

const sign = (secret, timestamp, nonce, body) => SIG_PREFIX + crypto.createHmac('sha256', secret).update(timestamp + '.' + nonce + '.' + body).digest('hex');
const newSecret = () => crypto.randomBytes(32).toString('hex');
const newNonce = () => crypto.randomBytes(12).toString('hex');

// Exactly what would be sent: body text and headers. The secret never appears in it.
function envelope(secret, payload, now, nonce = newNonce()) {
    const body = JSON.stringify(payload); const ts = String(Math.floor(now / 1000));
    return { body, headers: { 'content-type': 'application/json', 'x-vsa-timestamp': ts, 'x-vsa-nonce': nonce, 'x-vsa-signature': sign(secret, ts, nonce, body) } };
}

// -> { ok, reason }. Checks the signature (constant time), the timestamp window and that the nonce was not used before. Records the nonce only when all else passes.
function verify(secret, seen, { timestamp, nonce, body, signature }, now) {
    if (typeof body !== 'string' || body.length > 20000) return { ok: false, reason: 'The body is missing or too large.' };
    if (typeof nonce !== 'string' || !/^[a-f0-9]{16,64}$/.test(nonce)) return { ok: false, reason: 'The nonce is not valid.' };
    if (typeof timestamp !== 'string' || !/^\d{9,12}$/.test(timestamp)) return { ok: false, reason: 'The timestamp is not valid.' };
    if (Math.abs(now - Number(timestamp) * 1000) > WINDOW_MS) return { ok: false, reason: 'The timestamp is outside the allowed window (5 minutes).' };
    if (typeof signature !== 'string' || !signature.startsWith(SIG_PREFIX)) return { ok: false, reason: 'The signature is missing.' };
    const want = Buffer.from(sign(secret, timestamp, nonce, body)); const got = Buffer.from(signature);
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return { ok: false, reason: 'The signature does not match.' };
    if (seen.includes(nonce)) return { ok: false, reason: 'This message was already seen (replay).' };
    seen.push(nonce); if (seen.length > MAX_NONCES) seen.splice(0, seen.length - MAX_NONCES);
    return { ok: true, reason: null };
}

module.exports = { BridgeError, EVENTS, KINDS, MAX_INTEGRATIONS, MAX_NONCES, MAX_HISTORY, WINDOW_MS, cleanIntegration, buildPayload, sign, newSecret, newNonce, envelope, verify, fail };
