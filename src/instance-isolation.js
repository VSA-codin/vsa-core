/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Multi-instance isolation check (spec 12.53). Several copies of VSA Core on one machine (a test copy next to the real one, one per person on a shared
// server) must not share anything that holds state or secrets. This takes each instance's settings (the same environment variables the program
// reads) and says what they would share: the data folder, the key folder, the web port, a folder inside another's. It reads no files and starts nothing.
// It is a description check: it cannot see two instances that were started with settings it was not given, a shared operating-system user (it
// reports that as a risk, not a fault), or a shared Steam account used from two instances at once.

const path = require('path');
const { resolveDirs } = require('./paths');

const inside = (child, parent) => child === parent || child.startsWith(parent + path.sep);

// instances: [{ name, env: {VSA_IDLE_DIR, VSA_KEY_DIR, ...}, port, user }]
function check(instances, { platform = process.platform, home = '/home/user' } = {}) {
    const findings = [];
    const rows = instances.map((i) => ({ name: String(i.name), port: i.port === undefined ? 8787 : i.port, user: i.user || null, dirs: resolveDirs({ env: i.env || {}, platform, home }) }));
    const fault = (what, names, why) => findings.push({ level: 'fault', what, instances: names, why });
    const risk = (what, names, why) => findings.push({ level: 'risk', what, instances: names, why });
    const names = new Set(); for (const r of rows) { if (names.has(r.name)) fault('duplicate-name', [r.name], 'two instances are called ' + r.name); names.add(r.name); }
    for (const r of rows) {
        if (inside(r.dirs.keys, r.dirs.vsa) || inside(r.dirs.vsa, r.dirs.keys)) fault('keys-with-data', [r.name], 'the key folder and the data folder overlap, so a backup or copy of the data takes the keys with it');
        if (!Number.isInteger(r.port) || r.port < 1024 || r.port > 65535) fault('bad-port', [r.name], 'the web port must be a whole number from 1024 to 65535');
    }
    for (let a = 0; a < rows.length; a++) for (let b = a + 1; b < rows.length; b++) {
        const A = rows[a]; const B = rows[b]; const pair = [A.name, B.name];
        if (A.dirs.vsa === B.dirs.vsa) fault('shared-data', pair, 'both use the data folder ' + A.dirs.vsa + ': one overwrites the other\'s accounts, config and state');
        else if (inside(A.dirs.vsa, B.dirs.vsa) || inside(B.dirs.vsa, A.dirs.vsa)) fault('nested-data', pair, 'one data folder is inside the other: a backup, forget or uninstall of the outer one reaches the inner');
        if (A.dirs.keys === B.dirs.keys) fault('shared-keys', pair, 'both use one key folder: a key of one opens the sealed data of the other and removing one instance removes the other\'s keys');
        else if (inside(A.dirs.keys, B.dirs.keys) || inside(B.dirs.keys, A.dirs.keys)) fault('nested-keys', pair, 'one key folder is inside the other');
        if (A.port === B.port) fault('shared-port', pair, 'both want port ' + A.port + ': the second one fails to start or, on another address, answers instead');
        if (A.dirs.r4rConfig === B.dirs.r4rConfig) fault('shared-r4r', pair, 'both use the 2FA/Rep4Rep folder ' + A.dirs.r4rConfig);
        if (A.user && A.user === B.user) risk('shared-os-user', pair, 'both run as the operating-system user ' + A.user + ': the operating system does not separate their files; only the folders above do. Separate users give a stronger split.');
    }
    return { ok: !findings.some((f) => f.level === 'fault'), findings, instances: rows.map((r) => ({ name: r.name, port: r.port, user: r.user, data: r.dirs.vsa, keys: r.dirs.keys })) };
}

module.exports = { check };
