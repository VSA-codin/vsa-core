/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// "vsa-idle doctor": checks the things that usually go wrong, prints what it
// found and sends nothing but plain requests to public pages. It never prints
// tokens, passwords, cookies or full login names.
//
// Network checks are a plain GET without cookies:
//  - steamcommunity.com (the page card farming reads, here without login)
//  - the public image servers used for game pictures, with one well known app

const fs = require('fs');
const { SOURCES, isJpeg } = require('./artwork');
const { isLoopbackHost } = require('./web/server');
const { tokenExpiry } = require('./jwt');
const { maskLogin } = require('./privacy');

const SAMPLE_APPID = 730;
const TIMEOUT_MS = 10000;

function result(status, name, detail) {
    return { status, name, detail };
}

async function probe(fetchFn, url, wantImage) {
    try {
        const res = await fetchFn(url, {
            redirect: 'manual',
            headers: { 'User-Agent': 'vsa-idle-doctor' },
            signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT_MS) : undefined
        });
        if (res.status !== 200) return { ok: false, detail: 'HTTP ' + res.status };
        if (!wantImage) return { ok: true, detail: 'HTTP 200' };
        const buf = Buffer.from(await res.arrayBuffer());
        return isJpeg(buf) ? { ok: true, detail: 'a JPEG of ' + Math.round(buf.length / 1024) + ' KB' } : { ok: false, detail: 'answered, but not a JPEG' };
    } catch (err) {
        return { ok: false, detail: 'no answer (' + (err && err.name === 'TimeoutError' ? 'timeout' : 'network error') + ')' };
    }
}

// Returns a list of { status: 'ok'|'warn'|'fail', name, detail }.
async function runChecks({ store, loadConfig, configFile, fetchFn = fetch, nodeVersion = process.versions.node, platform = process.platform, offline = false, now = Date.now }) {
    const out = [];

    const major = Number(String(nodeVersion).split('.')[0]);
    out.push(major >= 20
        ? result('ok', 'Node.js', 'version ' + nodeVersion)
        : result('fail', 'Node.js', 'version ' + nodeVersion + ' is too old, version 20 or newer is needed'));

    try {
        const st = fs.statSync(store.dir);
        const mode = st.mode & 0o777;
        if (platform !== 'win32' && (mode & 0o077) !== 0) {
            out.push(result('warn', 'Data folder', 'readable by other users (mode ' + mode.toString(8) + '); run: chmod 700 on it'));
        } else {
            out.push(result('ok', 'Data folder', 'exists' + (platform !== 'win32' ? ', mode ' + mode.toString(8) : '')));
        }
    } catch (err) {
        out.push(result('ok', 'Data folder', 'not created yet (it is made at the first login)'));
    }

    let config = null;
    try {
        config = loadConfig(configFile);
        out.push(result('ok', 'config.json', 'valid'));
    } catch (err) {
        out.push(result('fail', 'config.json', String(err.message).replace(/^Invalid config: /, '')));
    }

    const accounts = store.listAccounts();
    if (accounts.length === 0) {
        out.push(result('warn', 'Logins', 'none saved yet, run: vsa-idle login'));
    }
    for (const name of accounts) {
        const exp = tokenExpiry(store.getToken(name));
        if (!exp) { out.push(result('warn', 'Login ' + maskLogin(name), 'saved, expiry unknown')); continue; }
        const days = Math.floor((exp.getTime() - now()) / 86400000);
        if (days < 0) out.push(result('fail', 'Login ' + maskLogin(name), 'expired, run login again'));
        else if (days < 14) out.push(result('warn', 'Login ' + maskLogin(name), 'valid for ' + days + ' more day(s), renew soon'));
        else out.push(result('ok', 'Login ' + maskLogin(name), 'valid for ' + days + ' more day(s)'));
    }

    if (config) {
        if (config.web.enabled && !isLoopbackHost(config.web.host)) {
            out.push(result('warn', 'Web panel', 'listens on ' + config.web.host + ', not only on this machine; it speaks plain HTTP, keep it on 127.0.0.1 and use an SSH tunnel or a TLS proxy'));
        } else {
            out.push(result('ok', 'Web panel', config.web.enabled ? 'on, ' + config.web.host + ':' + config.web.port + ', sign-in with ' + (typeof store.getWebAuth === 'function' && store.getWebAuth() ? 'user name and password' : 'access token' + (config.web.rotateToken ? ' (new each start)' : '')) : 'off (turn on with web.enabled)'));
        }
        out.push(result('ok', 'Card farming', config.farm.enabled
            ? 'on: up to ' + config.farm.simultaneous + ' games at once, rechecked every ' + config.farm.recheckMinutes + ' min'
            : 'off (turn on with farm.enabled, or on the Farming page of the panel)'));
    }

    if (offline) {
        out.push(result('warn', 'Network', 'skipped (--offline)'));
        return out;
    }

    const community = await probe(fetchFn, 'https://steamcommunity.com/', false);
    out.push(community.ok
        ? result('ok', 'steamcommunity.com', community.detail)
        : result('fail', 'steamcommunity.com', community.detail + '; card farming needs this site'));

    if (config && config.web.artwork === false) {
        out.push(result('ok', 'Game pictures', 'off (web.artwork is false)'));
    } else {
        const found = [];
        for (const make of SOURCES) {
            const url = make(SAMPLE_APPID);
            const host = new URL(url).host;
            const r = await probe(fetchFn, url, true);
            found.push({ host, r });
        }
        const working = found.filter((f) => f.r.ok);
        if (working.length === 0) {
            out.push(result('warn', 'Game pictures', 'no image server answered (' + found.map((f) => f.host + ': ' + f.r.detail).join('; ') + '); the panel will show letter tiles. Please report these lines so the addresses can be fixed'));
        } else {
            out.push(result('ok', 'Game pictures', working.map((f) => f.host + ' gave ' + f.r.detail).join('; ')));
            found.filter((f) => !f.r.ok).forEach((f) => out.push(result('warn', 'Game pictures', f.host + ': ' + f.r.detail + ' (the other server is used)')));
        }
    }

    return out;
}

function format(results) {
    const tag = { ok: '[ OK ]', warn: '[WARN]', fail: '[FAIL]' };
    return results.map((r) => tag[r.status] + ' ' + r.name + ': ' + r.detail).join('\n');
}

module.exports = { runChecks, format };
