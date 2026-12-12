/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The one place that takes secrets and identifiers out of text that leaves the program's own memory: log lines, the log buffer of the
// panel, diagnostic reports. Code that logs should still never pass a secret; this is the second line of defence, not the first.
//
// What it removes (by pattern): tokens in JWT form, cookie / key / password / secret style "name=value" pairs, Bearer headers, Guard codes
// next to the words "guard" or "code", SteamID64 / SteamID2 / SteamID3, IPv4 (except loopback) and IPv6 addresses, home folders, the query
// part and path of URLs (only scheme and host stay), and any long unbroken token-like string.
// What it removes by LEARNING: Steam logins and public profile names that the program has seen (learn()). A name is matched as a whole
// word, case-insensitively, so a short common word is never learned (less than 4 characters).
// It is a filter, not a proof: a secret in an unexpected shape can pass. That is why every export shows a preview and sends nothing itself.

const MAX_LINE = 1000;
const MAX_LEARNED = 500;

const KEY_NAMES = '(?:steamLoginSecure|steamRefresh_steam|steamMachineAuth\\w*|sessionid|webcookie|refresh[_-]?token|access[_-]?token|id[_-]?token|token|api[_-]?key|apikey|key|passw(?:or)?d|passphrase|secret|shared[_-]?secret|identity[_-]?secret|revocation[_-]?code|authorization|cookie|set-cookie)';
const RULES = [
    // URLs first: only scheme and host survive (a path or query can carry ids and keys)
    [/\b(https?|wss?):\/\/([^\s\/?#"'<>)\]]+)([^\s"'<>)\]]*)/gi, (m, scheme, host, rest) => scheme.toLowerCase() + '://' + host.replace(/^[^@]*@/, '') + (rest ? '/…' : '')],
    [/\bBearer\s+[A-Za-z0-9._~+\/=-]{6,}/gi, 'Bearer [redacted]'],
    [new RegExp('\\b(' + KEY_NAMES + ')(\\s*[=:]\\s*)("[^"]*"|\'[^\']*\'|[^\\s;&,"\']+)', 'gi'), (m, k, sep) => k + sep + '[redacted]'],
    [/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]*/g, '[token]'],
    [/\b(guard(?:\s+code)?|code)(\s*[=:]\s*)[0-9A-Z]{5}\b/gi, (m, k, sep) => k + sep + '[redacted]'],
    [/\b7656119\d{10}\b/g, '[steamid]'],
    [/\bSTEAM_[0-5]:[01]:\d+\b/gi, '[steamid]'],
    [/\[[A-Z]:[0-5]:\d+(?::\d+)?\]/g, '[steamid]'],
    [/\b(?:(?!127\.0\.0\.1\b|0\.0\.0\.0\b)(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3})\b/g, '[ip]'],
    // IPv6: written out in full (8 groups) or compressed with "::"; a clock time such as 12:30:11 has neither
    [/(?<![\w:])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![\w:])/gi, (m) => ((m.includes('::') || m.split(':').length === 8) && m !== '::1' && m !== '::' ? '[ip]' : m)],
    [/(?:\/home\/[^\/\s"']+|\/Users\/[^\/\s"']+|\/root\b)/g, '~'],
    [/[A-Za-z]:\\Users\\[^\\\s"']+/gi, '~'],
    [/\b[A-Za-z0-9+\/_-]{32,}={0,2}(?![A-Za-z0-9])/g, '[secret]']
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function createRedactor() {
    const learned = new Map(); // lower-case text -> label
    let learnedRe = null;
    const rebuild = () => {
        const words = [...learned.keys()].sort((a, b) => b.length - a.length);
        learnedRe = words.length ? new RegExp('(?<![\\p{L}\\p{N}_])(?:' + words.map(escapeRe).join('|') + ')(?![\\p{L}\\p{N}_])', 'giu') : null;
    };
    return {
        // Remember a login (label "account") or a profile name (label "name") so it is hidden wherever it shows up in text.
        learn(value, label = 'account') {
            if (typeof value !== 'string') return false;
            const text = value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
            if (Array.from(text).length < 4 || text.length > 64 || /^\*+$/.test(text)) return false;
            const key = text.toLowerCase();
            if (learned.has(key)) return true;
            if (learned.size >= MAX_LEARNED) learned.delete(learned.keys().next().value);
            learned.set(key, label === 'name' ? 'name' : 'account');
            rebuild();
            return true;
        },
        // Stop hiding a value (the account was forgotten; the name is no longer in any data of this program).
        unlearn(value) {
            if (typeof value !== 'string') return false;
            const had = learned.delete(value.trim().toLowerCase());
            if (had) rebuild();
            return had;
        },
        learnedCount: () => learned.size,
        // which kinds of learned values (account / name) occur in the text; the values themselves are not returned
        seen(input) {
            if (!learnedRe || typeof input !== 'string') return [];
            const kinds = new Set();
            for (const m of input.matchAll(learnedRe)) kinds.add(learned.get(m[0].toLowerCase()) || 'account');
            return [...kinds];
        },
        redact(input, { maxLine = MAX_LINE } = {}) {
            let text = String(input === undefined || input === null ? '' : input);
            // one entry is one line: control characters and line breaks cannot be used to fake another log line
            text = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, ' ');
            if (learnedRe) text = text.replace(learnedRe, (m) => '[' + (learned.get(m.toLowerCase()) || 'account') + ']');
            for (const [re, to] of RULES) text = text.replace(re, to);
            const chars = Array.from(text);
            if (chars.length > maxLine) text = chars.slice(0, maxLine).join('') + '… [cut]';
            return text;
        }
    };
}

const shared = createRedactor();

module.exports = { createRedactor, redact: shared.redact, learn: shared.learn, unlearn: shared.unlearn, learnedCount: shared.learnedCount, seen: shared.seen, MAX_LINE };
