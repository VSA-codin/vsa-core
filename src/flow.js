/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Information Flow Control (spec 12.6): data has a class, and the class decides where it may go. Hosts alone are not enough: a module that is
// allowed to reach api.steampowered.com could still put an account name into a search term.
//
//   Public    names and metadata of games
//   Internal  local statistics of this installation
//   Private   history and settings of accounts (masked labels, profile names)
//   Sensitive SteamIDs, account ids, logins, IP addresses, session data
//   Secret    tokens, cookies, keys, Steam Guard secrets and codes
//
// The class of a value is found by pattern (the same shapes the log redactor knows, plus the logins and names the program has seen). That is a
// FILTER, not a proof: a secret in a shape nobody listed can pass. The structural rules (a module has no capability that returns a secret, the
// broker accepts only catalog parameters) are the first line; this is the second.
//
// Where it is enforced (src/network-broker.js, src/module-host.js, src/web/server.js for /api/v1): a value leaves through a SINK, each with the highest class it accepts.

const redactModule = require('./redact');

const CLASSES = Object.freeze(['Public', 'Internal', 'Private', 'Sensitive', 'Secret']);
const rank = (c) => CLASSES.indexOf(c);

// the highest class each sink accepts
const SINKS = Object.freeze({
    broker: 'Public',        // anything sent to the internet through the Network Broker
    'module-result': 'Private', // what a module is told by a capability (the capabilities that return real ids are listed in FLOW_EXEMPT)
    api: 'Private'           // the local read-only API (/api/v1)
});
// Capabilities whose purpose is to handle real ids or one-time codes; their data never reaches the internet (the broker sink still applies) and
// they exist only for modules that ship with the program.
const FLOW_EXEMPT = Object.freeze(['sessions', 'twofa', 'profileNames']);

// The table shown by `vsa-idle data-flow` and kept in docs/DATA-FLOW.md. "modules" says what a module can get; "leaves" says whether it can leave this machine.
const POLICY = Object.freeze({
    Public: { read: 'modules: yes', process: 'yes', export: 'yes', log: 'yes', retention: 'no limit', transmit: 'only through the Network Broker catalog' },
    Internal: { read: 'modules: only through read-only capabilities', process: 'yes', export: 'only by a function you start', log: 'counts only', retention: 'local files until you delete them', transmit: 'no' },
    Private: { read: 'modules: masked labels and opaque ids only', process: 'yes', export: 'only by a function you start (report, backup)', log: 'redacted', retention: 'until you use Forget account', transmit: 'no (broker refuses it)' },
    Sensitive: { read: 'bundled modules with the sessions capability only', process: 'inside the program', export: 'only inside an encrypted backup or the anonymised report', log: 'never in full (redacted)', retention: 'until you use Forget account', transmit: 'no (broker refuses it)' },
    Secret: { read: 'never for modules', process: 'inside the program (Vault, Guard service)', export: 'only inside an encrypted backup', log: 'never', retention: 'sealed at rest; removed by Forget account', transmit: 'no (broker refuses it)' }
});

const SECRET_RULES = [
    /\bBearer\s+[A-Za-z0-9._~+\/=-]{6,}/i,
    /\b(?:steamLoginSecure|steamRefresh_steam|sessionid|webcookie|refresh[_-]?token|access[_-]?token|id[_-]?token|api[_-]?key|apikey|passw(?:or)?d|passphrase|secret|shared[_-]?secret|identity[_-]?secret|revocation[_-]?code|authorization|cookie)\s*[=:]\s*\S/i,
    /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]*/,
    /\b(?:guard(?:\s+code)?|code)\s*[=:]\s*[0-9A-Z]{5}\b/i,
    /\b[A-Za-z0-9+\/_-]{32,}={0,2}(?![A-Za-z0-9])/
];
const SENSITIVE_RULES = [
    /\b7656119\d{10}\b/, /\bSTEAM_[0-5]:[01]:\d+\b/i, /\[[A-Z]:[0-5]:\d+(?::\d+)?\]/,
    /\b(?!127\.0\.0\.1\b|0\.0\.0\.0\b)(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/
];
const PRIVATE_RULES = [/(?:\/home\/[^\/\s"']+|\/Users\/[^\/\s"']+|\/root\b)/, /[A-Za-z]:\\Users\\[^\\\s"']+/i];

// every string inside a value (keys too), bounded in depth and size
function strings(value, out = [], depth = 0) {
    if (out.length > 4000 || depth > 12) return out;
    if (typeof value === 'string') out.push(value.slice(0, 20000));
    else if (Array.isArray(value)) for (const v of value.slice(0, 2000)) strings(v, out, depth + 1);
    else if (value && typeof value === 'object') for (const k of Object.keys(value).slice(0, 500)) { out.push(k); strings(value[k], out, depth + 1); }
    return out;
}

// { class, reasons: [codes] }; the reasons never contain the data itself
function classify(value, redactor = redactModule) {
    let top = 0;
    const reasons = [];
    const raise = (c, why) => { top = Math.max(top, rank(c)); if (!reasons.includes(why)) reasons.push(why); };
    for (const text of strings(value)) {
        if (SECRET_RULES.some((re) => re.test(text))) raise('Secret', 'secret-shape');
        if (SENSITIVE_RULES.some((re) => re.test(text))) raise('Sensitive', 'identifier-shape');
        if (PRIVATE_RULES.some((re) => re.test(text))) raise('Private', 'local-path');
        const known = typeof redactor.seen === 'function' ? redactor.seen(text) : [];
        if (known.includes('account')) raise('Sensitive', 'known-login');
        if (known.includes('name')) raise('Private', 'known-name');
    }
    return { class: CLASSES[top], reasons };
}

// ok is true when the value's class is not above what the sink accepts
function check(sink, value, { redactor = redactModule } = {}) {
    const max = SINKS[sink];
    if (!max) throw new Error('Unknown sink "' + sink + '".');
    const found = classify(value, redactor);
    return { ok: rank(found.class) <= rank(max), class: found.class, max, reasons: found.reasons };
}

module.exports = { CLASSES, SINKS, FLOW_EXEMPT, POLICY, classify, check };
