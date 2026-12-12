/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Local web panel. No dependencies, no external resources, no telemetry.
//
// Threat model: the panel controls your Steam accounts, so
//  - it listens on 127.0.0.1 unless you change "web.host" yourself;
//  - every API call needs a session that was opened with the access token
//    (a random 256-bit value in a private file; see "vsa-idle web-token");
//  - the Host header must be a loopback name or one you listed in
//    "web.allowedHosts" (stops DNS rebinding);
//  - state-changing calls must be JSON POSTs whose Origin matches the Host
//    (stops cross-site requests);
//  - wrong tokens are rate limited;
//  - the page is served with a strict Content-Security-Policy and renders all
//    data as text.
// It speaks plain HTTP. On a VPS, keep it on 127.0.0.1 and reach it through an
// SSH tunnel, or put a TLS reverse proxy in front.
//
// There is deliberately no way to type a Steam password into the panel.

const crypto = require('crypto');
const { JIT_OPERATIONS } = require('../jit');
const rolesLib = require('./roles');
const usersLib = require('./users');
const BUILTIN_MODULES = require('../bundled-modules').BUILTIN;
const fs = require('fs');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const path = require('path');

const PUBLIC_DIR = path.join(__dirname, 'public');
const ASSETS = {
    '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
    '/i18n.js': { file: 'i18n.js', type: 'text/javascript; charset=utf-8' },
    '/welcome.js': { file: 'welcome.js', type: 'text/javascript; charset=utf-8' },
    '/style.css': { file: 'style.css', type: 'text/css; charset=utf-8' },
    '/icon.svg': { file: 'icon.svg', type: 'image/svg+xml' }
};

// A tab icon of your own: put icon.png, icon.jpg, icon.webp or icon.ico in the data folder.
const ICON_NAMES = ['icon.png', 'icon.jpg', 'icon.jpeg', 'icon.webp', 'icon.ico'];
const ICON_MAX_BYTES = 512 * 1024;

function sniffImage(buf) {
    if (buf.length > 12 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
    if (buf.length > 6 && buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) return 'image/x-icon';
    return null;
}

const CSP = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    "img-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'self'",
    "frame-ancestors 'none'"
].join('; ');

const { verifyLoginAsync } = require('./auth');
const { buildFrame } = require('./module-frame');
const SESSION_COOKIE = 'vsa_idle_session';
// Over HTTPS the cookie gets the __Host- prefix: a browser then only accepts it with Secure, Path=/ and no Domain, so a
// sibling site or a plain-http page cannot plant or overwrite it.
const SECURE_SESSION_COOKIE = '__Host-' + SESSION_COOKIE;
const SESSION_MAX_AGE_S = 7 * 24 * 3600;
const MAX_BODY_BYTES = 262144; // settings: a selection of a few thousand app IDs fits easily
const MAX_LOGIN_BODY_BYTES = 4096; // login only carries a 64-character token
const MAX_SESSIONS = 20;
const SESSION_IDLE_MS = 8 * 3600 * 1000; // a session nobody used for 8 hours ends (the 7 days above are the absolute limit)
const FAIL_LIMIT = 10;
const FAIL_WINDOW_MS = 60 * 1000;

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];

function sha256(value) {
    return crypto.createHash('sha256').update(String(value)).digest();
}

function safeEqual(a, b) {
    return crypto.timingSafeEqual(sha256(a), sha256(b));
}

// "Host: example.com:8787" -> "example.com"; "[::1]:8787" -> "[::1]"
function hostnameOf(hostHeader) {
    const value = String(hostHeader || '').trim().toLowerCase();
    if (value.startsWith('[')) {
        const end = value.indexOf(']');
        return end === -1 ? '' : value.slice(0, end + 1);
    }
    return value.split(':')[0];
}

function parseCookies(header) {
    const out = {};
    String(header || '').split(';').forEach((part) => {
        const i = part.indexOf('=');
        if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    });
    return out;
}

// Outside this computer the panel must speak TLS: either itself (tls: { cert, key } as PEM text), or behind a proxy on this
// computer that does (behindTlsProxy). Plain HTTP on a reachable address is refused unless insecureHttp is set on purpose.
function checkExposure({ host, tls = null, behindTlsProxy = false, insecureHttp = false }) {
    if (isLoopbackHost(host) || tls || behindTlsProxy || insecureHttp) return;
    throw new Error('The web panel would be reachable on "' + host + '" over plain HTTP, which sends the access token and the session cookie in the clear. ' +
        'Turn on TLS ("web.tls": { "cert": "...", "key": "..." }), put it behind a local TLS proxy ("web.behindTlsProxy": true), keep "web.host" on 127.0.0.1 and use an SSH tunnel, ' +
        'or accept the risk with "web.insecureHttp": true.');
}

