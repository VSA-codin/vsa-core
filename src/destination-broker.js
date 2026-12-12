/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Destination Broker (spec 25.1 "Local Integration": Network Broker, Secret Broker, Notification Broker; 22.7 delivery).
// The ONE place where something a module built leaves this machine for an address the OWNER chose.
//
//   Owner:  vsa-idle destination add NAME URL --events a,b [--allow-private] --yes   (the address is sealed with the sessions key; a webhook address is a secret)
//   Module: capability "deliver" (bundled modules only): deliver.list() -> names, deliver.send(name, { body, headers }) -> { status, ok }
//
// What the module can do: name a destination and hand over a message it built and signed itself (the body is JSON of at most 8 KB; the only
// headers are the three signature headers, checked for shape). It cannot give an address, a path, a method, a header of its own or a port, and
// it does not get the answer body back (only the HTTP status), so a destination is not a way to read a page.
// What Core does: refuses when Strict Offline is on; checks that the event named in the body is one the owner allowed for this destination;
// resolves the host and refuses non-public addresses unless the owner added the destination with --allow-private (and even then never the
// link-local/metadata range, multicast or 0.0.0.0); connects to the address it checked; HTTPS with certificate checks (plain http only with
// --allow-private); POST only; no redirects; time and size limits; at most 30 sends a minute per destination and 10 per minute per module;
// writes an audit line with the name, the event and the status, never the body or the address.
// What this is NOT: a way to make sure the other side is who you think it is beyond the TLS certificate, or to make a message arrive.

const fs = require('fs');
const net = require('net');
const path = require('path');
const http = require('http');
const https = require('https');
const dns = require('dns');
const { isPublicAddress, parseV4 } = require('./network-guard');
const { writeAtomic } = require('./atomic-write');

const FILE = 'destinations.json';
const NAME_RE = /^[a-z][a-z0-9-]{1,23}$/;
const EVENT_RE = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*){1,4}$/;
const MAX_DESTINATIONS = 10;
const MAX_BODY = 8192;
const MAX_ANSWER = 16384;
const TIMEOUT_MS = 10000;
const PER_DEST_PER_MINUTE = 30;
const PER_MODULE_PER_MINUTE = 10;
const AAD = (name) => 'sessions|destinations.json#' + name;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

class DestinationError extends Error { constructor(message, status = 400, code = 'DESTINATION') { super(message); this.name = 'DestinationError'; this.status = status; this.code = code; } }
const bad = (m, s, c) => { throw new DestinationError(m, s, c); };

// Addresses that stay refused even for --allow-private: the cloud metadata/link-local range, multicast, "this" network, reserved.
function neverAllowed(address) {
    const v4 = net.isIPv4(address) ? parseV4(address) : null;
    if (v4 !== null) { const a = v4 >>> 24; const b = (v4 >>> 16) & 255; return a === 0 || (a === 169 && b === 254) || a >= 224; }
    const t = String(address).toLowerCase();
    return t === '::' || t.startsWith('fe80:') || t.startsWith('ff') || /^::ffff:/.test(t) && !/^::ffff:(\d+\.){3}\d+$/.test(t);
}
const isLoopbackOrPrivateV4 = (address) => net.isIPv4(address) && !isPublicAddress(address) && !neverAllowed(address);
const isPrivateAllowed = (address) => isPublicAddress(address) || (!neverAllowed(address) && (isLoopbackOrPrivateV4(address) || address === '::1' || /^f[cd][0-9a-f]{2}:/i.test(address)));

// -> { secure, host, port, path, hostIsIp }   throws DestinationError
function parseUrl(text, { allowPrivate = false } = {}) {
    if (typeof text !== 'string' || text.length < 8 || text.length > 500 || /[\u0000-\u001f\u007f-\u009f\s]/.test(text)) bad('The address is empty, too long or has spaces or control characters.');
    let u; try { u = new URL(text); } catch (e) { bad('The address is not a valid URL.'); }
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && allowPrivate)) bad(u.protocol === 'http:' ? 'Plain http is only allowed together with --allow-private.' : 'Only https addresses are accepted.');
    if (u.username || u.password) bad('An address with a user name or password is refused (put a token in the path if the service needs one).');
    if (u.hash) bad('An address with a # part is refused.');
    const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const hostIsIp = net.isIP(host) !== 0;
    if (hostIsIp && !allowPrivate) bad('An IP address is only allowed together with --allow-private; use a host name.');
    if (!hostIsIp && !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(host)) bad('The host name is not plain (letters, digits, dots, dashes).');
    if (!hostIsIp && host !== 'localhost' && !host.includes('.')) bad('The host name needs a dot (a public name), or use localhost with --allow-private.');
    if (host === 'localhost' && !allowPrivate) bad('localhost is only allowed together with --allow-private.');
    const secure = u.protocol === 'https:';
    const port = u.port ? Number(u.port) : (secure ? 443 : 80);
    if (!Number.isInteger(port) || port < 1 || port > 65535) bad('The port is not valid.');
    if (!allowPrivate && port !== 443) bad('Only port 443 is allowed without --allow-private.');
    const p = (u.pathname || '/') + (u.search || '');
    if (p.length > 400) bad('The path is too long.');
    return { secure, host, port, path: p, hostIsIp };
}

