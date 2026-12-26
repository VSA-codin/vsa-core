/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Windows has no POSIX permission bits (chmod 600 does nothing there), so the folders with tokens and keys are protected by
// their ACL (access control list). This module reads the ACL of a folder and reports who besides you can use it, and can
// replace it with one that only lets you, SYSTEM and the Administrators in.
//
// Everything is decided by SID, never by name: names are translated by Windows ("Everyone" is "Wszyscy" on a Polish system).
// The only programs started are powershell.exe (to read an ACL, with a fixed script), icacls.exe (to replace it) and whoami.exe
// (to learn your own SID). The folder name travels as an icacls argument or an environment variable, never inside a command text. src/watchdog.js is the other
// place that starts a program; test/guarantees.test.js pins both.

const SID = Object.freeze({
    SYSTEM: 'S-1-5-18',
    ADMINISTRATORS: 'S-1-5-32-544',
    CREATOR_OWNER: 'S-1-3-0'
});

// Principals that mean "many people": any allow rule for them on a secrets folder is a problem.
const BROAD = Object.freeze({
    'S-1-1-0': 'Everyone',
    'S-1-5-32-545': 'Users',
    'S-1-5-11': 'Authenticated Users',
    'S-1-5-32-546': 'Guests',
    'S-1-5-7': 'Anonymous',
    'S-1-5-4': 'Interactive',
    'S-1-2-1': 'Console logon',
    'S-1-5-32-547': 'Power Users'
});

const READ_SCRIPT = [
    '$ErrorActionPreference = "Stop"',
    '$acl = Get-Acl -LiteralPath $env:VSA_ACL_PATH',
    '"OWNER|" + $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value',
    'foreach ($r in $acl.Access) {',
    '  $sid = $r.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value',
    '  "ACE|" + $sid + "|" + $r.AccessControlType + "|" + $r.FileSystemRights + "|" + $r.IsInherited',
    '}'
].join('; ').replace('{; ', '{ ').replace('; }', ' }');

function realExec(file, args, env = null) {
    return require('child_process').execFileSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 20000, env: env ? Object.assign({}, process.env, env) : process.env });
}

// "DOMAIN\\user","S-1-5-21-..." -> the SID of the account this program runs as.
function currentSid(exec) {
    const out = exec('whoami.exe', ['/user', '/fo', 'csv', '/nh']);
    const m = String(out).match(/"(S-1-5-[0-9-]+)"/);
    if (!m) throw new Error('could not read your own account SID');
    return m[1];
}

function parseAcl(text) {
    const result = { owner: null, aces: [] };
    for (const raw of String(text).split(/\r?\n/)) {
        const line = raw.trim();
        if (line.startsWith('OWNER|')) result.owner = line.slice(6);
        else if (line.startsWith('ACE|')) {
            const [, sid, type, rights, inherited] = line.split('|');
            if (/^S-1-/.test(sid || '')) result.aces.push({ sid, type, rights: rights || '', inherited: /true/i.test(inherited || '') });
        }
    }
    return result;
}

// Returns { path, ok, problems: [text], aces } or { path, ok:false, error }.
function inspect(dir, { exec = realExec, mySid = null } = {}) {
    let acl;
    let me = mySid;
    try {
        me = me || currentSid(exec);
        // the folder goes in through the environment: arguments after -Command are glued onto the script text by PowerShell
        acl = parseAcl(exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', READ_SCRIPT], { VSA_ACL_PATH: dir }));
    } catch (err) {
        return { path: dir, ok: false, problems: [], error: 'could not read the folder permissions (' + String(err.message).split('\n')[0].slice(0, 120) + ')' };
    }
    if (acl.aces.length === 0) return { path: dir, ok: false, problems: [], error: 'the folder permissions came back empty' };

    const problems = [];
    const trusted = new Set([me, SID.SYSTEM, SID.ADMINISTRATORS, SID.CREATOR_OWNER]);
    for (const ace of acl.aces) {
        if (ace.type !== 'Allow') continue;
        if (BROAD[ace.sid]) problems.push(BROAD[ace.sid] + ' can access this folder (' + ace.rights + (ace.inherited ? ', inherited from the parent folder' : '') + ').');
        else if (!trusted.has(ace.sid)) problems.push('Another account (' + ace.sid + ') can access this folder (' + ace.rights + ').');
    }
    if (acl.owner && !trusted.has(acl.owner)) problems.push('The folder belongs to another account (' + acl.owner + ').');
    return { path: dir, ok: problems.length === 0, problems, aces: acl.aces };
}

// Replaces the ACL: no inheritance from the parent, full control for you, SYSTEM and the Administrators only.
// Existing files and folders below get the same (/T).
function harden(dir, { exec = realExec, mySid = null } = {}) {
    const me = mySid || currentSid(exec);
    const grant = (sid) => '*' + sid + ':(OI)(CI)F';
    exec('icacls.exe', [dir, '/inheritance:r', '/grant:r', grant(me), grant(SID.SYSTEM), grant(SID.ADMINISTRATORS), '/T', '/C', '/Q']);
    return inspect(dir, { exec, mySid: me });
}

module.exports = { inspect, harden, parseAcl, currentSid, SID, BROAD, READ_SCRIPT };