function createWebServer({ controller: engineController, token, auth = null, modules = [], host = '127.0.0.1', port = 8787, allowedHosts = [], secureCookie = false, tls = null, behindTlsProxy = false, insecureHttp = false, iconDir = null, apiTokens = null, readAuth = null, readUsers = null, audit = null, jit = null, lockdown = null, onLockdown = null, securityLog = null, onRevoke = null, onAuthUpgrade = null, log, now = () => Date.now() }) {
    checkExposure({ host, tls, behindTlsProxy, insecureHttp });
    // The panel sees the engine only through the narrow, versioned interface of src/control-plane.js (spec 12.12).
    const controller = require('../control-plane').createControlApi(engineController, { onEvent: (ev, data) => { if (typeof securityLog === 'function') securityLog(ev, 'panel', data); } });
    if (typeof token !== 'string' || token.length < 32) throw new Error('The web panel needs an access token of at least 32 characters.');

    const assets = {};
    for (const [route, asset] of Object.entries(ASSETS)) {
        const body = fs.readFileSync(path.join(PUBLIC_DIR, asset.file));
        // The page files are the same for everyone and hold no data: compressed once here, and tagged
        // so the browser can ask "has it changed?" instead of downloading them again on every visit.
        assets[route] = {
            body,
            type: asset.type,
            gzip: body.length > 1024 ? zlib.gzipSync(body, { level: 9 }) : null,
            etag: '"' + crypto.createHash('sha256').update(body).digest('hex').slice(0, 20) + '"'
        };
    }

    // A request counts as secure when it came over this server's own TLS, or over a local proxy that says it did.
    function isSecureRequest(req) {
        if (tls) return true;
        if (!behindTlsProxy) return false;
        return isLoopbackHost(req.socket.remoteAddress || '') && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
    }
    const cookieName = (req) => (isSecureRequest(req) ? SECURE_SESSION_COOKIE : SESSION_COOKIE);
    const cookieFlags = (req) => (isSecureRequest(req) || secureCookie ? '; Secure' : '');
    const readSessionId = (req) => {
        const jar = parseCookies(req.headers.cookie);
        return jar[SECURE_SESSION_COOKIE] || jar[SESSION_COOKIE];
    };
    const hostsOk = new Set([...LOOPBACK_HOSTS, ...allowedHosts.map((h) => h.toLowerCase())]);
    const sessions = new Map(); // session id -> { exp: absolute end (ms), last: last use (ms) }
    // Failed sign-ins are counted per source address (a wrong password from one machine must not lock everybody out), plus a larger
    // global limit as a last guard. The address is the socket's; X-Forwarded-For is read only when the program was told it sits behind a
    // local TLS proxy and the connection really comes from loopback. Addresses are kept in memory only, never logged.
    const failures = new Map(); // source -> times
    let globalFailures = [];

    function baseHeaders(extra = {}) {
        return {
            'Content-Security-Policy': CSP,
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Resource-Policy': 'same-origin',
            'Cache-Control': 'no-store',
            ...extra
        };
    }

    function send(res, status, body, headers = {}) {
        if (tls || behindTlsProxy) headers = Object.assign({ 'Strict-Transport-Security': 'max-age=31536000' }, headers);
        res.writeHead(status, baseHeaders(headers));
        res.end(body);
    }

    function sendJson(res, status, data, headers = {}) {
        send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', ...headers });
    }

    function pruneSessions() {
        const t = now();
        for (const [id, s] of sessions) if (s.exp <= t || t - s.last >= SESSION_IDLE_MS) sessions.delete(id);
    }

    function sourceOf(req) {
        const peer = req.socket.remoteAddress || '?';
        if (behindTlsProxy && isLoopbackHost(peer)) {
            const last = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
            if (/^[0-9a-fA-F:.]{2,45}$/.test(last)) return last;
        }
        return peer;
    }
    function tooManyFailures(source) {
        const t = now();
        globalFailures = globalFailures.filter((f) => t - f < FAIL_WINDOW_MS);
        if (globalFailures.length >= FAIL_LIMIT * 10) return true;
        const mine = (failures.get(source) || []).filter((f) => t - f < FAIL_WINDOW_MS);
        if (mine.length) failures.set(source, mine); else failures.delete(source);
        return mine.length >= FAIL_LIMIT;
    }
    function noteFailure(source) {
        const t = now();
        globalFailures.push(t);
        if (failures.size >= 1000 && !failures.has(source)) failures.delete(failures.keys().next().value);
        failures.set(source, (failures.get(source) || []).concat(t));
    }

    // The panel password can be changed (or removed) while the program runs (vsa-idle web-password). When the stored credentials differ from the
    // ones in use, every session ends at once and the new ones apply; checked at most every 3 s. Nothing is compared in a way that reveals the hash.
    const authPrint = (a) => (a ? crypto.createHash('sha256').update(String(a.username) + '\n' + String(a.hash)).digest('hex').slice(0, 16) : 'none');
    let authCheckedAt = 0;
    // One line in the tamper-evident log for a security operation done in the panel (src/audit-log.js); never breaks the request.
    function note(ev, data, actor) { if (typeof securityLog === 'function') { try { securityLog(ev, actor || 'panel', data); } catch (err) { /* the log must not stop the request */ } } }

    function refreshAuth() {
        if (typeof readAuth !== 'function' && typeof readUsers !== 'function') return;
        const t = now();
        if (t - authCheckedAt < 3000) return;
        authCheckedAt = t;
        if (typeof readUsers === 'function') {
            // a person whose password, role or accounts changed (or who was removed) is signed out at once
            try {
                const list = usersLib.normalize(readUsers());
                for (const [id, s] of sessions) {
                    if (!s.fp) continue;
                    const u = usersLib.find(list, s.user);
                    if (!u || usersLib.fingerprint(u) !== s.fp) sessions.delete(id);
                }
            } catch (err) { /* keep the sessions that exist */ }
        }
        if (typeof readAuth !== 'function') return;
        let latest;
        try { latest = readAuth(); } catch (err) { return; }
        if (authPrint(latest) !== authPrint(auth)) {
            auth = latest || null;
            sessions.clear();
            if (typeof log.info === 'function') log.info('web panel: the panel password changed, every session was signed out');
        }
    }

    function hasSession(req) {
        refreshAuth();
        pruneSessions();
        const id = readSessionId(req);
        if (typeof id !== 'string' || !sessions.has(id)) return false;
        sessions.get(id).last = now();
        return true;
    }

    // who is calling: a session carries the person, the role and the accounts; the panel token (only without a password) is the owner
    function principalOf(req) {
        const id = readSessionId(req);
        const s = typeof id === 'string' ? sessions.get(id) : null;
        if (s) return { name: s.user || 'owner', role: s.role || 'owner', accounts: Array.isArray(s.accounts) ? s.accounts : ['*'] };
        return { name: 'token', role: 'owner', accounts: ['*'] };
    }

    function hasBearer(req) {
        if (auth) return false; // with a user name and password set, the token is not accepted anywhere
        const m = /^Bearer ([0-9a-f]{64})$/i.exec(String(req.headers.authorization || ''));
        return Boolean(m) && safeEqual(m[1].toLowerCase(), token);
    }

    function isAuthed(req) {
        return hasSession(req) || hasBearer(req);
    }

    // Mutating requests: JSON content type (forces a CORS preflight for other
    // sites) and, when the browser sends an Origin, it must be this server.
    // allowNoOrigin: login may come from curl (no Origin); the token itself is the credential there.
    function sameOriginJson(req, allowNoOrigin = false) {
        const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if (type !== 'application/json') return false;

        const origin = req.headers.origin;
        if (origin === undefined) return allowNoOrigin || hasBearer(req); // no browser involved
        try {
            return new URL(origin).host.toLowerCase() === String(req.headers.host || '').toLowerCase();
        } catch (err) {
            return false;
        }
    }

    function readJson(req, limit = MAX_BODY_BYTES) {
        return new Promise((resolve, reject) => {
            let size = 0;
            const chunks = [];
            req.on('data', (chunk) => {
                size += chunk.length;
                if (size > limit) {
                    reject(Object.assign(new Error('Body too large.'), { status: 413 }));
                    req.destroy();
                    return;
                }
                chunks.push(chunk);
            });
            req.on('end', () => {
                try {
                    const text = Buffer.concat(chunks).toString('utf8');
                    resolve(text ? JSON.parse(text) : {});
                } catch (err) {
                    reject(Object.assign(new Error('Invalid JSON.'), { status: 400 }));
                }
            });
            req.on('error', reject);
        });
    }

    // ---- the read-only API for other programs on this machine: /api/v1, bearer tokens of its own (src/api-tokens.js, src/api-v1.js) ----
    const API_RATE_PER_MIN = 60;
    const API_FAIL_PER_MIN = 20;
    const apiHits = new Map(); // token id -> request times in the last minute
    // Failed API requests are counted per source address, per presented token (by its hash, never stored or logged) and, as a last guard, for
    // everybody at a much higher number, so one bad address cannot lock the others out. Addresses stay in memory only.
    const API_FAIL_PER_TOKEN = 5;
    const API_FAIL_GLOBAL_PER_MIN = 400;
    const apiFailBySource = new Map();
    const apiFailByToken = new Map();
    let apiFailsGlobal = [];
    const recent = (list, t) => list.filter((x) => t - x < 60000);
    function apiBlocked(source, tokenKey, t) {
        apiFailsGlobal = recent(apiFailsGlobal, t);
        if (apiFailsGlobal.length >= API_FAIL_GLOBAL_PER_MIN) return true;
        if (recent(apiFailBySource.get(source) || [], t).length >= API_FAIL_PER_MIN) return true;
        return Boolean(tokenKey) && recent(apiFailByToken.get(tokenKey) || [], t).length >= API_FAIL_PER_TOKEN;
    }
    function apiNoteFailure(source, tokenKey, t) {
        apiFailsGlobal.push(t);
        const bump = (map, key) => { if (map.size >= 1000 && !map.has(key)) map.delete(map.keys().next().value); map.set(key, recent(map.get(key) || [], t).concat(t)); };
        bump(apiFailBySource, source);
        if (tokenKey) bump(apiFailByToken, tokenKey);
    }
    function apiLimited(id) {
        const t = now();
        const hits = (apiHits.get(id) || []).filter((x) => t - x < 60000);
        if (hits.length >= API_RATE_PER_MIN) { apiHits.set(id, hits); return true; }
        hits.push(t);
        apiHits.set(id, hits);
        return false;
    }
    function handleApiV1(req, res, url, route) {
        if (!apiTokens || !controller.apiData) return sendJson(res, 404, { error: 'Not available here.' });
        if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' }, { Allow: 'GET' });
        const t = now();
        const source = sourceOf(req);
        const m = /^Bearer (vsa_[A-Za-z0-9_-]{43})$/.exec(String(req.headers.authorization || ''));
        const tokenKey = m ? crypto.createHash('sha256').update(m[1]).digest('hex').slice(0, 16) : null;
        if (apiBlocked(source, tokenKey, t)) return sendJson(res, 429, { error: 'Too many failed requests, wait a minute.' }, { 'Retry-After': '60' });
        const who = m ? apiTokens.verify(m[1]) : null;
        if (!who || !who.scopes.includes('read')) {
            apiNoteFailure(source, tokenKey, t);
            return sendJson(res, 401, { error: 'A valid API token is needed (Authorization: Bearer vsa_...).' }, { 'WWW-Authenticate': 'Bearer' });
        }
        if (apiLimited(who.id)) return sendJson(res, 429, { error: 'Too many requests (' + API_RATE_PER_MIN + ' a minute for each token).' }, { 'Retry-After': '60' });
        const found = require('../api-v1').find(route);
        if (!found) return sendJson(res, 404, { error: 'No such route. See /api/v1/openapi.json.' });
        try {
            const data = found.run(controller.apiData, url.searchParams, controller.apiData.status().version);
            // the data-flow policy (src/flow.js): the API never carries real ids, logins or secrets (the description of the API itself is not data)
            if (!/\/openapi\.json$/.test(route)) {
                const verdict = require('../flow').check('api', data);
                if (!verdict.ok) { log.warn('api: an answer was withheld by the data-flow policy (' + verdict.class + ')'); return sendJson(res, 500, { error: 'Could not read that.' }); }
            }
            return sendJson(res, 200, data);
        } catch (err) {
            return sendJson(res, Number.isInteger(err && err.status) && err.status >= 400 && err.status < 500 ? err.status : 500, { error: Number.isInteger(err && err.status) && err.status < 500 ? String(err.message).slice(0, 200) : 'Could not read that.' });
        }
    }

    async function handle(req, res) {
        if (behindTlsProxy && !tls && !isSecureRequest(req)) {
            return send(res, 403, 'Use HTTPS.', { 'Content-Type': 'text/plain; charset=utf-8' });
        }
        if (!hostsOk.has(hostnameOf(req.headers.host))) {
            return send(res, 403, 'Forbidden host.', { 'Content-Type': 'text/plain; charset=utf-8' });
        }

        const url = new URL(req.url, 'http://panel.invalid');
        const route = url.pathname;

        // ---- static page (contains no data) ----
        if (assets[route]) {
            if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed.');
            const asset = assets[route];
            const headers = { 'Cache-Control': 'no-cache', ETag: asset.etag, Vary: 'Accept-Encoding' };
            const known = String(req.headers['if-none-match'] || '').split(',').map((v) => v.trim().replace(/^W\//, ''));
            if (known.includes(asset.etag)) return send(res, 304, '', headers);
            const gz = asset.gzip && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
            const body = gz ? asset.gzip : asset.body;
            headers['Content-Type'] = asset.type;
            headers['Content-Length'] = String(body.length);
            if (gz) headers['Content-Encoding'] = 'gzip';
            return send(res, 200, req.method === 'HEAD' ? '' : body, headers);
        }

        // ---- Emergency Lockdown (src/lockdown.js): while the local file exists, nothing but the public page and its icon is served ----
        if (lockdown && route !== '/icon') {
            const lk = lockdown.active();
            if (route === '/api/lockdown' && req.method === 'GET') return sendJson(res, 200, lk ? { active: true, since: lk.since } : { active: false });
            if (lk) {
                if (sessions.size) sessions.clear();
                return sendJson(res, 423, { error: 'Emergency Lockdown is on. Unlock it on the machine: vsa-idle lockdown release', lockdown: true });
            }
        }

        // The tab icon is public like the page itself: your own file if there is a valid one, else the built-in mark.
        if (route === '/icon') {
            if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed.');
            let custom = null;
            for (const name of iconDir ? ICON_NAMES : []) {
                try {
                    const file = path.join(iconDir, name);
                    if (fs.statSync(file).size > ICON_MAX_BYTES) continue;
                    const body = fs.readFileSync(file);
                    const type = sniffImage(body);
                    if (type) { custom = { body, type }; break; }
                } catch (err) { /* not there: try the next name */ }
            }
            const icon = custom || { body: assets['/icon.svg'].body, type: assets['/icon.svg'].type };
            return send(res, 200, req.method === 'HEAD' ? '' : icon.body, { 'Content-Type': icon.type, 'Cache-Control': 'no-cache' });
        }

        if (!route.startsWith('/api/') && !route.startsWith('/modules/')) return send(res, 404, 'Not found.', { 'Content-Type': 'text/plain; charset=utf-8' });

        // ---- which sign-in the page should show (public: it reveals nothing but the kind of form) ----
        if (route === '/api/auth') {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            refreshAuth();
            return sendJson(res, 200, { mode: auth ? 'password' : 'token' });
        }

        // ---- login ----
        if (route === '/api/login') {
            if (req.method !== 'POST') return sendJson(res, 405, { error: 'POST only.' });
            if (!sameOriginJson(req, true)) return sendJson(res, 403, { error: 'Bad origin or content type.' });
            refreshAuth();
            const source = sourceOf(req);
            if (tooManyFailures(source)) return sendJson(res, 429, { error: 'Too many failed sign-ins, wait a minute.' });

            let body;
            let loginPerson = null;
            try { body = await readJson(req, MAX_LOGIN_BODY_BYTES); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }

            if (auth) {
                const given = typeof body.username === 'string' && typeof body.password === 'string';
                if (!given || body.username.length > 64 || body.password.length > 256) {
                    noteFailure(source);
                    return sendJson(res, 401, { error: 'Wrong username or password.' });
                }
                // the owner (panel password) or one of the other people (web-users.json); both cost one password check
                let person = null;
                if (typeof readUsers === 'function' && body.username.trim().toLowerCase() !== String(auth.username).toLowerCase()) { try { person = usersLib.find(readUsers(), body.username.trim()); } catch (err) { person = null; } }
                loginPerson = person;
                let result;
                try { result = await verifyLoginAsync(body.username.trim(), body.password, person || auth); } catch (err) {
                    return sendJson(res, 503, { error: 'The server is busy checking other sign-ins. Try again in a moment.' }, { 'Retry-After': '5' });
                }
                if (!result.ok) {
                    noteFailure(source);
                    return sendJson(res, 401, { error: 'Wrong username or password.' });
                }
                if (result.upgrade && !person && typeof onAuthUpgrade === 'function') {
                    // the stored hash is older than the current cost: replaced by a new one now that the password is known to be right
                    try { onAuthUpgrade(result.upgrade); auth.hash = result.upgrade; log.info('web panel: the stored password hash was renewed with the current cost'); } catch (err) { log.warn('web panel: could not renew the stored password hash (' + (err && err.code ? err.code : 'error') + '); the old one keeps working'); }
                }
            } else if (typeof body.token !== 'string' || !safeEqual(body.token.trim(), token)) {
                noteFailure(source);
                return sendJson(res, 401, { error: 'Wrong token.' });
            }

            const previous = readSessionId(req);
            if (previous) sessions.delete(previous); // a new sign-in always gets a new session id
            pruneSessions();
            if (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
            const id = crypto.randomBytes(32).toString('hex');
            sessions.set(id, loginPerson
                ? { exp: now() + SESSION_MAX_AGE_S * 1000, last: now(), user: loginPerson.username, role: loginPerson.role, accounts: loginPerson.accounts.slice(), fp: usersLib.fingerprint(loginPerson) }
                : { exp: now() + SESSION_MAX_AGE_S * 1000, last: now(), user: auth ? auth.username : 'token', role: 'owner', accounts: ['*'], fp: null });
            if (audit) audit.add({ user: loginPerson ? loginPerson.username : (auth ? auth.username : 'token'), role: loginPerson ? loginPerson.role : 'owner', method: 'POST', route: '/api/login', status: 200 });

            return sendJson(res, 200, { ok: true }, {
                'Set-Cookie': cookieName(req) + '=' + id + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + SESSION_MAX_AGE_S + cookieFlags(req)
            });
        }

        // the API for other programs: its own tokens, never the panel session or the panel token
        if (route.startsWith('/api/v1/')) return handleApiV1(req, res, url, route);

        if (!isAuthed(req)) return sendJson(res, 401, { error: 'Not signed in.' });

        // ---- roles (src/web/roles.js): who may call this route; a route that is not listed there is for the owner only ----
        const who = principalOf(req);
        if (!rolesLib.can(who.role, rolesLib.permissionFor(req.method, route))) {
            if (audit) audit.add({ user: who.name, role: who.role, method: req.method, route, status: 403 });
            return sendJson(res, 403, { error: 'Your role (' + who.role + ') cannot do this.' });
        }
        if (audit && req.method !== 'GET') res.on('finish', () => audit.add({ user: who.name, role: who.role, method: req.method, route, status: res.statusCode }));
        // may this person see the account at this position? (accounts are addressed by position; an account outside the scope looks like one that does not exist)
        const accountVisible = (index) => {
            if (rolesLib.hasAllAccounts(who)) return true;
            const snap = controller.snapshot();
            const a = snap && Array.isArray(snap.accounts) ? snap.accounts.find((x) => x.id === index) : null;
            return Boolean(a) && rolesLib.sees(who, a.account);
        };
        if (route === '/api/me') return sendJson(res, 200, { name: who.name, role: who.role, accounts: who.accounts, allAccounts: rolesLib.hasAllAccounts(who) });
        if (route === '/api/lockdown' && req.method === 'POST') {
            // Only the owner may start it; there is no way to end it from here (only "vsa-idle lockdown release" on the machine).
            if (!lockdown || typeof onLockdown !== 'function') return sendJson(res, 404, { error: 'Not available here.' });
            if (!sameOriginJson(req) || who.role !== 'owner') return sendJson(res, 403, { error: 'Only the owner can do that.' });
            try {
                lockdown.engage({ reason: 'started from the panel', by: who.name || 'owner' });
                note('lockdown.on', { reason: 'started from the panel' }, 'panel:' + String(who.name));
                if (audit) audit.add({ user: who.name, role: who.role, method: 'POST', route, status: 200 });
                Promise.resolve(onLockdown()).catch(() => {});
            } catch (err) { return sendJson(res, 500, { error: 'Could not start the lockdown: ' + String(err.message).slice(0, 120) }); }
            return sendJson(res, 200, { ok: true, active: true });
        }
        // ---- account operations (src/account-ops.js): what runs, what was refused and why, and what needs a look ----
        if (route === '/api/operations' && req.method === 'GET') {
            if (typeof controller.operations !== 'function') return sendJson(res, 404, { error: 'Not available here.' });
            return sendJson(res, 200, controller.operations());
        }
        const opCancel = /^\/api\/operations\/([a-z0-9-]{3,40})\/cancel$/.exec(route);
        if (opCancel) {
            if (req.method !== 'POST' || !sameOriginJson(req) || typeof controller.cancelOperation !== 'function') return sendJson(res, 403, { error: 'Bad request.' });
            const r = controller.cancelOperation(opCancel[1]);
            note('operation.cancel', { id: opCancel[1], ok: r.ok }, 'panel:' + String(who.name));
            return sendJson(res, r.ok ? 200 : 409, r);
        }
        if (route === '/api/audit') return sendJson(res, 200, { entries: audit ? audit.last(200) : [] });

        // ---- API tokens (made and revoked by the owner; the value is shown once) ----
        if (route === '/api/tokens') {
            if (!apiTokens) return sendJson(res, 404, { error: 'Not available here.' });
            if (req.method === 'GET') return sendJson(res, 200, { tokens: apiTokens.list(), max: require('../api-tokens').MAX_TOKENS, defaultDays: require('../api-tokens').DEFAULT_DAYS });
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            let body;
            try { body = await readJson(req, 2048); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            try {
                if (body && body.revoke !== undefined) {
                    if (typeof body.revoke !== 'string') throw new Error('"revoke" must be a token id.');
                    const done = apiTokens.revoke(body.revoke);
                    if (done) { log.info('API token revoked from the web panel: ' + body.revoke); note('api.token.revoke', { id: body.revoke }, 'panel:' + String(who.name)); }
                    return sendJson(res, 200, { ok: done, tokens: apiTokens.list() });
                }
                const made = apiTokens.create({ label: body && body.label, days: body && body.days === undefined ? undefined : body.days });
                note('api.token.create', { id: made.id, label: made.label }, 'panel:' + String(who.name));
                log.info('API token created from the web panel: ' + made.id + ' ("' + made.label + '", read only, ' + new Date(made.expiresAt).toISOString().slice(0, 10) + ')');
                return sendJson(res, 200, { ok: true, created: made, tokens: apiTokens.list() });
            } catch (err) {
                return sendJson(res, 400, { error: String(err.message).slice(0, 200) });
            }
        }

        // ---- the Modules page: what is installed, what the safety check found, switch on or off (code is never added from here) ----
        if (route === '/api/module-center') {
            if (typeof controller.moduleCenter !== 'function') return sendJson(res, 404, { error: 'Not available here.' });
            if (req.method === 'GET') return sendJson(res, 200, controller.moduleCenter());
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            let body;
            try { body = await readJson(req, 1024); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            try {
                if (!body || (body.action !== 'enable' && body.action !== 'disable') || typeof body.id !== 'string') throw new Error('Say which module and whether to enable or disable it.');
                return sendJson(res, 200, controller.moduleSet(body.id, body.action === 'enable'));
            } catch (err) {
                return sendJson(res, 400, { error: String(err.message).slice(0, 200) });
            }
        }

        // ---- Oversight: Notification Center inbox, Module Observatory, Account Security Monitor (owner only; nothing here changes an account or a setting) ----
        if (route === '/api/oversight' || route === '/api/inbox') {
            if (who.role !== 'owner') return sendJson(res, 403, { error: 'Only the owner can open this page.' });
            if (route === '/api/oversight') {
                if (req.method !== 'GET' || typeof controller.oversight !== 'function') return sendJson(res, 404, { error: 'Not available here.' });
                try { return sendJson(res, 200, await controller.oversight()); } catch (err) { return sendJson(res, 500, { error: 'Could not read this page.' }); }
            }
            if (req.method !== 'POST' || !sameOriginJson(req) || typeof controller.inboxOp !== 'function') return sendJson(res, 403, { error: 'Bad request.' });
            let body;
            try { body = await readJson(req, 512); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            try {
                if (!body || !['read', 'readall', 'remove', 'clear'].includes(body.op) || (body.op !== 'readall' && body.op !== 'clear' && (typeof body.id !== 'string' || body.id.length > 40))) throw new Error('Say what to do with which entry.');
                if (body.op === 'clear' && body.confirm !== true) throw new Error('Send "confirm": true to empty the inbox.');
                const r = controller.inboxOp(body.op, body.id);
                note('inbox.' + body.op, {}, 'panel:' + String(who.name));
                return sendJson(res, 200, r);
            } catch (err) { return sendJson(res, 400, { error: String(err.message).slice(0, 200) }); }
        }

        // ---- panel modules (folders the owner listed in config.json) ----
        if (route === '/api/modules') {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            return sendJson(res, 200, { modules: modules.map((m) => ({ id: m.id, title: m.title, version: m.version, builtin: BUILTIN_MODULES.includes(m.id) })) });
        }
        const modRevoke = /^\/api\/modules\/([a-z][a-z0-9-]{1,23})\/revoke$/.exec(route);
        if (modRevoke) {
            if (req.method !== 'POST') return sendJson(res, 405, { error: 'POST only.' });
            if (!sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            const target = modules.find((m) => m.id === modRevoke[1]);
            if (!target || typeof target.revoke !== 'function') return sendJson(res, 404, { error: 'No such module.' });
            let rb;
            try { rb = await readJson(req, 4096); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            const caps = Array.isArray(rb.capabilities) ? rb.capabilities.filter((c) => typeof c === 'string').slice(0, 10) : null;
            const result = await target.revoke({ capabilities: caps, stop: rb.stop === true });
            note('module.revoke', { id: target.id, stop: rb.stop === true, allBlocked: Boolean(result && result.noActiveAccess) }, 'panel:' + String(who.name));
            if (typeof onRevoke === 'function') { try { onRevoke(target.id, result); } catch (err) { /* the result is still returned */ } }
            log.info('module ' + target.id + ': permissions withdrawn from the panel (' + (result.withdrawn.join(', ') || 'none') + ')');
            return sendJson(res, 200, result);
        }
        const modApi = /^\/api\/modules\/([a-z][a-z0-9-]{1,23})\/(.{0,200})$/.exec(route);
        if (modApi) {
            const mod = modules.find((m) => m.id === modApi[1]);
            if (!mod) return sendJson(res, 404, { error: 'No such module.' });
            let body = {};
            if (req.method === 'POST') {
                if (!sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
                try { body = await readJson(req, 65536); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            } else if (req.method !== 'GET') {
                return sendJson(res, 405, { error: 'GET or POST only.' });
            }
            // A click of the signed-in user on a sensitive button is the consent for that one operation (src/jit.js): single-use, seconds long, this account only.
            let consent = null;
            const jitOp = jit ? Object.keys(JIT_OPERATIONS).find((op) => JIT_OPERATIONS[op] === req.method + ' ' + modApi[2] && op.split('.')[0] === mod.id) : null;
            if (jitOp && body && typeof body.id === 'string') consent = jit.issue({ module: mod.id, op: jitOp, account: body.id });
            try {
                const out = await mod.handle({ method: req.method, route: modApi[2], body });
                return sendJson(res, 200, out === undefined ? { ok: true } : out);
            } catch (err) {
                return sendJson(res, Number.isInteger(err && err.status) && err.status >= 400 && err.status < 600 ? err.status : 500, { error: String(err && err.message ? err.message : 'Module error.').slice(0, 300) });
            } finally {
                if (consent) jit.drop(consent.id); // whatever was not used is gone when the request ends
            }
        }
        // Withdraw a module's permissions at once (spec 12.5): POST /api/modules/ID/revoke { capabilities?: [...], stop?: bool }
        // The page of one module, for a sandboxed frame (src/web/module-frame.js). Needs the signed-in session like every other route here.
        const modFrame = /^\/modules\/([a-z][a-z0-9-]{1,23})\/frame$/.exec(route);
        if (modFrame) {
            const mod = modules.find((m) => m.id === modFrame[1]);
            if (!mod) return send(res, 404, 'Not found.', { 'Content-Type': 'text/plain; charset=utf-8' });
            if (req.method !== 'GET') return send(res, 405, 'Method not allowed.');
            let built;
            try { built = buildFrame({ id: mod.id, nonce: new URL(req.url, 'http://localhost').searchParams.get('n'), viewFile: mod.viewPath }); } catch (err) { return send(res, 400, 'Bad request.', { 'Content-Type': 'text/plain; charset=utf-8' }); }
            // this document has its own policy (the panel's is not loosened); it may be framed by this panel only
            return send(res, 200, built.html, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': built.csp });
        }

        if (route === '/api/logout') {
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            const id = readSessionId(req);
            let everywhere = false;
            if (id && sessions.has(id)) {
                try { const body = await readJson(req, 256); everywhere = Boolean(body) && body.all === true; } catch (err) { /* plain sign-out */ }
            }
            if (everywhere) { sessions.clear(); if (typeof log.info === 'function') log.info('web panel: every session was signed out'); } else if (id) sessions.delete(id);
            return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookieName(req) + '=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' + cookieFlags(req) });
        }

        // ---- read-only data ----
        if (route === '/api/state') {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            return sendJson(res, 200, rolesLib.filterState(controller.snapshot(), who));
        }

        // the anonymized report (src/report.js): built on demand from the redacted log buffer, shown in a preview and copied only by a click
        if (route === '/api/report') {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            return sendJson(res, 200, { text: typeof controller.report === 'function' ? controller.report() : '' });
        }

        if (route === '/api/logs') {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            return sendJson(res, 200, { lines: controller.logs() });
        }

        // ---- game selection and rotation time ----
        if (route === '/api/settings') {
            if (req.method === 'GET') return sendJson(res, 200, controller.settings());

            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });

            let body;
            try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }

            try {
                return sendJson(res, 200, { ok: true, settings: controller.updateSettings(body) });
            } catch (err) {
                // Validation messages are written for people and contain no secrets.
                return sendJson(res, 400, { error: String(err.message).replace(/^Invalid config: /, '') });
            }
        }

        // ---- card farming on/off and numbers ----
        if (route === '/api/farm') {
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            let body;
            try { body = await readJson(req, 1024); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            try {
                return sendJson(res, 200, { ok: true, farm: controller.updateFarm(body) });
            } catch (err) {
                return sendJson(res, 400, { error: String(err.message).replace(/^Invalid config: /, '') });
            }
        }

        // ---- panel language and time zone ----
        if (route === '/api/ui') {
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            let body;
            try { body = await readJson(req, 1024); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            try {
                return sendJson(res, 200, { ok: true, ui: controller.updateUi(body) });
            } catch (err) {
                return sendJson(res, 400, { error: String(err.message).replace(/^Invalid config: /, '') });
            }
        }

        // ---- per-account settings ----
        if (route === '/api/account-settings') {
            if (req.method === 'GET') return sendJson(res, 200, { accounts: controller.accountSettings() });
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            let body;
            try { body = await readJson(req, 2048); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            try {
                if (!Number.isInteger(body.id)) throw new Error('Invalid config: "id" must be a whole number.');
                return sendJson(res, 200, { ok: true, override: controller.updateAccountSettings(body.id, body.patch) });
            } catch (err) {
                return sendJson(res, 400, { error: String(err.message).replace(/^Invalid config: /, '') });
            }
        }

        // ---- remove an account (its saved login is deleted from this machine) ----
        if (route === '/api/accounts/remove') {
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            if (typeof controller.removeAccount !== 'function') return sendJson(res, 404, { error: 'Not available here.' });
            let body;
            try { body = await readJson(req, 1024); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            try {
                if (!Number.isInteger(body.id) || typeof body.label !== 'string') throw new Error('Invalid config: "id" and "label" are required.');
                await controller.removeAccount(body.id, body.label);
                return sendJson(res, 200, { ok: true });
            } catch (err) {
                return sendJson(res, 400, { error: String(err.message).replace(/^Invalid config: /, '') });
            }
        }

        // ---- forget account (src/forget.js): the preview lists what exists, the run needs the confirmation word ----
        if (route === '/api/accounts/forget/preview' || route === '/api/accounts/forget') {
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            if (typeof controller.forgetPreview !== 'function') return sendJson(res, 404, { error: 'Not available here.' });
            let body;
            try { body = await readJson(req, 4096); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            try {
                if (!Number.isInteger(body.id) || typeof body.label !== 'string') throw new Error('"id" and "label" are required.');
                if (route.endsWith('/preview')) return sendJson(res, 200, controller.forgetPreview(body.id, body.label));
                if (body.confirm !== 'FORGET') throw new Error('Type FORGET to confirm.');
                const ids = Array.isArray(body.only) && body.only.length <= 20 && body.only.every((x) => typeof x === 'string' && x.length <= 40) ? body.only : null;
                if (ids === null) throw new Error('"only" must be a list of the categories to remove.');
                return sendJson(res, 200, await controller.forgetRun(body.id, body.label, ids));
            } catch (err) {
                return sendJson(res, 400, { error: String(err.message).replace(/^Invalid config: /, '') });
            }
        }

        // ---- Rep4Rep Insights (spec 21.8): read-only analysis; GET only, nothing here changes a switch or starts a pass. ----
        if (route === '/api/rep4rep/insights') {
            if (typeof controller.rep4repInsights !== 'function') return sendJson(res, 404, { error: 'Not available here.' });
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'Read only.' });
            return sendJson(res, 200, controller.rep4repInsights() || { readOnly: true, available: false });
        }

        // ---- Shared Intelligence (spec 21.9): what the shared public-metadata cache holds; POST { source? } empties it (all sources, or one). ----
        if (route === '/api/shared-intelligence') {
            if (typeof controller.sharedIntelligence !== 'function') return sendJson(res, 404, { error: 'Not available here.' });
            if (req.method === 'GET') return sendJson(res, 200, controller.sharedIntelligence());
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            let body;
            try { body = await readJson(req, 512); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            const source = body && typeof body.source === 'string' && /^[a-z][a-z0-9.-]{1,47}$/.test(body.source) ? body.source : null;
            if (body && body.source !== undefined && source === null) return sendJson(res, 400, { error: 'Bad source name.' });
            return sendJson(res, 200, Object.assign({ ok: true }, controller.sharedIntelligenceClear(source)));
        }

        // ---- Rep4Rep bot: status, master switch, per-account switch, run now. The API key is never accepted or shown here. ----
        if (route === '/api/rep4rep') {
            if (typeof controller.rep4rep !== 'function') return sendJson(res, 404, { error: 'Not available here.' });
            if (req.method === 'GET') return sendJson(res, 200, controller.rep4rep() || { enabled: false, hasKey: false, accounts: [] });
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            let body;
            try { body = await readJson(req, 1024); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            try {
                if (body && body.run === true) return sendJson(res, 200, { ok: true, state: controller.rep4repRun() });
                return sendJson(res, 200, { ok: true, state: controller.rep4repUpdate(body || {}) });
            } catch (err) {
                return sendJson(res, 400, { error: String(err.message).slice(0, 200) });
            }
        }

        // ---- statistics (counters kept on this machine) ----
        // ---- Project group: which accounts may join the Steam group of the project. Only on a click; the group link is set on the command line. ----
        if (route === '/api/group') {
            if (typeof controller.group !== 'function') return sendJson(res, 404, { error: 'Not available here.' });
            if (req.method === 'GET') return sendJson(res, 200, controller.group());
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            let body;
            try { body = await readJson(req, 4096); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            try {
                const results = await controller.groupJoin(body && body.accounts);
                return sendJson(res, 200, { ok: true, results, state: controller.group() });
            } catch (err) {
                return sendJson(res, 400, { error: String(err.message).slice(0, 200) });
            }
        }

        if (route === '/api/stats') {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            if (!rolesLib.hasAllAccounts(who)) return sendJson(res, 403, { error: 'The statistics cover every account; your role sees only the accounts assigned to it.' });
            const days = Number(url.searchParams.get('days'));
            return sendJson(res, 200, controller.stats(Number.isInteger(days) && days >= 1 && days <= 90 ? days : 14));
        }

        // ---- one backup now: made, sent by the notifier, deleted from this machine ----
        if (route === '/api/backup/send') {
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            if (typeof controller.sendBackupNow !== 'function') return sendJson(res, 404, { error: 'Not available here.' });
            try {
                return sendJson(res, 200, await controller.sendBackupNow());
            } catch (err) {
                return sendJson(res, 400, { error: String(err && err.message ? err.message : 'failed').slice(0, 300) });
            }
        }

        // ---- the interface between the panel and the engine: version, methods, counters ----
        if (route === '/api/control-api') {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            return sendJson(res, 200, { version: controller.controlApi.version, methods: controller.controlApi.methods(), counters: controller.controlApi.counters() });
        }

        // ---- the resource profile and whether new work is held (src/resource-governor.js) ----
        if (route === '/api/resources') {
            if (req.method !== 'GET' || typeof controller.resources !== 'function') return sendJson(res, 404, { error: 'Not available here.' });
            return sendJson(res, 200, controller.resources());
        }
        if (route === '/api/resources/profile') {
            if (req.method !== 'POST' || !sameOriginJson(req) || typeof controller.setResourceProfile !== 'function') return sendJson(res, 403, { error: 'Bad request.' });
            let body;
            try { body = await readJson(req, 512); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            try { controller.setResourceProfile(body && body.profile); } catch (err) { return sendJson(res, err.status || 400, { error: String(err.message).slice(0, 200) }); }
            note('resources.profile', { profile: String(body.profile) }, 'panel:' + String(who.name));
            return sendJson(res, 200, controller.resources());
        }

        // ---- this machine (disk, memory), the automatic backup and the free offers ----
        if (route === '/api/system') {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            return sendJson(res, 200, typeof controller.system === 'function' ? controller.system() : { system: null, backup: null, freeGames: null });
        }

        // ---- how you appear on Steam ----
        if (route === '/api/persona') {
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            let body;
            try { body = await readJson(req, 1024); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            try {
                return sendJson(res, 200, { ok: true, persona: controller.setPersona(body.persona) });
            } catch (err) {
                return sendJson(res, 400, { error: String(err.message).replace(/^Invalid config: /, '') });
            }
        }

        // ---- game artwork (downloaded by this process and cached; the browser never goes to the internet) ----
        const art = /^\/api\/art\/(\d{1,10})$/.exec(route);
        if (art) {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            const image = controller.art ? await controller.art(Number(art[1])) : null;
            if (!image) return sendJson(res, 404, { error: 'No image.' });
            return send(res, 200, image, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
        }

        const avatar = /^\/api\/accounts\/(\d{1,3})\/avatar$/.exec(route);
        if (avatar) {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            if (!accountVisible(Number(avatar[1]))) return sendJson(res, 404, { error: 'No image.' });
            const image = controller.avatar ? await controller.avatar(Number(avatar[1])) : null;
            if (!image) return sendJson(res, 404, { error: 'No image.' });
            return send(res, 200, image, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
        }

        const library = /^\/api\/accounts\/(\d{1,3})\/library$/.exec(route);
        if (library) {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            if (!accountVisible(Number(library[1]))) return sendJson(res, 404, { error: 'No such account.' });
            const games = controller.library(Number(library[1]));
            if (games === null) return sendJson(res, 404, { error: 'No such account.' });
            return sendJson(res, 200, { games });
        }

        // ---- games library extras (spec 13.9): favorites, tags, saved filters, filtered view, export, copy selection ----
        if (route === '/api/library-meta' || route === '/api/library-view' || route === '/api/accounts/copy-selection') {
            if (route === '/api/library-meta' && req.method === 'GET') {
                if (typeof controller.libraryMeta !== 'function') return sendJson(res, 404, { error: 'Not available here.' });
                return sendJson(res, 200, controller.libraryMeta());
            }
            if (req.method !== 'POST' || !sameOriginJson(req) || typeof controller.libraryMetaOp !== 'function') return sendJson(res, 403, { error: 'Bad request.' });
            let lb;
            try { lb = await readJson(req, 64 * 1024); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            if (!lb || typeof lb !== 'object' || Array.isArray(lb)) return sendJson(res, 400, { error: 'Bad request.' });
            try {
                if (route === '/api/library-meta') return sendJson(res, 200, controller.libraryMetaOp(lb));
                if (route === '/api/library-view') {
                    if (!Number.isInteger(lb.id) || !accountVisible(lb.id)) return sendJson(res, 404, { error: 'No such account.' });
                    const v = controller.libraryView(lb.id, lb.filter === undefined ? null : lb.filter);
                    return v === null ? sendJson(res, 404, { error: 'No such account.' }) : sendJson(res, 200, v);
                }
                if (!Number.isInteger(lb.from) || !Number.isInteger(lb.to) || !accountVisible(lb.from) || !accountVisible(lb.to)) return sendJson(res, 404, { error: 'No such account.' });
                return sendJson(res, 200, controller.copySelection(lb.from, lb.to));
            } catch (err) { return sendJson(res, err.status || 500, { error: String(err.message).slice(0, 200) }); }
        }
        const lexp = /^\/api\/accounts\/(\d{1,3})\/library-export\/(csv|json|txt)$/.exec(route);
        if (lexp) {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            if (typeof controller.libraryExport !== 'function' || !accountVisible(Number(lexp[1]))) return sendJson(res, 404, { error: 'No such account.' });
            try {
                const out = controller.libraryExport(Number(lexp[1]), lexp[2], null);
                if (out === null) return sendJson(res, 404, { error: 'No such account.' });
                return send(res, 200, out.body, { 'Content-Type': out.type, 'Content-Disposition': 'attachment; filename="games.' + lexp[2] + '"', 'Cache-Control': 'no-store' });
            } catch (err) { return sendJson(res, err.status || 500, { error: String(err.message).slice(0, 200) }); }
        }

        // ---- sign in by QR code: the page draws the code and shows the progress; the login token never reaches the page ----
        if (route === '/api/qr' || route === '/api/qr/start' || route === '/api/qr/cancel') {
            if (typeof controller.qrState !== 'function') return sendJson(res, 404, { error: 'QR sign-in is not available here.' });
            if (route === '/api/qr') {
                if (req.method !== 'GET') return send(res, 405, 'Method not allowed.');
                return sendJson(res, 200, controller.qrState());
            }
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            try { await readJson(req, 256); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            return sendJson(res, 200, route === '/api/qr/start' ? controller.qrStart() : controller.qrCancel());
        }

        // ---- controls: /api/accounts/<id>/pause|resume ----
        const control = /^\/api\/accounts\/(\d{1,3})\/(pause|resume)$/.exec(route);
        if (control) {
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            if (!accountVisible(Number(control[1]))) return sendJson(res, 404, { error: 'No such account.' });
            const changed = controller[control[2]](Number(control[1]));
            if (changed === null) return sendJson(res, 404, { error: 'No such account.' });
            return sendJson(res, 200, { ok: true, changed });
        }

        // ---- "check card drops now": POST /api/accounts/<id>/farm-check (cooldown and hourly cap in src/farm-scheduler.js) ----
        const fcheck = /^\/api\/accounts\/(\d{1,3})\/farm-check$/.exec(route);
        if (fcheck) {
            if (req.method !== 'POST' || !sameOriginJson(req) || typeof controller.farmCheckNow !== 'function') return sendJson(res, 403, { error: 'Bad request.' });
            if (!accountVisible(Number(fcheck[1]))) return sendJson(res, 404, { error: 'No such account.' });
            const r = controller.farmCheckNow(Number(fcheck[1]));
            if (r === null) return sendJson(res, 404, { error: 'No such account.' });
            return sendJson(res, r.ok ? 200 : 429, r.ok ? { ok: true } : { error: String(r.reason).slice(0, 160), retryInMs: Number.isFinite(r.retryInMs) ? Math.round(r.retryInMs) : null });
        }

        // ---- quarantine: POST /api/accounts/<id>/quarantine { on: true|false } ----
        const quar = /^\/api\/accounts\/(\d{1,3})\/quarantine$/.exec(route);
        if (quar) {
            if (req.method !== 'POST' || !sameOriginJson(req) || typeof controller.quarantine !== 'function') return sendJson(res, 403, { error: 'Bad request.' });
            if (!accountVisible(Number(quar[1]))) return sendJson(res, 404, { error: 'No such account.' });
            let qb;
            try { qb = await readJson(req, 512); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
            if (!qb || typeof qb.on !== 'boolean') return sendJson(res, 400, { error: '"on" must be true or false.' });
            let changed;
            try { changed = controller.quarantine(Number(quar[1]), qb.on); } catch (err) { return sendJson(res, 400, { error: String(err.message).slice(0, 160) }); }
            if (changed === null) return sendJson(res, 404, { error: 'No such account.' });
            note(qb.on ? 'account.quarantine' : 'account.quarantine.release', { account: Number(quar[1]) }, 'panel:' + String(who.name));
            return sendJson(res, 200, { ok: true, changed });
        }

        return sendJson(res, 404, { error: 'Not found.' });
    }

    const onRequest = (req, res) => {
        handle(req, res).catch((err) => {
            if (log) log.warn('web panel: request failed (' + (err && err.message ? err.message : 'unknown') + ')');
            if (!res.headersSent) sendJson(res, 500, { error: 'Internal error.' });
            else res.end();
        });
    };
    const server = tls ? https.createServer({ cert: tls.cert, key: tls.key, minVersion: 'TLSv1.2' }, onRequest) : http.createServer(onRequest);

    server.headersTimeout = 10000;
    server.requestTimeout = 15000;
    server.keepAliveTimeout = 5000;
    server.maxHeadersCount = 50;

    return {
        server,
        signOutAll() { const n = sessions.size; sessions.clear(); return n; },
        listen() {
            return new Promise((resolve, reject) => {
                server.once('error', reject);
                server.listen(port, host, () => {
                    server.removeListener('error', reject);
                    resolve(server.address());
                });
            });
        },
        close() {
            return new Promise((resolve) => {
                server.close(() => resolve());
                if (server.closeAllConnections) server.closeAllConnections();
            });
        }
    };
}

function isLoopbackHost(host) {
    const h = String(host).toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]' || /^127\./.test(h);
}

module.exports = { createWebServer, isLoopbackHost, hostnameOf, checkExposure, SESSION_COOKIE, SECURE_SESSION_COOKIE };