// The owner's list. The address of each destination is sealed with the vault; the rest is plain.
function createDestinations({ dir, vault = null, now = () => new Date() }) {
    const file = path.join(dir, FILE);
    const getVault = () => vault || require('./vault').getVault();
    function read() {
        let raw; try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { return {}; }
        return isObj(raw) && raw.version === 1 && isObj(raw.destinations) ? raw.destinations : {};
    }
    function write(all) { writeAtomic(file, JSON.stringify({ version: 1, destinations: all }, null, 2) + '\n', { mode: 0o600 }); }
    const public_ = (n, d) => ({ name: n, events: d.events, allowPrivate: d.allowPrivate === true, addedAt: d.addedAt, host: d.host });
    return {
        file,
        list: () => Object.entries(read()).filter(([n]) => NAME_RE.test(n)).map(([n, d]) => public_(n, d)),
        add({ name, url, events, allowPrivate = false }) {
            if (!NAME_RE.test(String(name))) bad('The name must be 2 to 24 characters: lower-case letters, digits and "-", starting with a letter.');
            const parsed = parseUrl(url, { allowPrivate });
            if (!Array.isArray(events) || !events.length || events.length > 20 || events.some((e) => typeof e !== 'string' || !EVENT_RE.test(e))) bad('Give at least one event name the destination may receive, for example --events steam.news.item.detected.');
            const all = read();
            if (all[name]) bad('A destination called "' + name + '" already exists; remove it first.', 409);
            if (Object.keys(all).length >= MAX_DESTINATIONS) bad('At most ' + MAX_DESTINATIONS + ' destinations.');
            all[name] = { url: getVault().seal('sessions', AAD(name), url), host: parsed.host, events: [...new Set(events)], allowPrivate: allowPrivate === true, addedAt: now().toISOString() };
            write(all);
            return public_(name, all[name]);
        },
        remove(name) { const all = read(); if (!all[name]) return false; delete all[name]; write(all); return true; },
        // Internal: the opened address. Only the sender uses it; it never goes into a list, a log or an answer.
        open(name) {
            const d = read()[name]; if (!d || !NAME_RE.test(name)) return null;
            let url; try { url = getVault().open('sessions', AAD(name), d.url); } catch (err) { return null; }
            return { name, url, events: d.events, allowPrivate: d.allowPrivate === true };
        }
    };
}

function defaultTransport({ lib = null } = {}) {
    return function transport({ secure, ip, port, host, path: p, headers, body, timeoutMs, maxBytes }) {
        return new Promise((resolve, reject) => {
            let done = false; const finish = (fn, v) => { if (!done) { done = true; fn(v); } };
            const mod = lib || (secure ? https : http);
            const req = mod.request({ host: ip, port, servername: secure && !net.isIP(host) ? host : undefined, method: 'POST', path: p, headers: Object.assign({ Host: host + (port === 443 || port === 80 ? '' : ':' + port) }, headers, { 'content-length': Buffer.byteLength(body) }), timeout: timeoutMs, agent: false, rejectUnauthorized: true }, (res) => {
                let size = 0; res.on('data', (c) => { size += c.length; if (size > maxBytes) { finish(reject, new DestinationError('The answer is larger than ' + maxBytes + ' bytes.', 502, 'TOO_LARGE')); req.destroy(); } });
                res.on('end', () => finish(resolve, { status: res.statusCode }));
                res.on('error', () => finish(reject, new DestinationError('The connection failed.', 502, 'NETWORK')));
            });
            req.on('timeout', () => { finish(reject, new DestinationError('No answer in ' + timeoutMs / 1000 + ' s.', 504, 'TIMEOUT')); req.destroy(); });
            req.on('error', () => finish(reject, new DestinationError('The connection failed.', 502, 'NETWORK')));
            req.end(body);
        });
    };
}

const HEADER_RULES = Object.freeze({ 'content-type': /^application\/json$/, 'x-vsa-timestamp': /^\d{9,12}$/, 'x-vsa-nonce': /^[a-f0-9]{16,64}$/, 'x-vsa-signature': /^v1=[a-f0-9]{64}$/ });

