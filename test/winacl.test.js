/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The ACL logic is tested here with the output Windows gives; nothing here runs on Windows. The real powershell.exe / icacls.exe
// calls have to be checked once on a Windows machine (see docs/VERIFY.md: "vsa-idle acl check").

const test = require('node:test');
const assert = require('node:assert');
const { inspect, harden, parseAcl, SID, READ_SCRIPT } = require('../src/winacl');

const ME = 'S-1-5-21-111-222-333-1001';
const OTHER = 'S-1-5-21-111-222-333-1002';
const aclText = (owner, ...aces) => ['OWNER|' + owner].concat(aces.map(([sid, type, rights, inh]) => ['ACE', sid, type || 'Allow', rights || 'FullControl', inh ? 'True' : 'False'].join('|'))).join('\r\n');

function fakeExec(output, calls = []) {
    return (file, args, env) => {
        calls.push([file, args, env]);
        if (file === 'whoami.exe') return '"WORKGROUP\\denis","' + ME + '"\r\n';
        if (file === 'powershell.exe') return typeof output === 'function' ? output() : output;
        return '';
    };
}

test('only you, SYSTEM and Administrators: ok (decided by SID, so a Polish-language Windows works the same)', () => {
    const r = inspect('C:\\keys', { exec: fakeExec(aclText(ME, [ME], [SID.SYSTEM], [SID.ADMINISTRATORS])) });
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.problems, []);
});

test('Users, Everyone and Authenticated Users are named as problems, also when inherited', () => {
    const r = inspect('C:\\data', { exec: fakeExec(aclText(ME, [ME], ['S-1-5-32-545', 'Allow', 'ReadAndExecute, Synchronize', true], ['S-1-1-0', 'Allow', 'Modify'], ['S-1-5-11'])) });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.problems.length, 3);
    assert.match(r.problems[0], /Users can access this folder .*inherited/);
    assert.match(r.problems.join(' '), /Everyone/);
    assert.match(r.problems.join(' '), /Authenticated Users/);
});

test('another account, another owner, and a Deny rule (not a problem by itself)', () => {
    assert.match(inspect('C:\\d', { exec: fakeExec(aclText(ME, [ME], [OTHER])) }).problems[0], /Another account/);
    assert.match(inspect('C:\\d', { exec: fakeExec(aclText(OTHER, [ME])) }).problems[0], /belongs to another account/);
    assert.strictEqual(inspect('C:\\d', { exec: fakeExec(aclText(ME, [ME], ['S-1-1-0', 'Deny'])) }).ok, true);
});

test('failures are reported as "could not check", never as ok', () => {
    const boom = () => { throw new Error('powershell is not available\nsecond line'); };
    const r = inspect('C:\\d', { exec: fakeExec(boom) });
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /could not read the folder permissions \(powershell is not available\)/);
    assert.match(inspect('C:\\d', { exec: fakeExec('') }).error, /empty/);
    assert.match(inspect('C:\\d', { exec: () => 'garbage' }).error, /SID/);
});

test('harden: icacls gets the folder as its own argument, SIDs instead of names, no inheritance, then it is checked again', () => {
    const calls = [];
    let hardened = false;
    const exec = (file, args, env) => {
        calls.push([file, args, env]);
        if (file === 'whoami.exe') return '"X\\y","' + ME + '"';
        if (file === 'icacls.exe') { hardened = true; return ''; }
        return hardened ? aclText(ME, [ME], [SID.SYSTEM], [SID.ADMINISTRATORS]) : aclText(ME, [ME], ['S-1-5-32-545']);
    };
    const folder = 'C:\\Users\\Jan & Co\\vsa-keys';
    const r = harden(folder, { exec });
    assert.strictEqual(r.ok, true);
    const icacls = calls.find((c) => c[0] === 'icacls.exe');
    assert.strictEqual(icacls[1][0], folder);
    assert.deepStrictEqual(icacls[1].slice(1, 3), ['/inheritance:r', '/grant:r']);
    assert.deepStrictEqual(icacls[1].slice(3, 6), ['*' + ME + ':(OI)(CI)F', '*' + SID.SYSTEM + ':(OI)(CI)F', '*' + SID.ADMINISTRATORS + ':(OI)(CI)F']);
    const ps = calls.find((c) => c[0] === 'powershell.exe');
    assert.deepStrictEqual(ps[2], { VSA_ACL_PATH: folder }, 'the folder is passed in the environment, not in the script text');
    assert.ok(!ps[1].includes(folder));
    assert.ok(!READ_SCRIPT.includes("Jan"));
});

test('parseAcl ignores noise lines', () => {
    const parsed = parseAcl('WARNING: x\r\nOWNER|' + SID.SYSTEM + '\r\nACE|not-a-sid|Allow|Full|False\r\nACE|' + ME + '|Allow|FullControl|False\r\n');
    assert.strictEqual(parsed.aces.length, 1);
    assert.strictEqual(parsed.owner, SID.SYSTEM);
});
