/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Security Baseline and Degradation Monitor (spec 12.15).
//
// Two kinds of fact, kept apart:
//  * controls  - a protection and how sure we are that it is really enforced on THIS machine. The status says which kind of evidence there is:
//      Enforced     a mechanism was checked here (a test ran, a file was inspected) and it holds
//      Partial      part of the protection works (or it works with a known limit that is named)
//      Unavailable  this system or this version does not offer the mechanism
//      Not tested   nothing was checked, so nothing is claimed
//      Failed       a check ran and did not pass
//  * settings  - values that change how much is exposed (where the panel listens, which hosts it accepts, where the keys are, whether data may
//    leave the machine). They are compared with the set the owner approved ("baseline approve"). A change that LOWERS protection is marked so.
// "Configured" is never reported as "enforced": a setting that asks for a protection is a setting; a control needs evidence.

const path = require('path');

const RANK = Object.freeze({ Enforced: 4, Partial: 3, Unavailable: 2, 'Not tested': 1, Failed: 0 });
const STATUSES = Object.freeze(Object.keys(RANK));

const isLoopback = (h) => { const x = String(h).toLowerCase(); return x === '127.0.0.1' || x === 'localhost' || x === '::1' || x === '[::1]' || /^127\./.test(x); };
const ctl = (id, title, status, detail) => ({ id, title, status, detail });

