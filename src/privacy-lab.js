/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Privacy Regression Lab (spec 12.46). Plants made-up secrets ("canaries") and pushes them through the program's own output paths, then looks for
// them in what comes out. Every scenario returns { id, title, status: 'pass'|'fail', leaks: [...] }; a leak names the place and never the canary.
// It runs on synthetic values only: no real account, no network, no data folder of yours is read.
// What it does NOT show: that a secret never leaks anywhere else (memory, swap, an unknown output path, a shape the filters do not know).
// A scenario is only as good as the paths it covers; adding a new export or log path means adding a scenario here.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

function canaries() {
    const r = (n) => crypto.randomBytes(n).toString('hex');
    return {
        token: 'eyJ' + r(8) + '.' + 'eyJ' + r(10) + '.' + r(16),
        bearer: 'Bearer ' + r(20),
        steamLogin: 'canaryuser' + r(4),
        steamId: '76561198' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0'),
        password: 'pw' + r(10),
        refresh: r(24)
    };
}

const has = (text, values) => values.filter((v) => text.includes(v));

function scenarios(c) {
    const all = Object.values(c);
    const out = [];
    const add = (id, title, fn) => out.push({ id, title, fn });

    add('redact-lines', 'log lines with secrets are filtered', () => {
        const { createRedactor } = require('./redact');
        const r = createRedactor(); r.learn(c.steamLogin, 'account');
        const lines = ['login ok ' + c.steamLogin + ' id ' + c.steamId, 'refresh_token=' + c.refresh, 'Authorization: ' + c.bearer, 'got ' + c.token, 'password=' + c.password];
        return has(lines.map((l) => r.redact(l)).join('\n'), all);
    });
    add('support-bundle', 'the support bundle carries none of them', () => {
        const sb = require('./support-bundle');
        const b = sb.build({ version: 'x', node: process.version, platform: 'lab', accounts: [c.steamLogin], configRaw: { notify: { token: c.refresh }, web: { token: c.bearer }, accounts: [{ name: c.steamLogin, password: c.password }] }, sections: { 'log.txt': 'user ' + c.steamLogin + ' ' + c.token + ' id ' + c.steamId + '\n' } });
        return has(Object.values(b.files).join('\n'), all);
    });
    add('audit-data', 'audit-log entries drop secret-shaped values and keys', () => {
        const { cleanData } = require('./audit-log');
        return has(JSON.stringify(cleanData({ note: c.token, password: c.password, token: c.refresh, nested: { bearer: c.bearer } })), [c.token, c.password, c.refresh, c.bearer]);
    });
    add('health-error', 'account health shows no long token from an error message', () => {
        const { safeErrorText } = require('./account-health');
        return has(safeErrorText(new Error('failed with ' + c.refresh + ' and ' + c.refresh.toUpperCase())), [c.refresh, c.refresh.toUpperCase()]);
    });
    add('replay-export', 'a replay export holds no real name or identifier', () => {
        const replay = require('./replay'); const { loadConfig } = require('./config');
        const cfg = loadConfig(path.join(os.tmpdir(), 'vsa-lab-none-' + process.pid + '.json')); cfg.ui.timeZone = 'UTC';
        cfg.accountSettings = { [c.steamLogin]: { activeHours: { from: '10:00', to: '12:00' } } };
        const e = replay.exportScenario({ config: cfg, accounts: [c.steamLogin], fromMs: Date.UTC(2026, 11, 2, 6), hours: 6 });
        return has(e.text, all);
    });
    add('support-bundle-scan', 'a bundle written to disk passes the secret scanner with the canary search', () => {
        const sb = require('./support-bundle'); const scan = require('./secret-scan');
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-lab-'));
        try {
            const b = sb.build({ version: 'x', node: process.version, platform: 'lab', accounts: [c.steamLogin], configRaw: { web: { token: c.bearer } }, sections: { 'log.txt': c.steamLogin + ' ' + c.refresh + '\n' } });
            sb.write(dir, b.files);
            return all.flatMap((v) => scan.scan([dir], { canary: v }).findings.length ? ['a file in the bundle folder'] : []);
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    });
    return out;
}

// -> { ok, results: [{id,title,status,leaks,error?}] }
function run({ only = null } = {}) {
    const c = canaries(); const results = [];
    for (const s of scenarios(c)) {
        if (only && s.id !== only) continue;
        try { const leaks = s.fn(); results.push({ id: s.id, title: s.title, status: leaks.length ? 'fail' : 'pass', leaks: leaks.map((x) => (typeof x === 'string' && x.length > 40 ? 'a planted value' : String(x).slice(0, 60))).map((x) => (/^(eyJ|Bearer|canaryuser|7656|pw)/.test(x) ? 'a planted value' : x)) }); }
        catch (err) { results.push({ id: s.id, title: s.title, status: 'fail', leaks: [], error: String(err.message).replace(/[A-Za-z0-9_+/=.-]{24,}/g, '[hidden]').slice(0, 120) }); }
    }
    return { ok: results.every((r) => r.status === 'pass'), results, scenarioIds: scenarios(c).map((s) => s.id) };
}

module.exports = { run, scenarios, canaries };
