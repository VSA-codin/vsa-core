/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Secrets that live inside config.json: the Telegram bot token, the addresses of the other notification channels (a webhook address is a secret) and the password of the automatic backup.
// In the file such a value is either plain text (how it was before 0.39.0, still accepted) or a sealed value
// ("vsa-enc1....", see src/vault.js) with the place it belongs to as its authenticated data, so a sealed token cannot be moved to
// another setting. The program opens them in memory when it loads the file; nothing else ever sees the sealed form.

const { getVault, PREFIX } = require('./vault');

const SECRETS = Object.freeze([
    { label: 'notify.telegram.botToken', path: ['notify', 'telegram', 'botToken'], aad: 'sessions|config.json#notify.telegram.botToken' },
    { label: 'notify.channels.ntfy.url', path: ['notify', 'channels', 'ntfy', 'url'], aad: 'sessions|config.json#notify.channels.ntfy.url' },
    { label: 'notify.channels.discord.url', path: ['notify', 'channels', 'discord', 'url'], aad: 'sessions|config.json#notify.channels.discord.url' },
    { label: 'notify.channels.webhook.url', path: ['notify', 'channels', 'webhook', 'url'], aad: 'sessions|config.json#notify.channels.webhook.url' },
    { label: 'backup.password', path: ['backup', 'password'], aad: 'sessions|config.json#backup.password' }
]);

const isSealed = (v) => typeof v === 'string' && v.startsWith(PREFIX);

function getAt(obj, p) {
    let cur = obj;
    for (const key of p) {
        if (cur === null || typeof cur !== 'object' || Array.isArray(cur)) return undefined;
        cur = cur[key];
    }
    return cur;
}

function setAt(obj, p, value) {
    let cur = obj;
    for (const key of p.slice(0, -1)) cur = cur[key];
    cur[p[p.length - 1]] = value;
}

function clone(raw) { return JSON.parse(JSON.stringify(raw)); }

// -> { plain: [labels], sealed: [labels] } for non-empty values; never the values themselves.
function inspect(raw) {
    const out = { plain: [], sealed: [] };
    for (const s of SECRETS) {
        const v = getAt(raw, s.path);
        if (typeof v !== 'string' || v === '') continue;
        (isSealed(v) ? out.sealed : out.plain).push(s.label);
    }
    return out;
}

// A copy of the parsed config with every sealed secret opened. Touches the vault only when there is something sealed.
function openSecrets(raw, vault = null) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return raw;
    if (inspect(raw).sealed.length === 0) return raw;
    const v = vault || getVault();
    const copy = clone(raw);
    for (const s of SECRETS) {
        const value = getAt(copy, s.path);
        if (isSealed(value)) setAt(copy, s.path, v.open('sessions', s.aad, value));
    }
    return copy;
}

// A copy with every plain non-empty secret sealed. -> { raw, changed: [labels] }
function sealSecrets(raw, vault = null) {
    const v = vault || getVault();
    const copy = clone(raw);
    const changed = [];
    for (const s of SECRETS) {
        const value = getAt(copy, s.path);
        if (typeof value === 'string' && value !== '' && !isSealed(value)) {
            setAt(copy, s.path, v.seal('sessions', s.aad, value));
            changed.push(s.label);
        }
    }
    return { raw: copy, changed };
}

module.exports = { SECRETS, inspect, openSecrets, sealSecrets, isSealed };
