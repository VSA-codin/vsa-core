/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Support Bundle Inspector (spec 12.26). A diagnostic folder made ONLY on this machine and never sent: build() makes the content in memory, every
// text goes through the redactor (logins, profile names, SteamIDs, IP addresses, tokens, home folders) and then through the secret scanner; a file
// that still triggers a detector is BLOCKED (not written) and listed. The owner sees the file list, the redaction counts and the full text of any
// file before anything is written, can delete files from the folder by hand, and can run `inspect` on the folder again before sharing it.
// The config is not redacted by pattern but by allow-list: only short enumerated settings keep their text; every other string becomes "[text removed]".
// A bundle is a help for a person reading it, not a promise that nothing identifying is left: read it.

const fs = require('fs');
const path = require('path');
const { createRedactor } = require('./redact');
const { scanText, scan } = require('./secret-scan');
const { maskLogin } = require('./privacy');

const SAFE_STRING_KEYS = new Set(['language', 'timeZone', 'mode', 'persona', 'host', 'from', 'to', 'level', 'profile']);
const SECRET_KEY = /token|passw|secret|key|cookie|hash|chatid/i;

function redactConfig(value, key = '', path_ = '') {
    if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
    if (typeof value === 'string') {
        if (SECRET_KEY.test(key)) return '[secret removed]';
        if (key === 'path') return '[module] ' + path.basename(value);
        return SAFE_STRING_KEYS.has(key) ? value : '[text removed]';
    }
    if (Array.isArray(value)) return value.slice(0, 200).map((v) => redactConfig(v, key, path_));
    if (typeof value === 'object') {
        const out = {}; let i = 0;
        for (const k of Object.keys(value)) {
            const label = path_.endsWith('accountSettings') ? 'account-' + (++i) + ' (' + maskLogin(k) + ')' : k;
            out[label] = redactConfig(value[k], k, path_ ? path_ + '.' + k : k);
        }
        return out;
    }
    return undefined;
}

const MARKS = /\[(steamid|ip|secret|token|account|name|redacted)\]|Bearer \[redacted\]|~(?=[\\/])/g;

// facts: { version, node, platform, accounts: [login names], configRaw (parsed object or null), sections: { 'doctor.txt': 'text', ... } }
function build(facts) {
    const redactor = createRedactor();
    for (const a of facts.accounts || []) redactor.learn(a, 'account');
    const raw = {};
    raw['environment.txt'] = ['VSA Core ' + facts.version, 'Node ' + facts.node, 'Platform ' + facts.platform, 'Accounts: ' + (facts.accounts || []).length, 'Made on this machine; nothing was sent.'].join('\n') + '\n';
    if (facts.configRaw) raw['config-redacted.json'] = JSON.stringify(redactConfig(facts.configRaw), null, 2) + '\n';
    for (const [name, text] of Object.entries(facts.sections || {})) raw[name] = String(text);
    const files = {}; const report = { removed: {}, blocked: [], files: [] };
    for (const [name, text] of Object.entries(raw)) {
        const clean = text.split('\n').map((l) => redactor.redact(l)).join('\n');
        const count = (clean.match(MARKS) || []).length + (/\[(text|secret) removed\]/.test(clean) ? (clean.match(/\[(text|secret) removed\]/g) || []).length : 0);
        const left = scanText(clean);
        if (left.length) { report.blocked.push({ file: name, why: left.slice(0, 3).map((f) => f.id + ' on line ' + f.line).join('; ') }); continue; }
        files[name] = clean; report.removed[name] = count; report.files.push({ name, bytes: Buffer.byteLength(clean) });
    }
    return { files, report };
}

function write(dir, files) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const [name, text] of Object.entries(files)) {
        if (!/^[a-z0-9._-]+$/i.test(name)) throw new Error('bad file name');
        fs.writeFileSync(path.join(dir, name), text, { mode: 0o600 });
    }
}

// Rescans a bundle folder (after hand edits). -> { files, findings }
function inspect(dir) { const r = scan([dir]); return { files: r.files, findings: r.findings.map((f) => ({ file: path.relative(dir, f.file), id: f.id, line: f.line, sample: f.sample })), crashDumps: r.crashDumps, skipped: r.skipped }; }

module.exports = { build, write, inspect, redactConfig };