// facts: everything gathered by the caller (nothing is read here, so this can be tested):
//  config, hasPanelPassword, peopleCount, keyRows [{domain, ok, problems}], keyDir, dataDir, plainSecrets [..], sandbox {level, reasons}|null,
//  integrity {state, differences}|null, audit {entries, problems, modes, unverifiable}|null, dataDirMode (number|null), platform, lockdown (bool),
//  strictOffline (bool), apiTokenCount
function assess(f) {
    const web = (f.config && f.config.web) || {};
    const controls = [];

    // modules
    if (f.config && f.config.isolateModules === false) controls.push(ctl('module-isolation', 'Module isolation', 'Enforced', '"isolateModules": false switches every module OFF; nothing runs outside the sandbox'));
    else controls.push(ctl('module-isolation', 'Module isolation', 'Partial', 'every module runs in its own process under the Node permission model, which has known gaps and does not limit the network'));
    if (!f.sandbox) controls.push(ctl('outside-modules', 'System sandbox for modules from outside', 'Not tested', 'the self-test was not run (vsa-idle sandbox check)'));
    else if (f.sandbox.level === 'supported') controls.push(ctl('outside-modules', 'System sandbox for modules from outside', 'Enforced', 'bubblewrap self-test passed on this machine'));
    else controls.push(ctl('outside-modules', 'System sandbox for modules from outside', f.sandbox.level === 'unsupported' ? 'Unavailable' : 'Failed', 'modules from outside stay OFF: ' + ((f.sandbox.reasons || [])[0] || 'no backend')));

    // panel
    const loop = isLoopback(web.host === undefined ? '127.0.0.1' : web.host);
    if (web.enabled === false) controls.push(ctl('panel-exposure', 'Panel exposure', 'Enforced', 'the panel is switched off'));
    else if (loop) controls.push(ctl('panel-exposure', 'Panel exposure', 'Enforced', 'listens on this machine only (' + (web.host || '127.0.0.1') + ')'));
    else if (web.tls || web.behindTlsProxy) controls.push(ctl('panel-exposure', 'Panel exposure', 'Partial', 'reachable from the network (' + web.host + ') over HTTPS; who can reach the port is up to your firewall'));
    else controls.push(ctl('panel-exposure', 'Panel exposure', 'Failed', 'reachable from the network (' + web.host + ') over plain HTTP'));
    controls.push(f.hasPanelPassword
        ? ctl('panel-auth', 'Panel sign-in', 'Enforced', 'a user name and password are set' + (f.peopleCount ? ' (+' + f.peopleCount + ' more people with roles)' : ''))
        : ctl('panel-auth', 'Panel sign-in', 'Partial', 'only the access token protects the panel (a new one at each start); set a password: vsa-idle web-password'));

    // keys and secrets
    const badKeys = (f.keyRows || []).filter((k) => !k.ok);
    const noKeyYet = badKeys.length > 0 && badKeys.every((k) => !k.kid) && f.sealedData === false;
    if (noKeyYet) controls.push(ctl('vault', 'Vault keys', 'Not tested', 'no key exists yet and nothing is sealed; keys are created on first use'));
    else controls.push(badKeys.length
        ? ctl('vault', 'Vault keys', 'Failed', badKeys.map((k) => k.domain + ': ' + String((k.problems || [])[0] || 'problem').slice(0, 100)).join('; '))
        : ctl('vault', 'Vault keys', f.keyRows && f.keyRows.length ? 'Enforced' : 'Not tested', f.keyRows && f.keyRows.length ? 'keys readable, private, outside the data folder; no recovery copy is checked here (vsa-idle doctor)' : 'key status was not read'));
    controls.push((f.plainSecrets || []).length
        ? ctl('config-secrets', 'Secrets in config.json', 'Partial', (f.plainSecrets || []).join(' and ') + ' stored as plain text; seal it: vsa-idle vault seal-config')
        : ctl('config-secrets', 'Secrets in config.json', 'Enforced', 'no secret is stored as plain text there'));

    // files
    if (f.platform === 'win32' || f.dataDirMode === null || f.dataDirMode === undefined) controls.push(ctl('data-folder', 'Data folder permissions', 'Not tested', f.platform === 'win32' ? 'on Windows use: vsa-idle acl check' : 'not read'));
    else if ((f.dataDirMode & 0o077) === 0) controls.push(ctl('data-folder', 'Data folder permissions', 'Enforced', 'only this user can open it (mode ' + (f.dataDirMode & 0o777).toString(8) + ')'));
    else controls.push(ctl('data-folder', 'Data folder permissions', 'Failed', 'other users can open it (mode ' + (f.dataDirMode & 0o777).toString(8) + ')'));

    // evidence
    if (!f.integrity || f.integrity.state === 'no-manifest') controls.push(ctl('integrity', 'Program file integrity', 'Not tested', 'no manifest in this copy'));
    else if (f.integrity.state === 'ok') controls.push(ctl('integrity', 'Program file integrity', 'Partial', 'files match the manifest; the manifest is not signed (it does not protect against the administrator of this machine)'));
    else controls.push(ctl('integrity', 'Program file integrity', 'Failed', (f.integrity.differences || []).length + ' file(s) differ (vsa-idle integrity)'));
    if (!f.audit || f.audit.entries === 0) controls.push(ctl('audit-log', 'Audit log', 'Not tested', 'no entries yet'));
    else if (f.audit.problems && f.audit.problems.length) controls.push(ctl('audit-log', 'Audit log', 'Failed', 'the chain is broken (vsa-idle audit verify)'));
    else if (f.audit.unverifiable) controls.push(ctl('audit-log', 'Audit log', 'Partial', f.audit.unverifiable + ' entries could not be checked (key unreadable)'));
    else if ((f.audit.modes || []).includes('sha256')) controls.push(ctl('audit-log', 'Audit log', 'Partial', 'chained, but some entries have no key (plain SHA-256); the end is only protected by an anchor kept elsewhere'));
    else controls.push(ctl('audit-log', 'Audit log', 'Partial', 'chain intact (HMAC); the end is only protected by an anchor kept elsewhere'));

    controls.push(ctl('update-verification', 'Signed updates', 'Unavailable', 'not implemented yet: a deploy trusts the zip you copy (stage 3 of the plan)'));

    // settings: what is exposed or allowed
    const settings = {
        'panel.enabled': web.enabled !== false,
        'panel.host': web.host === undefined ? '127.0.0.1' : String(web.host),
        'panel.port': web.port === undefined ? 8787 : web.port,
        'panel.https': Boolean(web.tls || web.behindTlsProxy),
        'panel.insecureHttp': Boolean(web.insecureHttp),
        'panel.allowedHosts': (web.allowedHosts || []).slice().sort().join(','),
        'panel.password': Boolean(f.hasPanelPassword),
        'modules.isolation': !(f.config && f.config.isolateModules === false),
        'modules.sandbox': f.sandbox ? f.sandbox.level : 'untested',
        'vault.keyDir': f.keyDir ? path.resolve(f.keyDir) : 'unknown',
        'offline.strict': Boolean(f.strictOffline),
        'notify.telegram': Boolean(f.config && f.config.notify && f.config.notify.telegram && f.config.notify.telegram.enabled),
        'notify.backupToChat': Boolean(f.config && f.config.notify && f.config.notify.telegram && f.config.notify.telegram.sendBackup),
        'network.freeGames': Boolean(f.config && f.config.freeGames && f.config.freeGames.enabled),
        'api.tokens': f.apiTokenCount || 0
    };
    return { controls, settings };
}

