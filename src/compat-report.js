/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Community Compatibility report (spec 12.48): a small report that YOU export by hand and read before you share it. Nothing is sent from here and
// there is no automatic upload or telemetry. It holds the program version, Node, system kind, whether it runs in a container, the sandbox level,
// rounded memory and CPU count, and the test results that were run on this machine (per area, with dates). It holds no logins, SteamIDs,
// tokens, account names, host name, user name, folder paths, IP addresses or configuration. The text goes through the secret scanner and a
// check against the values of this very machine before it is written; a hit blocks the export.

const os = require('os');
const { scanText } = require('./secret-scan');

function build({ version, facts, areas = [], release = null, now = () => new Date() }) {
    return {
        kind: 'vsa-compat-report', v: 1,
        madeAt: now().toISOString().slice(0, 10), // the day only
        program: { name: 'vsa-core', version },
        environment: { node: facts.node, platform: facts.platform, arch: facts.arch || null, osRelease: facts.osRelease || null, container: facts.container || null, memoryMB: Math.round(facts.memoryMB / 256) * 256, cpus: facts.cpus },
        sandbox: { level: facts.sandbox },
        testsRunHere: areas.filter((a) => a.source === 'RUN HERE').map((a) => ({ area: a.id, verdict: a.verdict, date: a.at ? String(a.at).slice(0, 10) : null, detail: a.detail })),
        testsNotRunHere: areas.filter((a) => a.source !== 'RUN HERE').map((a) => a.id),
        maintainerRun: release ? { version: release.version, tests: release.tests, pass: release.pass, fail: release.fail, node: release.node, platform: release.platform } : null,
        notIncluded: ['logins', 'SteamIDs', 'tokens', 'account names', 'configuration', 'host name', 'user name', 'folder paths', 'IP addresses'],
        note: 'Exported by hand. A test result describes this machine and this version only; it is not a certificate.'
    };
}

// The values of THIS machine that must not be in the text. -> list of strings (3+ characters)
function localSecrets({ extra = [] } = {}) {
    const out = [];
    const add = (v) => { if (typeof v === 'string' && v.length >= 3) out.push(v); };
    try { add(os.hostname()); } catch (err) { /* none */ }
    try { add(os.userInfo().username); } catch (err) { /* none */ }
    try { add(os.homedir()); } catch (err) { /* none */ }
    add(process.cwd());
    for (const e of extra) add(e);
    return [...new Set(out)];
}

// -> { text, problems }
function render(report, { forbidden = localSecrets() } = {}) {
    const text = JSON.stringify(report, null, 2) + '\n';
    const problems = scanText(text).map((f) => 'the report contains ' + f.id + ' (line ' + f.line + '); it was not written');
    const low = text.toLowerCase();
    for (const f of forbidden) if (low.includes(f.toLowerCase()) && !/^(root|user|node|linux|win32|darwin|app|\/|x64|arm64)$/i.test(f)) problems.push('the report contains a value of this machine (' + f.slice(0, 2) + '…); it was not written');
    return { text, problems: [...new Set(problems)] };
}

module.exports = { build, render, localSecrets };
