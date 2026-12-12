/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Secret Exposure Scanner (spec 12.24): looks for secrets that ended up where they should not be: plain text in a data folder, a leftover copy,
// a report, an export folder, a crash dump, a module's files, a temporary folder. It reads files; it changes nothing and sends nothing.
//
// Findings never carry the secret: only the kind, the file, the line and a masked sample (3 characters and the length).
// "Canary" mode searches for one value you chose (put a fake secret into a config, run a feature, then ask where it showed up): the way to TEST
// that a secret does not leak to a place it must not reach.
// What it cannot do: see memory, swap, the clipboard history of the operating system, or the notification centre of the desktop; a secret in an
// unusual shape passes (the patterns are deliberately precise, to keep false alarms rare); sealed values ("vsa-enc1.") are not plain text and
// are not reported. It does not claim that a clean scan means nothing leaked.

const fs = require('fs');
const path = require('path');

const DETECTORS = Object.freeze([
    { id: 'jwt', label: 'a signed token (login token or session)', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g },
    { id: 'bearer', label: 'a Bearer header with a token', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi },
    { id: 'chat-bot-token', label: 'a chat bot token', re: /\b\d{8,10}:[A-Za-z0-9_-]{30,40}\b/g },
    { id: 'api-token', label: 'a VSA API token', re: /\bvsa_[A-Za-z0-9_-]{20,}/g },
    { id: 'steam-cookie', label: 'a Steam web cookie value', re: /\b(?:steamLoginSecure|steamRefresh_steam|sessionid)\s*[=:]\s*[A-Za-z0-9%._|-]{12,}/gi },
    { id: 'private-key', label: 'a private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
    { id: 'guard-secret', label: 'a Steam Guard shared or identity secret', re: /"(?:shared_secret|identity_secret|revocation_code)"\s*:\s*"[^"\s]{8,}"/gi },
    { id: 'plain-password', label: 'a password or passphrase in plain text', re: /"(?:password|passphrase|backupPassword)"\s*:\s*"(?!vsa-enc1\.|\[)[^"]{6,}"/gi },
    { id: 'steamid', label: 'a SteamID64 (identifies a person)', re: /\b7656119\d{10}\b/g, kind: 'identifier' }
]);
const CRASH_NAMES = /^(core(\.\d+)?|.*\.(dmp|core|heapsnapshot|heapprofile)|report\.\d{8}\.\d{6}\.\d+\.\d+\.\d+\.json)$/i;
const MAX_FILES = 3000; const MAX_BYTES = 2 * 1024 * 1024; const MAX_DEPTH = 6;

const mask = (s) => String(s).slice(0, 3) + '…(' + String(s).length + ')';

// -> [{ kind, id, line, sample }]
function scanText(text, { canary = null } = {}) {
    const out = [];
    const lines = String(text).split('\n');
    for (let i = 0; i < lines.length && i < 200000; i++) {
        const line = lines[i];
        for (const d of DETECTORS) { d.re.lastIndex = 0; const m = d.re.exec(line); if (m) out.push({ kind: d.kind || 'secret', id: d.id, line: i + 1, sample: mask(m[0]) }); }
        if (canary && line.includes(canary)) out.push({ kind: 'canary', id: 'canary', line: i + 1, sample: mask(canary) });
    }
    return out;
}

// roots: folders or files. skip(absPath) -> true to leave out. -> { files, findings: [{file, ...}], skipped, crashDumps }
function scan(roots, { canary = null, skip = () => false, maxFiles = MAX_FILES, maxBytes = MAX_BYTES } = {}) {
    const res = { files: 0, findings: [], skipped: [], crashDumps: [], truncated: false };
    const visit = (p, depth) => {
        if (res.files >= maxFiles) { res.truncated = true; return; }
        let st; try { st = fs.lstatSync(p); } catch (err) { return; }
        if (st.isSymbolicLink()) { res.skipped.push(p + ' (a link, not followed)'); return; }
        if (skip(p)) { res.skipped.push(p + ' (left out)'); return; }
        if (st.isDirectory()) {
            if (depth >= MAX_DEPTH) { res.skipped.push(p + ' (too deep)'); return; }
            let names = []; try { names = fs.readdirSync(p); } catch (err) { res.skipped.push(p + ' (not readable)'); return; }
            for (const n of names.sort()) visit(path.join(p, n), depth + 1);
            return;
        }
        if (!st.isFile()) return;
        res.files += 1;
        if (CRASH_NAMES.test(path.basename(p))) res.crashDumps.push(p);
        if (st.size > maxBytes) { res.skipped.push(p + ' (larger than ' + maxBytes + ' bytes)'); return; }
        let buf; try { buf = fs.readFileSync(p); } catch (err) { res.skipped.push(p + ' (not readable)'); return; }
        if (buf.includes(0)) { if (canary && buf.includes(Buffer.from(canary))) res.findings.push({ file: p, kind: 'canary', id: 'canary', line: 0, sample: mask(canary) }); return; }
        for (const f of scanText(buf.toString('utf8'), { canary })) res.findings.push(Object.assign({ file: p }, f));
    };
    for (const r of roots) visit(path.resolve(r), 0);
    return res;
}

module.exports = { scan, scanText, DETECTORS, CRASH_NAMES };