// -> { names(), send({ moduleId, name, envelope }) }
function createSender({ destinations, transport = defaultTransport(), lookup = (h) => dns.promises.lookup(h, { all: true }), now = Date.now, strictOffline = () => false, audit = null, gate = null }) {
    const perDest = new Map(); const perModule = new Map();
    const bump = (map, key, limit) => { const t = now(); const arr = (map.get(key) || []).filter((x) => t - x < 60000); if (arr.length >= limit) { map.set(key, arr); return false; } arr.push(t); map.set(key, arr); return true; };
    const note = (ev, data) => { if (audit) { try { audit(ev, data); } catch (e) { /* the log must not stop a send */ } } };
    return {
        names: () => destinations.list().map((d) => ({ name: d.name, events: d.events })),
        async send({ moduleId = 'unknown', name, envelope }) {
            if (strictOffline()) bad('Strict Offline is on: nothing is sent.', 503, 'OFFLINE');
            if (typeof name !== 'string' || !NAME_RE.test(name)) bad('Unknown destination.', 404, 'NO_DESTINATION');
            const d = destinations.open(name); if (!d) bad('Unknown destination.', 404, 'NO_DESTINATION');
            if (!isObj(envelope) || typeof envelope.body !== 'string' || !envelope.body.length || Buffer.byteLength(envelope.body) > MAX_BODY) bad('The body must be JSON text of 1 to ' + MAX_BODY + ' bytes.', 400, 'BAD_BODY');
            let parsed; try { parsed = JSON.parse(envelope.body); } catch (e) { bad('The body is not JSON.', 400, 'BAD_BODY'); }
            if (!isObj(parsed) || typeof parsed.event !== 'string' || !EVENT_RE.test(parsed.event)) bad('The body must be an object with an "event".', 400, 'BAD_BODY');
            if (!d.events.includes(parsed.event)) bad('This destination does not accept the event "' + parsed.event.slice(0, 60) + '".', 403, 'EVENT_NOT_ALLOWED');
            const h = envelope.headers; const headers = {};
            if (!isObj(h)) bad('The signature headers are missing.', 400, 'BAD_HEADERS');
            for (const k of Object.keys(HEADER_RULES)) { if (typeof h[k] !== 'string' || !HEADER_RULES[k].test(h[k])) bad('The header "' + k + '" is missing or not in the expected form.', 400, 'BAD_HEADERS'); headers[k] = h[k]; }
            if (Object.keys(h).some((k) => !HEADER_RULES[k])) bad('Only the signature headers may be sent.', 400, 'BAD_HEADERS');
            if (!bump(perDest, name, PER_DEST_PER_MINUTE)) bad('Too many sends to this destination (at most ' + PER_DEST_PER_MINUTE + ' a minute).', 429, 'RATE');
            if (!bump(perModule, moduleId, PER_MODULE_PER_MINUTE)) bad('Too many sends from this module (at most ' + PER_MODULE_PER_MINUTE + ' a minute).', 429, 'RATE');
            const g = gate ? gate('network') : null;
            if (g && g.ok === false) bad('The resource governor pauses outside connections now.', 503, 'GOVERNOR');
            const u = parseUrl(d.url, { allowPrivate: d.allowPrivate });
            let addresses;
            if (u.hostIsIp) addresses = [u.host];
            else { let answers; try { answers = await lookup(u.host); } catch (e) { bad('The host name could not be resolved.', 502, 'DNS'); } addresses = (answers || []).map((a) => String(a && a.address)); }
            if (!addresses.length || addresses.length > 32) bad('The host name has no usable address.', 502, 'DNS');
            const allowed = d.allowPrivate ? isPrivateAllowed : isPublicAddress;
            for (const a of addresses) if (!allowed(a)) bad('The host name points at an address that is not allowed; nothing was sent.', 403, 'ADDRESS_NOT_ALLOWED');
            let res;
            try { res = await transport({ secure: u.secure, ip: addresses[0], port: u.port, host: u.host, path: u.path, headers, body: envelope.body, timeoutMs: TIMEOUT_MS, maxBytes: MAX_ANSWER }); }
            catch (err) { note('destination.failed', { name, event: parsed.event, module: moduleId, code: err && err.code }); throw err instanceof DestinationError ? err : new DestinationError('The connection failed.', 502, 'NETWORK'); }
            const status = Number.isInteger(res && res.status) ? res.status : 0;
            if (status >= 300 && status < 400) { note('destination.failed', { name, event: parsed.event, module: moduleId, code: 'REDIRECT_REFUSED' }); bad('The server tried to redirect; redirects are not followed.', 502, 'REDIRECT_REFUSED'); }
            note('destination.sent', { name, event: parsed.event, module: moduleId, status });
            return { status, ok: status >= 200 && status < 300 };
        }
    };
}

module.exports = { createDestinations, createSender, parseUrl, DestinationError, defaultTransport, NAME_RE, EVENT_RE, FILE, MAX_BODY, PER_DEST_PER_MINUTE, PER_MODULE_PER_MINUTE, isPrivateAllowed };
