/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The safety check that runs on a panel module BEFORE it is started (every start, for every module), and before one is added.
//
// WHAT IT IS: a static read of the module's files. It looks for what a module must not do here: reach the login tokens, the Steam
// Guard secrets, the keys or the data folder; start programs; run code it builds at run time; talk to a host it did not declare;
// change the panel page it lives in. A module with a BLOCK finding is not started. A module you did not get from this program
// (not "bundled") is also not started until you approved exactly these files (see src/module-store.js: the approval is a hash).
//
// WHAT IT IS NOT: a proof. Code can be written to look harmless to a pattern check, and the Node permission model that runs the
// module (src/module-host.js) does not restrict the network. So "no known violation found" is the best answer this check can
// give; it never says "safe". The sandbox, the capabilities you grant and the list of hosts are the other layers.
//
// Pure: it reads files and returns a report; it never runs, loads or writes anything of the module.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SCANNER_VERSION = 1;
const ROOT = path.join(__dirname, '..');

const MAX_FILES = 60;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const MAX_DEPTH = 4;
const MAX_LINE = 1500; // a longer line is minified or obfuscated code: nobody can review it
const MAX_FINDINGS = 60;
const FILE_EXT = new Set(['.js', '.json', '.md', '.txt', '.css']);
const ID_RE = /^[a-z][a-z0-9-]{1,23}$/;
const HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

// capabilities (kept in step with src/module-host.js CAPABILITIES; a test checks that)
const KNOWN_NEEDS = ['profileNames', 'sessions', 'twofa', 'farmRead', 'statsRead', 'accountStatusRead', 'resourceRead', 'fileRead', 'gameMetadata', 'events', 'network', 'deliver'];
const SECRET_NEEDS = ['twofa']; // only the built-in 2FA page may have it
const GONE_NEEDS = ['tokens', 'guard']; // removed in 0.46.0: raw tokens and Guard secrets never leave the program

// Node's own modules a module may require. fs is here because the sandbox decides which folders it can touch.
const ALLOWED_BUILTINS = new Set(['path', 'crypto', 'os', 'util', 'url', 'events', 'stream', 'zlib', 'buffer', 'string_decoder', 'timers', 'assert', 'querystring', 'fs', 'http', 'https']);
const NETWORK_BUILTINS = new Set(['http', 'https']);

