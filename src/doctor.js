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
async function runChecks({ store, loadConfig, configFile, fetchFn = fetch, nodeVersion = process.versions.node, platform = process.platform, offline = false, now = Date.now, vault = null, dataDirs = [], aclInspect = null, sandbox = undefined }) {
    const out = [];

    const [major, minor] = String(nodeVersion).split('.').map(Number);
    // Supported: the LTS lines 22 (22.13 or newer: the first with a stable permission model), 24 and 26+. Node 20 is end of life
    // (since 2026-03-24), odd-numbered lines are "Current" releases that never become LTS.
    if (!(major >= 22) || (major === 22 && minor < 13)) {
        out.push(result('fail', 'Node.js', 'version ' + nodeVersion + ' is not supported (end of life, or without a stable permission model). Use Node.js 22.13 or newer from an LTS line (22, 24, 26).'));
    } else if (major % 2 === 1) {
        out.push(result('warn', 'Node.js', 'version ' + nodeVersion + ' is a "Current" release that does not become LTS and is not tested. Use an LTS line (22, 24, 26).'));
    } else {
        out.push(result('ok', 'Node.js', 'version ' + nodeVersion));
    }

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
        out.push(result('ok', 'Strict Offline', config.strictOffline ? 'ON in config.json: no connection leaves this machine and no account is started (a guard inside Node, not a firewall). Turn it off with "strictOffline": false and restart.' : 'off (turn it on with "strictOffline": true or `vsa-idle run --offline`)'));
        {
            // Backups: a passphrase shorter than the new minimum stops new backups (format 2); a backup sent to the chat needs one and never sends it.
            const min = require('./backup').MIN_PASSPHRASE;
            const toChat = require('./config').sendsBackupToChat(config);
            const sealedPass = typeof config.backup.password === 'string' && config.backup.password.length > 0;
            if ((config.backup.auto || toChat) && !sealedPass) {
                out.push(result('warn', 'Backup passphrase', (toChat ? 'The chat backup is OFF: ' : 'The automatic backup cannot run: ') + 'there is no backup passphrase in config.json ("backup" section, at least ' + min + ' characters). It is never sent anywhere.'));
            } else if (sealedPass && config.backup.password.length < min) {
                out.push(result('warn', 'Backup passphrase', 'It has ' + config.backup.password.length + ' characters; new backups need at least ' + min + '. Until you lengthen it no new backup is made. Change it in config.json, then run: vsa-idle vault seal-config'));
            } else if (sealedPass) {
                out.push(result('ok', 'Backup passphrase', 'set (' + config.backup.password.length + ' characters); never sent with the file'));
            }
        }
        try {
            const found = require('./config-secrets').inspect(JSON.parse(require('fs').readFileSync(configFile, 'utf8')));
            if (found.plain.length) out.push(result('warn', 'Secrets in config.json', found.plain.join(', ') + ' stored as plain text. Seal with: vsa-idle vault seal-config'));
            else if (found.sealed.length) out.push(result('ok', 'Secrets in config.json', found.sealed.join(', ') + ' sealed'));
        } catch (err) { /* the file was read above; a second read failing is not worth a line */ }
    } catch (err) {
        out.push(result('fail', 'config.json', String(err.message).replace(/^Invalid config: /, '')));
    }

    {
        // The system-level sandbox for modules that do not ship with this program (src/sandbox-provider.js).
        const provider = sandbox !== undefined ? sandbox : (offline ? null : require('./sandbox-provider').getProvider());
        if (provider) {
            if (provider.supported) out.push(result('ok', 'Module sandbox', provider.status.backend + ': self-test passed (no network, own process view, no home folder). Modules from outside may start.'));
            else out.push(result('warn', 'Module sandbox', 'not available (' + provider.status.level + '): ' + provider.status.reasons.join('; ') + '. Modules that do not ship with this program stay off; the built-in ones are not affected.'));
        }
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

    if (vault) {
        for (const k of vault.status({ dataDirs: dataDirs.filter((d) => require('path').resolve(d) !== require('path').resolve(vault.keyDir())) })) {
            out.push(k.ok ? result('ok', 'Encryption key (' + k.domain + ')', 'from ' + k.source + ', key id ' + k.kid) : result(k.kid ? 'warn' : 'fail', 'Encryption key (' + k.domain + ')', k.problems.join(' ')));
        }
        // Secret files that are still plain text (an older version wrote them), and files that cannot be opened.
        const plain = [];
        for (const name of ['tokens.json', 'web-token']) {
            try { if (!vault.isSealed(fs.readFileSync(require('path').join(store.dir, name), 'utf8').trim())) plain.push(name); } catch (err) { /* missing */ }
        }
        out.push(plain.length ? result('warn', 'Secret files', plain.join(', ') + ' still plain text; run: vsa-idle vault seal') : result('ok', 'Secret files', 'sealed with the encryption key'));
        {
            // Recovery copy of the keys (src/recovery-key.js): whether one was made and still covers the keys in use. It says nothing about where the file is or whether it was tested.
            const rec = require('./recovery-key');
            const now = {};
            for (const k of vault.status({ dataDirs: [] })) if (k.kid) now[k.domain] = k.kid;
            const st = rec.statusOf(rec.readInfo(store.dir), now);
            if (st.state === 'none') out.push(result('warn', 'Recovery copy of the keys', 'none made. If the key folder is lost, the sealed secrets are gone for good. Make one: vsa-idle vault recovery create'));
            else if (st.state === 'stale') out.push(result('warn', 'Recovery copy of the keys', 'out of date for ' + st.stale.join(', ') + ' (a key was replaced since ' + st.createdAt + '). Make a new one: vsa-idle vault recovery create'));
            else out.push(result('ok', 'Recovery copy of the keys', 'made ' + st.createdAt + ', covers the keys in use (test it: vsa-idle vault recovery check FILE; where the file is kept is not checked)'));
        }
    }

    if (typeof aclInspect === 'function') {
        for (const dir of dataDirs) {
            const r = aclInspect(dir);
            if (r.error) out.push(result('warn', 'Folder permissions (Windows)', dir + ': ' + r.error));
            else out.push(r.ok ? result('ok', 'Folder permissions (Windows)', dir + ': only you, SYSTEM and Administrators') : result('warn', 'Folder permissions (Windows)', dir + ': ' + r.problems.join(' ') + ' Fix with: vsa-idle acl fix'));
        }
    }

    if (config) {
        if (config.web.enabled && !isLoopbackHost(config.web.host) && !config.web.tls && !config.web.behindTlsProxy) {
            out.push(result('warn', 'Web panel', 'listens on ' + config.web.host + ', not only on this machine, over plain HTTP (web.insecureHttp is on); use TLS (web.tls), a local TLS proxy (web.behindTlsProxy) or an SSH tunnel'));
        } else if (config.web.enabled && (config.web.tls || config.web.behindTlsProxy)) {
            out.push(result('ok', 'Web panel', 'on, ' + config.web.host + ':' + config.web.port + ', ' + (config.web.tls ? 'HTTPS with its own certificate' : 'behind a local TLS proxy') + ', secure session cookie'));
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
