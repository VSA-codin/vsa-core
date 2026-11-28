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
const fs = require('fs');
const http = require('http');
const zlib = require('zlib');
const path = require('path');

const PUBLIC_DIR = path.join(__dirname, 'public');
const ASSETS = {
    '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
    '/i18n.js': { file: 'i18n.js', type: 'text/javascript; charset=utf-8' },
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
    "frame-ancestors 'none'"
].join('; ');

const { verifyLogin } = require('./auth');
const SESSION_COOKIE = 'vsa_idle_session';
const SESSION_MAX_AGE_S = 7 * 24 * 3600;
const MAX_BODY_BYTES = 262144; // settings: a selection of a few thousand app IDs fits easily
const MAX_LOGIN_BODY_BYTES = 4096; // login only carries a 64-character token
const MAX_SESSIONS = 20;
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

function createWebServer({ controller, token, auth = null, modules = [], host = '127.0.0.1', port = 8787, allowedHosts = [], secureCookie = false, iconDir = null, log, now = () => Date.now() }) {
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

    const cookieFlags = secureCookie ? '; Secure' : '';
    const hostsOk = new Set([...LOOPBACK_HOSTS, ...allowedHosts.map((h) => h.toLowerCase())]);
    const sessions = new Map(); // session id -> expiry (ms)
    let failures = [];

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
        res.writeHead(status, baseHeaders(headers));
        res.end(body);
    }

    function sendJson(res, status, data, headers = {}) {
        send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', ...headers });
    }

    function pruneSessions() {
        const t = now();
        for (const [id, exp] of sessions) if (exp <= t) sessions.delete(id);
    }

    function tooManyFailures() {
        const t = now();
        failures = failures.filter((f) => t - f < FAIL_WINDOW_MS);
        return failures.length >= FAIL_LIMIT;
    }

    function hasSession(req) {
        pruneSessions();
        const id = parseCookies(req.headers.cookie)[SESSION_COOKIE];
        return typeof id === 'string' && sessions.has(id);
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

    async function handle(req, res) {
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
            return sendJson(res, 200, { mode: auth ? 'password' : 'token' });
        }

        // ---- login ----
        if (route === '/api/login') {
            if (req.method !== 'POST') return sendJson(res, 405, { error: 'POST only.' });
            if (!sameOriginJson(req, true)) return sendJson(res, 403, { error: 'Bad origin or content type.' });
            if (tooManyFailures()) return sendJson(res, 429, { error: 'Too many failed sign-ins, wait a minute.' });

            let body;
            try { body = await readJson(req, MAX_LOGIN_BODY_BYTES); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }

            if (auth) {
                const given = typeof body.username === 'string' && typeof body.password === 'string';
                if (!given || body.username.length > 64 || body.password.length > 256 || !verifyLogin(body.username.trim(), body.password, auth)) {
                    failures.push(now());
                    return sendJson(res, 401, { error: 'Wrong user name or password.' });
                }
            } else if (typeof body.token !== 'string' || !safeEqual(body.token.trim(), token)) {
                failures.push(now());
                return sendJson(res, 401, { error: 'Wrong token.' });
            }

            pruneSessions();
            if (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
            const id = crypto.randomBytes(32).toString('hex');
            sessions.set(id, now() + SESSION_MAX_AGE_S * 1000);

            return sendJson(res, 200, { ok: true }, {
                'Set-Cookie': SESSION_COOKIE + '=' + id + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + SESSION_MAX_AGE_S + cookieFlags
            });
        }

        if (!isAuthed(req)) return sendJson(res, 401, { error: 'Not signed in.' });

        // ---- panel modules (folders the owner listed in config.json) ----
        if (route === '/api/modules') {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            return sendJson(res, 200, { modules: modules.map((m) => ({ id: m.id, title: m.title, version: m.version })) });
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
            try {
                const out = await mod.handle({ method: req.method, route: modApi[2], body });
                return sendJson(res, 200, out === undefined ? { ok: true } : out);
            } catch (err) {
                return sendJson(res, Number.isInteger(err && err.status) && err.status >= 400 && err.status < 600 ? err.status : 500, { error: String(err && err.message ? err.message : 'Module error.').slice(0, 300) });
            }
        }
        const modView = /^\/modules\/([a-z][a-z0-9-]{1,23})\/view\.js$/.exec(route);
        if (modView) {
            const mod = modules.find((m) => m.id === modView[1]);
            if (!mod) return send(res, 404, 'Not found.', { 'Content-Type': 'text/plain; charset=utf-8' });
            if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed.');
            let script;
            try { script = fs.readFileSync(mod.viewPath); } catch (err) { return send(res, 404, 'Not found.', { 'Content-Type': 'text/plain; charset=utf-8' }); }
            return send(res, 200, req.method === 'HEAD' ? '' : script, { 'Content-Type': 'application/javascript; charset=utf-8' });
        }

        if (route === '/api/logout') {
            if (req.method !== 'POST' || !sameOriginJson(req)) return sendJson(res, 403, { error: 'Bad request.' });
            const id = parseCookies(req.headers.cookie)[SESSION_COOKIE];
            if (id) sessions.delete(id);
            return sendJson(res, 200, { ok: true }, { 'Set-Cookie': SESSION_COOKIE + '=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' + cookieFlags });
        }

        // ---- read-only data ----
        if (route === '/api/state') {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            return sendJson(res, 200, controller.snapshot());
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
                controller.removeAccount(body.id, body.label);
                return sendJson(res, 200, { ok: true });
            } catch (err) {
                return sendJson(res, 400, { error: String(err.message).replace(/^Invalid config: /, '') });
            }
        }

        // ---- statistics (counters kept on this machine) ----
        if (route === '/api/stats') {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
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
            const image = controller.avatar ? await controller.avatar(Number(avatar[1])) : null;
            if (!image) return sendJson(res, 404, { error: 'No image.' });
            return send(res, 200, image, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
        }

        const library = /^\/api\/accounts\/(\d{1,3})\/library$/.exec(route);
        if (library) {
            if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only.' });
            const games = controller.library(Number(library[1]));
            if (games === null) return sendJson(res, 404, { error: 'No such account.' });
            return sendJson(res, 200, { games });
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
            const changed = controller[control[2]](Number(control[1]));
            if (changed === null) return sendJson(res, 404, { error: 'No such account.' });
            return sendJson(res, 200, { ok: true, changed });
        }

        return sendJson(res, 404, { error: 'Not found.' });
    }

    const server = http.createServer((req, res) => {
        handle(req, res).catch((err) => {
            if (log) log.warn('web panel: request failed (' + (err && err.message ? err.message : 'unknown') + ')');
            if (!res.headersSent) sendJson(res, 500, { error: 'Internal error.' });
            else res.end();
        });
    });

    server.headersTimeout = 10000;
    server.requestTimeout = 15000;
    server.keepAliveTimeout = 5000;
    server.maxHeadersCount = 50;

    return {
        server,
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

module.exports = { createWebServer, isLoopbackHost, hostnameOf };