// Said even inside a comment or a string: if the parser below were fooled, these still stop the module.
const HARD_DENY = [
    [/child_process/, 'child-process', 'starts programs (child_process)'],
    [/worker_threads/, 'worker', 'starts worker threads'],
    [/\beval\s*\(/, 'eval', 'runs code it builds at run time (eval)'],
    [/\bnew\s+Function\b|\bFunction\s*\(/, 'function-constructor', 'runs code it builds at run time (Function)'],
    [/process\s*\.\s*(binding|dlopen|mainModule|_linkedBinding)/, 'process-internals', 'reaches Node internals (process.binding / dlopen)'],
    [/['"`]constructor['"`]|\.constructor\s*\.\s*constructor/, 'constructor-trick', 'reaches the Function constructor through "constructor"']
];

// What names the secrets of this program and of an account. A module has no reason to say any of these.
const SECRET_NAMES = /(tokens\.json|web-auth\.json|api-tokens\.json|module-approvals\.json|project-group\.json|vsa-keys|\.config[\\/]vsa-idle|\.vsabak|refresh[_-]?token|steamLoginSecure|\bsessionid\b|shared_secret|identity_secret|\.maFile|webCookies|guard-secrets)/i;

// Page code (view.js runs in the panel page, with the owner signed in): no way out of the page, no way around the module api.
const VIEW_DENY = [
    [/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|sendBeacon|importScripts|\bimport\s*\(/, 'view-network', 'talks to the network by itself (fetch, XMLHttpRequest, WebSocket, import())'],
    [/document\s*\.\s*cookie|\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b/, 'view-storage', 'reads cookies or browser storage'],
    [/\.\s*(innerHTML|outerHTML)\s*[+]?=|insertAdjacentHTML|document\s*\.\s*write/, 'view-html', 'writes HTML (use textContent)'],
    [/createElement\s*\(\s*['"`](script|iframe|object|embed|link|base|form)['"`]/i, 'view-element', 'adds a script, frame or form element to the page'],
    [/window\s*\.\s*open\b|\blocation\s*(\.\s*(href|assign|replace)\s*[=(]|\s*=[^=])|\.\s*submit\s*\(/, 'view-navigate', 'navigates the page or opens a window'],
    [/['"`]\/api\/(?!modules\/)/, 'view-core-api', 'calls the panel\'s own API directly (a module page may only use api.get / api.post)'],
    [/window\s*\.\s*vsaCore\s*\.\s*(?!registerModule\b)\w+/, 'view-core-object', 'uses something of the panel other than registerModule']
];

const SERVER_NET = /\b(https?)\s*\.\s*(request|get)\b|\bfetch\s*\(|\bWebSocket\b|\bXMLHttpRequest\b|\bEventSource\b|\bnet\s*\.\s*connect\b/;

function finding(list, level, code, file, line, message) {
    if (list.length < MAX_FINDINGS) list.push({ level, code, file: file || null, line: line || null, message });
}

// The code without comments, strings kept. Understands '...', "...", `...` (also the text between ${ }), // and /* */ and a
// regular expression after ( , = : [ ! & | ? { } ; or at the start. Newlines are kept so line numbers stay right.
function stripComments(source) {
    let out = '';
    let i = 0;
    let last = ''; // the last significant character written
    const n = source.length;
    while (i < n) {
        const c = source[i];
        const d = source[i + 1];
        if (c === '/' && d === '/') { while (i < n && source[i] !== '\n') i++; continue; }
        if (c === '/' && d === '*') {
            i += 2;
            while (i < n && !(source[i] === '*' && source[i + 1] === '/')) { if (source[i] === '\n') out += '\n'; i++; }
            i += 2;
            continue;
        }
        if (c === '"' || c === '\'' || c === '`') {
            const quote = c;
            out += c; i++;
            while (i < n) {
                const e = source[i];
                if (e === '\\') { out += e + (source[i + 1] || ''); i += 2; continue; }
                out += e; i++;
                if (e === quote) break;
                if (e === '\n' && quote !== '`') break; // an unterminated string ends at the line
            }
            last = quote;
            continue;
        }
        if (c === '/' && (last === '' || '(,=:[!&|?{};'.includes(last) || /\breturn$|\btypeof$/.test(out.slice(-8)))) {
            // a regular expression literal
            out += c; i++;
            let inClass = false;
            while (i < n && source[i] !== '\n') {
                const e = source[i];
                if (e === '\\') { out += e + (source[i + 1] || ''); i += 2; continue; }
                if (e === '[') inClass = true; else if (e === ']') inClass = false;
                out += e; i++;
                if (e === '/' && !inClass) break;
            }
            last = '/';
            continue;
        }
        out += c; i++;
        if (!/\s/.test(c)) last = c;
    }
    return out;
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

function walk(dir, base, files, findings, depth = 0) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { finding(findings, 'block', 'unreadable', path.relative(base, dir) || '.', null, 'the folder cannot be read'); return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        const rel = path.relative(base, full).split(path.sep).join('/');
        if (entry.isSymbolicLink()) { finding(findings, 'block', 'symlink', rel, null, 'a symbolic link (it could point outside the module)'); continue; }
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules') { finding(findings, 'block', 'node-modules', rel, null, 'a node_modules folder (a module may not bring packages; it may use Node\'s own modules only)'); continue; }
            if (depth >= MAX_DEPTH) { finding(findings, 'block', 'too-deep', rel, null, 'folders are nested too deeply'); continue; }
            walk(full, base, files, findings, depth + 1);
            continue;
        }
        if (!entry.isFile()) { finding(findings, 'block', 'special-file', rel, null, 'not a plain file'); continue; }
        const ext = path.extname(entry.name).toLowerCase();
        const plain = entry.name === 'LICENSE' || entry.name === 'LICENSE.md' || entry.name === 'NOTICE';
        if (!FILE_EXT.has(ext) && !plain) { finding(findings, 'block', 'file-type', rel, null, 'a file type a module does not need (' + (ext || 'no extension') + '): only .js .json .md .txt .css are accepted'); continue; }
        if (entry.name.startsWith('.')) { finding(findings, 'block', 'hidden-file', rel, null, 'a hidden file'); continue; }
        let size;
        try { size = fs.statSync(full).size; } catch (err) { continue; }
        if (size > MAX_FILE_BYTES) { finding(findings, 'block', 'file-size', rel, null, 'larger than ' + MAX_FILE_BYTES / 1024 + ' KB'); continue; }
        files.push({ full, rel, size, ext });
    }
}

function isInside(parent, child) {
    const rel = path.relative(parent, child);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// dir: the module folder. trust: 'none' (anything you add yourself), 'bundled' (ships with this program), 'builtin' (the 2FA page).
function scanModule(dir, { trust = 'none', root = ROOT } = {}) {
    const findings = [];
    const files = [];
    const report = {
        scanner: SCANNER_VERSION, scannedAt: new Date().toISOString(), dir, trust,
        id: null, title: null, version: null, needs: [], network: [], endpoints: [], files: 0, bytes: 0, hash: null,
        verdict: 'blocked', findings,
        note: 'A static check of the module\'s files. "No known violation found" is not a promise that the module is safe: it cannot see what code does at run time.'
    };

    let real;
    try { real = fs.realpathSync(dir); if (!fs.statSync(real).isDirectory()) throw new Error('not a folder'); } catch (err) {
        finding(findings, 'block', 'no-folder', null, null, 'the module folder cannot be read');
        return report;
    }
    report.dir = real;
    walk(real, real, files, findings);

    // ---- the manifest ----
    let manifest = null;
    const manifestFile = files.find((f) => f.rel === 'module.json');
    if (!manifestFile) finding(findings, 'block', 'manifest', 'module.json', null, 'module.json is missing');
    else {
        try {
            if (manifestFile.size > 8192) throw new Error('module.json is larger than 8 KB');
            manifest = JSON.parse(fs.readFileSync(manifestFile.full, 'utf8'));
            if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('module.json must be an object');
        } catch (err) { manifest = null; finding(findings, 'block', 'manifest', 'module.json', null, 'module.json cannot be read: ' + err.message); }
    }

    let entryFile = 'server.js';
    let viewFile = 'view.js';
    let declaredHosts = [];
    if (manifest) {
        if (typeof manifest.id !== 'string' || !ID_RE.test(manifest.id)) finding(findings, 'block', 'manifest', 'module.json', null, '"id" must be 2 to 24 lowercase letters, digits or dashes');
        else report.id = manifest.id;
        if (typeof manifest.title !== 'string' || !manifest.title.trim() || manifest.title.length > 40) finding(findings, 'block', 'manifest', 'module.json', null, '"title" must be 1 to 40 characters');
        else report.title = manifest.title.trim();
        report.version = typeof manifest.version === 'string' ? manifest.version.slice(0, 20) : null;
        const plainJs = (v, fallback) => { const name = v === undefined ? fallback : v; return typeof name === 'string' && name === path.basename(name) && /^[A-Za-z0-9._-]+\.js$/.test(name) ? name : null; };
        entryFile = plainJs(manifest.entry, 'server.js');
        viewFile = plainJs(manifest.view, 'view.js');
        if (!entryFile || !viewFile) finding(findings, 'block', 'manifest', 'module.json', null, '"entry" and "view" must be plain .js file names inside the module folder');
        for (const name of [entryFile, viewFile]) if (name && !files.some((f) => f.rel === name)) finding(findings, 'block', 'missing-file', name, null, 'listed in module.json but not in the folder');

        // capabilities
        const needs = manifest.needs === undefined ? [] : manifest.needs;
        if (!Array.isArray(needs) || needs.some((x) => typeof x !== 'string')) finding(findings, 'block', 'needs', 'module.json', null, '"needs" must be a list of capability names');
        else {
            report.needs = [...new Set(needs)];
            for (const name of report.needs) {
                if (GONE_NEEDS.includes(name)) finding(findings, 'block', 'needs-secret', 'module.json', null, 'asks for "' + name + '", which no longer exists: raw login tokens and Steam Guard secrets never leave the program');
                else if (!KNOWN_NEEDS.includes(name)) finding(findings, 'block', 'needs-unknown', 'module.json', null, 'asks for "' + name + '", which does not exist');
                else if (SECRET_NEEDS.includes(name) && trust !== 'builtin') finding(findings, 'block', 'needs-secret', 'module.json', null, 'asks for "' + name + '": the 2FA operations of the program (set-up and Steam Guard codes). Only the built-in 2FA page may have it');
                else if (name === 'sessions' && trust === 'none') finding(findings, 'block', 'needs-sessions', 'module.json', null, 'asks for "sessions": the real Steam IDs of your accounts and the power to renew their web sessions. A module you add yourself does not get that');
                else if (name === 'sessions') finding(findings, 'warn', 'needs-sessions', 'module.json', null, 'asks for "sessions": it can make the program renew the web sessions of your accounts');
                else finding(findings, 'info', 'needs-' + name, 'module.json', null, 'asks for "' + name + '"' + (['farmRead', 'statsRead', 'accountStatusRead', 'resourceRead', 'fileRead', 'gameMetadata'].includes(name) ? ' (read only)' : name === 'events' ? ' (may publish three public event types and read public ones)' : name === 'deliver' ? ' (may send messages it built to destinations the owner added; no address of its own)' : ''));
            }
        }

        // folders
        const sb = manifest.sandbox && typeof manifest.sandbox === 'object' ? manifest.sandbox : {};
        if (sb.addons === true && trust !== 'builtin') finding(findings, 'block', 'sandbox-addons', 'module.json', null, 'asks to load native code (sandbox.addons)');
        const writes = Array.isArray(sb.write) ? sb.write : [];
        if (writes.length && trust === 'none') finding(findings, 'block', 'sandbox-write', 'module.json', null, 'asks to write outside its own data folder (sandbox.write); use "data": true');
        const reads = Array.isArray(sb.read) ? sb.read : [];
        const extra = [];
        for (const r of reads.slice(0, 20)) {
            if (typeof r !== 'string' || /[{}\0]/.test(r)) { if (trust === 'none') finding(findings, 'block', 'sandbox-read', 'module.json', null, 'a sandbox.read path that is not a plain relative path'); continue; }
            const resolved = path.resolve(real, r);
            if (isInside(real, resolved)) continue;
            if (trust !== 'none' && isInside(root, resolved)) extra.push(resolved);
            else finding(findings, 'block', 'sandbox-read', 'module.json', null, 'asks to read outside its own folder (' + r + ')');
        }
        if (trust !== 'none') {
            for (const x of extra) {
                try {
                    const st = fs.statSync(x);
                    if (st.isDirectory()) { const before = files.length; walk(x, path.dirname(x), files, findings); for (let k = before; k < files.length; k++) files[k].outside = true; }
                    else if (st.isFile()) files.push({ full: x, rel: path.relative(path.dirname(x), x), size: st.size, ext: path.extname(x).toLowerCase(), outside: true });
                } catch (err) { /* a path that does not exist is not read */ }
            }
        }

        // network
        const net = manifest.network;
        if (net !== undefined) {
            const hosts = net && typeof net === 'object' && Array.isArray(net.hosts) ? net.hosts : null;
            if (!hosts || hosts.length > 8) finding(findings, 'block', 'network-manifest', 'module.json', null, '"network.hosts" must be a list of up to 8 host names');
            else {
                for (const h of hosts) {
                    if (typeof h !== 'string' || !HOST_RE.test(h) || /^\d+(\.\d+){3}$/.test(h)) finding(findings, 'block', 'network-host', 'module.json', null, 'the host "' + String(h).slice(0, 60) + '" is not a plain lower-case host name (no address, no wildcard, no port)');
                    else declaredHosts.push(h);
                }
                if (net.reason !== undefined && (typeof net.reason !== 'string' || net.reason.length > 200)) finding(findings, 'block', 'network-manifest', 'module.json', null, '"network.reason" must be text of up to 200 characters');
            }
        }
        // Network Broker endpoints (src/network-broker.js): only the modules that ship with this program may use them; a module from outside has "network: deny".
        const endpoints = net && typeof net === 'object' && Array.isArray(net.endpoints) ? net.endpoints : [];
        if (endpoints.length && trust === 'none') finding(findings, 'block', 'network-endpoints', 'module.json', null, 'declares "network.endpoints": a module that does not ship with this program cannot use the Network Broker (network is denied)');
        report.endpoints = trust === 'none' ? [] : endpoints.filter((e) => typeof e === 'string').slice(0, 8);
        declaredHosts = [...new Set(declaredHosts)];
        report.network = declaredHosts.slice();
    }

    // ---- limits ----
    const sourceFiles = files.filter((f) => f.ext === '.js' || f.ext === '.json' || f.ext === '.css' || f.ext === '.md' || f.ext === '.txt' || f.rel === 'LICENSE' || f.rel === 'LICENSE.md' || f.rel === 'NOTICE');
    if (files.length > MAX_FILES) finding(findings, 'block', 'too-many-files', null, null, 'more than ' + MAX_FILES + ' files');
    const total = files.reduce((n, f) => n + f.size, 0);
    if (total > MAX_TOTAL_BYTES) finding(findings, 'block', 'too-large', null, null, 'more than ' + MAX_TOTAL_BYTES / 1024 / 1024 + ' MB in total');

    // ---- the code ----
    const hashLines = [];
    let networkUsed = false;
    const seenHosts = new Set();
    for (const f of sourceFiles.slice(0, MAX_FILES)) {
        let raw;
        try { raw = fs.readFileSync(f.full); } catch (err) { finding(findings, 'block', 'unreadable', f.rel, null, 'the file cannot be read'); continue; }
        hashLines.push((f.outside ? '>' : '') + f.rel + '\0' + crypto.createHash('sha256').update(raw).digest('hex'));
        if (f.ext !== '.js') continue;
        const text = raw.toString('utf8');
        const isView = f.rel === viewFile && !f.outside;

        const longest = text.split('\n').reduce((m, l) => Math.max(m, l.length), 0);
        if (longest > MAX_LINE) finding(findings, 'block', 'minified', f.rel, null, 'a line of ' + longest + ' characters: minified or obfuscated code cannot be reviewed');
        if ((text.match(/\\x[0-9a-fA-F]{2}/g) || []).length > 20) finding(findings, 'block', 'obfuscated', f.rel, null, 'many \\x escapes: obfuscated text');
        if (text.includes('\0')) finding(findings, 'block', 'binary', f.rel, null, 'not text');

        for (const [re, code, message] of HARD_DENY) {
            const m = re.exec(text);
            if (m) finding(findings, 'block', code, f.rel, lineOf(text, m.index), message);
        }

        const code = stripComments(text);
        if (trust !== 'builtin') {
            const m = SECRET_NAMES.exec(code);
            if (m) finding(findings, 'block', 'secret-name', f.rel, lineOf(code, m.index), 'names something that holds secrets ("' + m[0] + '")');
        }
        const dynamicGlobal = /\b(process|global|globalThis|window|self)\s*\[/.exec(code);
        if (dynamicGlobal) finding(findings, 'block', 'global-bracket', f.rel, lineOf(code, dynamicGlobal.index), 'reaches a global object by a computed name');
        if (/\bprocess\s*\.\s*env\b/.test(code) && !isView) finding(findings, 'warn', 'process-env', f.rel, null, 'reads process.env (the module is started with only HOME, time zone and language)');
        if (/\batob\s*\(|Buffer\s*\.\s*from\s*\([^)]*['"`]base64['"`]/.test(code)) finding(findings, 'warn', 'base64', f.rel, null, 'decodes base64 text (a way to hide code or addresses)');

        if (f.outside) continue; // shared helper files: checked above, and counted as network use only when a module file requires the http helper
        if (isView) {
            for (const [re, rule, message] of VIEW_DENY) {
                const m = re.exec(code);
                if (m) finding(findings, 'block', rule, f.rel, lineOf(code, m.index), message);
            }
            for (const m of code.matchAll(/https?:\/\/([A-Za-z0-9.-]+)/g)) {
                if (m[1].toLowerCase() === 'www.w3.org') continue; // an XML namespace name, never requested
                finding(findings, 'block', 'view-url', f.rel, lineOf(code, m.index), 'a web address in page code (' + m[1].slice(0, 60) + '): the panel page loads nothing from other hosts');
            }
            continue;
        }

        // requires
        for (const m of code.matchAll(/\brequire\s*\(\s*([^)]*?)\s*\)/g)) {
            const arg = m[1];
            const lit = /^(['"`])([^'"`$\\]*)\1$/.exec(arg);
            if (!lit) { finding(findings, 'block', 'dynamic-require', f.rel, lineOf(code, m.index), 'a require call with a name built at run time'); continue; }
            const name = lit[2];
            if (name.startsWith('.')) {
                const target = path.resolve(path.dirname(f.full), name);
                const allowed = isInside(real, target) || (trust !== 'none' && isInside(root, target));
                if (!allowed) finding(findings, 'block', 'require-outside', f.rel, lineOf(code, m.index), 'requires a file outside its own folder (' + name + ')');
                if (/(^|[\\/])(http|broker)(\.js)?$/.test(target) && !isInside(real, target)) networkUsed = true; // the shared helper of the bundled modules (asks the Network Broker)
                continue;
            }
            const builtin = name.replace(/^node:/, '').replace(/\/promises$/, '');
            if (trust === 'builtin' && !ALLOWED_BUILTINS.has(builtin)) continue; // the 2FA page uses the Steam libraries of this program
            if (!ALLOWED_BUILTINS.has(builtin)) { finding(findings, 'block', 'require-denied', f.rel, lineOf(code, m.index), 'requires "' + name.slice(0, 40) + '", which a module may not use (allowed: ' + [...ALLOWED_BUILTINS].join(', ') + ')'); continue; }
            if (NETWORK_BUILTINS.has(builtin)) networkUsed = true;
        }
        if (/^\s*import\s+(?:[\w$*{]|['"])[^;\n]*(?:\bfrom\b|;|$)|^\s*import\s+['"]|^\s*export\s+(?:default|const|let|var|function|class|\{)/m.test(code)) finding(findings, 'block', 'esm', f.rel, null, 'ES module syntax (import/export): modules are plain CommonJS files');

        if (SERVER_NET.test(code)) networkUsed = true;
        for (const m of code.matchAll(/(https?):\/\/([A-Za-z0-9.-]*)/g)) {
            const scheme = m[1];
            const host = m[2].toLowerCase();
            if (host === 'www.w3.org') continue;
            if (code.slice(Math.max(0, m.index - 2), m.index) === '(+') continue; // the contact address inside a User-Agent text, not a request
            seenHosts.add(host);
            if (scheme === 'http') finding(findings, 'block', 'plain-http', f.rel, lineOf(code, m.index), 'an unencrypted address (http://' + host.slice(0, 60) + ')');
            else if (!HOST_RE.test(host) || /^\d+(\.\d+){3}$/.test(host) || host === 'localhost') finding(findings, 'block', 'local-address', f.rel, lineOf(code, m.index), 'an address that is not a public host name (' + host.slice(0, 60) + ')');
            else if (!declaredHosts.includes(host)) finding(findings, 'block', 'undeclared-host', f.rel, lineOf(code, m.index), 'the host ' + host + ' is not listed in module.json "network.hosts"');
        }
        if (networkUsed && /\bhostname\s*:\s*(?!['"`])/.test(code)) finding(findings, 'warn', 'dynamic-host', f.rel, null, 'a request whose host is not written as text: this check cannot tell where it goes');
    }

    if (networkUsed && declaredHosts.length === 0 && trust === 'none') finding(findings, 'block', 'network-undeclared', 'module.json', null, 'the code uses the network but module.json declares no "network.hosts"');
    if (networkUsed && declaredHosts.length === 0 && trust !== 'none') finding(findings, 'warn', 'network-undeclared', 'module.json', null, 'the code uses the network but module.json declares no "network.hosts"');
    if (declaredHosts.length && !networkUsed) finding(findings, 'info', 'network-unused', 'module.json', null, 'declares hosts, but no network use was found');
    if (declaredHosts.length) finding(findings, 'info', 'network-open', 'module.json', null, 'talks to ' + declaredHosts.join(', ') + (trust === 'none' ? '. The sandbox does not stop a module from using the network; the list is what this check enforces and what you should read' : ' through the Network Broker (' + ((report.endpoints || []).join(', ') || 'no endpoints declared') + '): the program builds the request, checks the address and limits it'));

    report.files = files.length;
    report.bytes = total;
    report.hash = crypto.createHash('sha256').update(hashLines.sort().join('\n')).digest('hex');
    report.verdict = findings.some((f) => f.level === 'block') ? 'blocked' : (findings.some((f) => f.level === 'warn') ? 'warnings' : 'clear');
    return report;
}

// "network-open" is a standing note for every module that uses the network; it should not make a clean module look "warned".
function summarize(report) {
    const count = (level) => report.findings.filter((f) => f.level === level).length;
    return { verdict: report.verdict, blocks: count('block'), warnings: count('warn'), infos: count('info') };
}

module.exports = { scanModule, stripComments, summarize, KNOWN_NEEDS, SECRET_NEEDS, ALLOWED_BUILTINS, SCANNER_VERSION, MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES };
