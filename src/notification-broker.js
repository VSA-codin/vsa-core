/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Notification broker (spec 24.3): the one Core method that code OUTSIDE the notifier (a module, a future rule) uses to send a message.
// The caller gives a source id, an event kind and plain text. It never sees an address, a token or a chat id: those stay in the channels
// object (src/notify-channels.js), which also does the dedupe, the hourly cap, the retry with backoff and the delivery history.
//
// What it adds: the text is plain, short and free of control characters; markup is removed; text that looks like a secret is refused;
// the source id is shown in front of the message so a reader can tell where it came from; and a per-source cap (20 per hour) stops one
// module from using up the channel's whole hourly allowance.
//
// Not done here: it is not offered to panel modules as a capability yet (that needs its own grant, review and test in src/module-host.js).

const nc = require('./notify-channels');

const PER_SOURCE_PER_HOUR = 20;
const MAX_TEXT = 500;
const SOURCE_RE = /^[a-z][a-z0-9-]{1,31}$/;
const SECRETISH = /(?:[A-Za-z0-9+\/_-]{40,}|eyJ[A-Za-z0-9_-]{10,}|bearer\s+\S|password\s*[:=]|token\s*[:=]|cookie\s*[:=])/i;
const KINDS = nc.EVENTS.filter((k) => k !== 'test');

function createBroker({ channels, now = Date.now }) {
    const sent = new Map(); // source -> [times]
    async function send({ source, kind, text }) {
        if (typeof source !== 'string' || !SOURCE_RE.test(source)) return { ok: false, error: 'source must be a short lowercase id' };
        if (!KINDS.includes(kind)) return { ok: false, error: 'kind must be one of ' + KINDS.join(', ') };
        if (typeof text !== 'string') return { ok: false, error: 'text must be a string' };
        const plain = nc.plainText(text).slice(0, MAX_TEXT);
        if (!plain) return { ok: false, error: 'the message is empty' };
        if (SECRETISH.test(plain)) return { ok: false, error: 'the message looks like it holds a secret and was not sent' };
        const at = now();
        const list = (sent.get(source) || []).filter((t) => at - t < 3600000);
        if (list.length >= PER_SOURCE_PER_HOUR) { sent.set(source, list); return { ok: false, error: 'this source reached its hourly limit' }; }
        list.push(at); sent.set(source, list);
        if (!channels || !channels.any()) return { ok: true, delivered: [], skipped: [{ name: '*', why: 'no channel is on' }] };
        const r = await channels.send(kind, '[' + source + '] ' + plain);
        return { ok: true, delivered: r.sent, skipped: r.skipped };
    }
    return { send, history: (n) => (channels ? channels.history(n) : []), status: () => (channels ? channels.status() : []) };
}

module.exports = { createBroker, PER_SOURCE_PER_HOUR, KINDS };