// Does going from `from` to `to` lower protection? Only the listed changes are marked; any other change is shown as a plain change.
function lowers(key, from, to, now = {}) {
    switch (key) {
        case 'panel.host': return isLoopback(from) && !isLoopback(to);
        case 'panel.https': return from === true && to === false && !isLoopback(now['panel.host'] || '127.0.0.1');
        case 'panel.insecureHttp': return from === false && to === true;
        case 'panel.allowedHosts': { const a = new Set(String(from).split(',').filter(Boolean)); return String(to).split(',').filter(Boolean).some((h) => !a.has(h)); }
        case 'panel.password': return from === true && to === false;
        case 'panel.enabled': return false;
        case 'modules.isolation': return from === true && to === false;
        case 'modules.sandbox': return from === 'supported' && to !== 'supported';
        case 'vault.keyDir': return from !== to;
        case 'offline.strict': return from === true && to === false;
        case 'notify.telegram': case 'notify.backupToChat': case 'network.freeGames': return from === false && to === true;
        case 'api.tokens': return typeof from === 'number' && typeof to === 'number' && to > from;
        default: return false;
    }
}

// approved: { settings, controls } from the file (or null). Returns { approved: bool, changes: [{kind, key, from, to, lowers}], worse: [{id, from, to}], lowered: bool }
function compare(current, approved) {
    if (!approved || !approved.settings) return { approved: false, changes: [], worse: [], lowered: false };
    const changes = [];
    const keys = new Set([...Object.keys(approved.settings), ...Object.keys(current.settings)]);
    for (const key of [...keys].sort()) {
        const had = Object.prototype.hasOwnProperty.call(approved.settings, key);
        const has = Object.prototype.hasOwnProperty.call(current.settings, key);
        const from = approved.settings[key];
        const to = current.settings[key];
        if (had && has && JSON.stringify(from) === JSON.stringify(to)) continue;
        changes.push({ kind: !had ? 'added' : !has ? 'removed' : 'changed', key, from: had ? from : null, to: has ? to : null, lowers: had && has ? lowers(key, from, to, current.settings) : false });
    }
    const worse = [];
    for (const c of current.controls) {
        const before = approved.controls && approved.controls[c.id];
        if (before && RANK[c.status] < RANK[before]) worse.push({ id: c.id, from: before, to: c.status });
    }
    return { approved: true, changes, worse, lowered: changes.some((c) => c.lowers) || worse.length > 0 };
}

function toFile(current, { version, now = () => new Date() }) {
    const controls = {};
    for (const c of current.controls) controls[c.id] = c.status;
    return { schema: 1, approvedAt: now().toISOString(), version, settings: current.settings, controls };
}

module.exports = { assess, compare, lowers, toFile, STATUSES, RANK, isLoopback };

// The approved set lives in one small file (no secret: host names, ports, true/false, paths of folders, statuses).
function createBaselineStore({ dir }) {
    const fs = require('fs');
    const file = path.join(dir, 'security-baseline.json');
    function read() {
        try {
            const v = JSON.parse(fs.readFileSync(file, 'utf8'));
            return v && v.schema === 1 && v.settings && typeof v.settings === 'object' ? v : { damaged: true };
        } catch (err) { return err.code === 'ENOENT' ? null : { damaged: true }; }
    }
    function write(data) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        require('./atomic-write').writeAtomic(file, JSON.stringify(data, null, 2) + '\n');
    }
    return { read, write, file };
}

module.exports.createBaselineStore = createBaselineStore;
