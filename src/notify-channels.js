/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Notification channels besides the bot (spec 13.10): ntfy, a Discord webhook and a general HTTP webhook. All three are OFF by default and each one sends only to
// the address YOU put in config.json (notify.channels.<name>.url); there is no address built into the program. The address is stored sealed (it carries the secret:
// a Discord webhook URL or an ntfy topic is a password). What is sent is the same text the chat-bot messages carry (masked account names, counts, hours; profile names only if
// you turned that on for the bot), as plain text. Nothing from here is ever sent to a VSA or Anthropic server.
//
// Rules in this file:
//  - https:// only (http only with "allowHttp": true, for a self-hosted ntfy on your own network); no user:password in the address;
//  - an address that is a private, loopback or link-local IP LITERAL needs "allowPrivate": true (a host name is not resolved here; the choice of a LAN target is yours);
//  - redirects are never followed; the answer body is never read except its first characters for an error;
//  - per channel: only the event kinds you listed, at most MAX_PER_HOUR messages an hour, and an identical text within 10 minutes is merged into one with a counter;
//  - errors never contain the address.

const { isPublicAddress, parseV4, parseV6 } = require('./network-guard');

const TYPES = Object.freeze(['ntfy', 'discord', 'webhook']);
const EVENTS = Object.freeze(['problems', 'farm', 'summary', 'system', 'goals', 'test']);
const MAX_PER_HOUR = 30;
const DEDUPE_MS = 10 * 60000;
const MAX_TEXT = 1800;
const KEYS = ['enabled', 'url', 'events', 'allowHttp', 'allowPrivate'];

function checkUrl(value, { allowHttp = false, allowPrivate = false } = {}) {
    let u; try { u = new URL(value); } catch (err) { return 'is not a web address'; }
    if (u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:')) return 'must start with https://' + (allowHttp ? ' or http://' : '');
    if (u.username || u.password) return 'must not contain a user name or password';
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (!host || host.length > 253) return 'has no usable host name';
    if ((parseV4(host) !== null || parseV6(host) !== null || /^[0-9.]+$/.test(host)) && !isPublicAddress(host) && !allowPrivate) return 'points at a private or local IP address: set "allowPrivate": true if that is really your own server';
    if (/^(localhost|.*\.local|.*\.internal)$/i.test(host) && !allowPrivate) return 'points at a local name: set "allowPrivate": true if that is really your own server';
    if (value.length > 600) return 'is longer than 600 characters';
    return null;
}

// raw: the channels object from config.json -> normalised object, or throws (fail(message)) with a readable message
function validateChannels(raw, fail) {
    if (raw === undefined) return {};
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('"notify.channels" must be an object.');
    const unknown = Object.keys(raw).filter((k) => !TYPES.includes(k));
    if (unknown.length) fail('"notify.channels" has unknown channels: ' + unknown.join(', ') + '. Known: ' + TYPES.join(', ') + '.');
    const out = {};
    for (const name of Object.keys(raw)) {
        const c = raw[name]; const at = '"notify.channels.' + name + '"';
        if (c === null || typeof c !== 'object' || Array.isArray(c)) fail(at + ' must be an object.');
        const bad = Object.keys(c).filter((k) => !KEYS.includes(k)); if (bad.length) fail(at + ' has unknown settings: ' + bad.join(', ') + '.');
        const enabled = c.enabled === undefined ? false : c.enabled; if (typeof enabled !== 'boolean') fail(at + '.enabled must be true or false.');
        const allowHttp = c.allowHttp === undefined ? false : c.allowHttp; const allowPrivate = c.allowPrivate === undefined ? false : c.allowPrivate;
        if (typeof allowHttp !== 'boolean' || typeof allowPrivate !== 'boolean') fail(at + '.allowHttp and .allowPrivate must be true or false.');
        const events = c.events === undefined ? ['problems'] : c.events;
        if (!Array.isArray(events) || events.length > EVENTS.length || events.some((e) => !EVENTS.includes(e))) fail(at + '.events must be a list from: ' + EVENTS.join(', ') + '.');
        const url = c.url === undefined ? '' : c.url;
        if (typeof url !== 'string') fail(at + '.url must be text.');
        // a sealed value (vsa-enc1....) is opened before validation; an empty url is allowed only while the channel is off
        if (enabled && !url) fail(at + '.enabled is true but "url" is empty.');
        if (url && !url.startsWith('vsa-enc1.')) { const why = checkUrl(url, { allowHttp, allowPrivate }); if (why) fail(at + '.url ' + why + '.'); }
        out[name] = { enabled, url, events: [...new Set(events)], allowHttp, allowPrivate };
    }
    return out;
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
function plainText(html) {
    return String(html).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, MAX_TEXT);
}

function request(type, url, text, kind, at) {
    if (type === 'ntfy') return { url, init: { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8', Title: 'VSA Core', Tags: kind }, body: text } };
    if (type === 'discord') return { url, init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'VSA Core', content: text.slice(0, 1900), allowed_mentions: { parse: [] } }) } };
    return { url, init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'vsa-core', kind, at: new Date(at).toISOString(), text }) } };
}

const scrubUrl = (msg, url) => { let s = String(msg || 'network error'); if (url) s = s.split(url).join('[address]'); try { const u = new URL(url); s = s.split(u.pathname).join('[path]'); } catch (err) { /* not a URL */ } return s.slice(0, 160); };

