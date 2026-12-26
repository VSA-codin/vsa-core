/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Module Permission Simulator (spec 12.41): "what could this module do HERE?", before it is installed or updated.
// It is built from the pieces that really enforce things: the scanner (src/module-scan.js), the capability list the Core hands out
// (src/capabilities.js COMMUNITY_CAPABILITIES), the broker's endpoint catalog (src/network-broker.js CATALOG), the sandbox level this machine really
// has (src/sandbox-provider.js) and the argument list the sandbox builder would use (bwrapArgs). It runs nothing of the module.
//
// What it is NOT: a proof. The scanner is static; a module's behaviour at run time is limited by the sandbox and the capability checks,
// and neither is tested against a hostile module here. A "can't do X" line means the enforcing code refuses X by design, not that this was tried
// on the machine. The sandbox-escape tests are a separate step (see docs/MODULE-SIMULATOR.md) and are NOT RUN by this function.

const { scanModule, KNOWN_NEEDS, SECRET_NEEDS } = require('./module-scan');
const { COMMUNITY_CAPABILITIES } = require('./capabilities');
const { CATALOG } = require('./network-broker');
const sandbox = require('./sandbox-provider');

function simulate(dir, { builtin = false, providerStatus = null, trust = 'none' } = {}) {
    const report = scanModule(dir, { trust });
    let manifest = {};
    try { manifest = JSON.parse(require('fs').readFileSync(require('path').join(report.dir, 'module.json'), 'utf8')) || {}; } catch (err) { manifest = {}; }
    const needs = Array.isArray(manifest.needs) ? manifest.needs.filter((n) => typeof n === 'string').slice(0, 20) : [];
    const status = providerStatus || (() => { try { return sandbox.getProvider().status; } catch (err) { return { level: 'unknown', reasons: [String(err.message).slice(0, 100)] }; } })();
    const can = []; const cannot = []; const depends = [];

    for (const n of needs) {
        if (SECRET_NEEDS.includes(n) && !builtin) cannot.push({ what: 'use "' + n + '"', why: 'only the built-in 2FA page may; this module would be refused' });
        else if (!KNOWN_NEEDS.includes(n)) cannot.push({ what: 'use "' + n + '"', why: 'not a capability that exists' });
        else if (n === 'network') depends.push({ what: 'reach the internet', why: 'only through the Network Broker, only the fixed endpoints below, never an address of its own' });
        else if (COMMUNITY_CAPABILITIES.includes(n)) can.push({ what: 'read "' + n + '"', why: 'read-only, accounts shown as opaque ids, no logins, tokens or Guard secrets' });
        else depends.push({ what: 'use "' + n + '"', why: 'not in the community capability set; it needs a decision of its own' });
    }
    const brokerEndpoints = Object.entries(CATALOG).map(([id, d]) => ({ id, host: d.host, sends: d.sends, reason: d.reason }));
    const wantsNet = needs.includes('network');
    const net = wantsNet ? brokerEndpoints : [];
    if (!wantsNet) cannot.push({ what: 'reach the internet', why: 'it did not ask for "network", and the sandbox has no network of its own' });
    cannot.push({ what: 'read your tokens, passwords or Guard secrets', why: 'Core never passes them to a module (capabilities are read-only views)' });
    cannot.push({ what: 'start Steam sessions, change accounts or config', why: 'no capability grants it' });

    const sb = manifest.sandbox && typeof manifest.sandbox === 'object' ? manifest.sandbox : {};
    const read = Array.isArray(sb.read) ? sb.read.slice(0, 20).map(String) : []; const write = Array.isArray(sb.write) ? sb.write.slice(0, 20).map(String) : [];
    const files = { read, write, ownData: sb.data === true, note: 'paths are relative to the module folder; the sandbox builder decides what is really bound' };
    const enforced = status.level === 'supported';
    return {
        id: report.id, scanVerdict: report.verdict, scanFindings: report.findings.filter((f) => f.level === 'block' || f.level === 'warn').slice(0, 20).map((f) => ({ level: f.level, code: f.code, file: f.file, message: f.message })),
        can, cannot, depends, network: net, files,
        sandbox: { level: status.level, enforced, reasons: (status.reasons || []).slice(0, 4), meaning: enforced ? 'a system-level sandbox is available here; the module host launches modules in it' : 'no system-level sandbox on this machine: the module host refuses to launch (a module does not run unprotected)' },
        notProof: 'This is the module\'s declared and enforced reach, derived from the policy code. It is not evidence that the module is safe, and a clean scan is not a promise: the sandbox tests have not been run against this module.'
    };
}

module.exports = { simulate };