// channels: validated + opened (url in plain text) object from validateChannels. fetchFn is injectable for tests.
// Retry (spec 24.3): a network error, HTTP 429 or HTTP 5xx is tried again after backoffMs[0], then backoffMs[1], ... (default 2 s, then 10 s);
// any other answer (a 4xx) is final because repeating it cannot help. The delivery history keeps the last 100 outcomes (no text, no address).
const MAX_HISTORY = 100;
const defaultSleep = (ms) => new Promise((resolve) => { const t = setTimeout(resolve, ms); if (typeof t.unref === 'function') t.unref(); });

function createChannels({ channels = {}, fetchFn = (typeof fetch === 'function' ? fetch : null), now = Date.now, timeoutMs = 10000, backoffMs = [2000, 10000], sleep = defaultSleep } = {}) {
    const history = [];
    const note = (at, channel, kind, status, attempts, reason) => { history.push({ at, channel, kind, status, attempts, ...(reason ? { reason: String(reason).slice(0, 160) } : {}) }); if (history.length > MAX_HISTORY) history.shift(); };
    const state = {}; // name -> { sent: [times], last: Map(text -> {at, count, pending}) , lastError, lastOkAt, dropped }
    for (const n of Object.keys(channels)) state[n] = { sent: [], last: new Map(), lastError: null, lastOkAt: null, dropped: 0, merged: 0 };
    const active = () => Object.entries(channels).filter(([, c]) => c.enabled && c.url);

    async function attempt(name, c, kind, text, at) {
        const st = state[name];
        const r = request(name, c.url, text, kind, at);
        try {
            const res = await fetchFn(r.url, Object.assign({ redirect: 'manual', signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined }, r.init));
            if (res.status >= 200 && res.status < 300) { st.lastOkAt = at; st.lastError = null; return { ok: true }; }
            st.lastError = name + ' answered HTTP ' + res.status; return { ok: false, error: st.lastError, retry: res.status === 429 || res.status >= 500 };
        } catch (err) { st.lastError = scrubUrl(err && err.message, c.url); return { ok: false, error: st.lastError, retry: true }; }
    }

    async function one(name, c, kind, text, at) {
        let r = await attempt(name, c, kind, text, at);
        let attempts = 1;
        while (!r.ok && r.retry && attempts <= backoffMs.length) {
            await sleep(backoffMs[attempts - 1]);
            r = await attempt(name, c, kind, text, at);
            attempts++;
        }
        note(at, name, kind, r.ok ? 'sent' : 'failed', attempts, r.ok ? null : r.error);
        return r.ok ? { ok: true } : { ok: false, error: r.error };
    }

    // kind: one of EVENTS. -> { sent: [names], skipped: [{name, why}] } ; never throws
    async function send(kind, html) {
        const text = plainText(html); const at = now(); const out = { sent: [], skipped: [] };
        if (!text) return out;
        for (const [name, c] of active()) {
            const st = state[name];
            if (!c.events.includes(kind)) { out.skipped.push({ name, why: 'event not selected' }); continue; }
            while (st.sent.length && at - st.sent[0] >= 3600000) st.sent.shift();
            const prev = st.last.get(text);
            if (prev && at - prev.at < DEDUPE_MS) { prev.count++; st.merged++; note(at, name, kind, 'merged', 0); out.skipped.push({ name, why: 'same text merged' }); continue; }
            if (st.sent.length >= MAX_PER_HOUR) { st.dropped++; note(at, name, kind, 'dropped', 0, 'hourly limit'); out.skipped.push({ name, why: 'hourly limit' }); continue; }
            const merged = prev && prev.count > 0 ? text + '\n(' + prev.count + ' more like this since the last message)' : text;
            for (const [k, v] of st.last) if (at - v.at >= DEDUPE_MS) st.last.delete(k);
            const r = await one(name, c, kind, merged, at);
            if (r.ok) { st.sent.push(at); st.last.set(text, { at, count: 0 }); out.sent.push(name); } else out.skipped.push({ name, why: 'failed: ' + r.error });
        }
        return out;
    }

    // "Test connection" for one channel: ignores the event filter, the dedupe and the hourly cap (one test message). -> { ok, error? }
    async function test(name) {
        const c = channels[name];
        if (!c || !c.url) return { ok: false, error: 'this channel has no address' };
        return one(name, c, 'test', 'VSA Core: test message. If you can read this, the channel works.', now());
    }

    const status = () => Object.keys(channels).map((n) => ({ name: n, enabled: channels[n].enabled, events: channels[n].events, hasUrl: Boolean(channels[n].url), lastOkAt: state[n].lastOkAt, lastError: state[n].lastError, sentLastHour: state[n].sent.length, merged: state[n].merged, droppedByLimit: state[n].dropped }));
    const recent = (limit = 50) => history.slice(-Math.max(1, Math.min(MAX_HISTORY, Number.isInteger(limit) ? limit : 50)));
    return { send, test, status, history: recent, any: () => active().length > 0 };
}

module.exports = { TYPES, EVENTS, MAX_PER_HOUR, DEDUPE_MS, validateChannels, checkUrl, plainText, createChannels };
