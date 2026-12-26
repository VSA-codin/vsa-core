/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Disaster Recovery Plan (spec 12.31): "what do I have, and what would I be missing?" for each way things go wrong. Only things this
// program can SEE are judged (a backup file exists and is recent, a recovery copy of the keys was made, the keys are not next to the data,
// the program files match their manifest ...). It cannot see where you keep the recovery key, the recovery file or the audit anchor, or
// whether the backup was ever opened; those are listed as "you must check", never as fine. Nothing is sent anywhere, and there is no
// hidden master key: without the key files or the recovery copy, sealed secrets cannot be read again.

const DAY = 86400000;

// facts: { now, backup: { enabled, count, lastAt, everyDays, sameDisk }, recovery: 'none'|'current'|'stale', keysApart: true|false|null, integrity: 'ok'|'differs'|'no-manifest'|null,
//          journalInterrupted: n, baselineApproved: bool, cleanRoom: bool }
function assess(facts) {
    const f = facts || {};
    const items = [];
    const add = (id, name, status, detail) => items.push({ id, name, status, detail });
    const b = f.backup || {};
    if (!b.count) add('backup', 'A backup exists', 'missing', b.enabled ? 'automatic backup is on but no backup file was found yet' : 'no automatic backup and no backup file was found in its folder. Make one: vsa-idle backup');
    else {
        const age = f.now && b.lastAt ? (f.now - b.lastAt) / DAY : null;
        const limit = Math.max(2 * (b.everyDays || 1), 3);
        if (age !== null && age > limit) add('backup', 'A backup exists', 'warn', 'the newest backup is ' + Math.floor(age) + ' day(s) old');
        else add('backup', 'A backup exists', 'ok', b.count + ' file(s), the newest from ' + (b.lastAt ? new Date(b.lastAt).toISOString().slice(0, 10) : 'an unknown day') + '. That only says the file exists: open it once with vsa-idle backup-verify FILE');
    }
    if (b.count) add('backup-offsite', 'The backup is NOT on the same disk', b.sameDisk === true ? 'warn' : b.sameDisk === false ? 'ok' : 'unknown', b.sameDisk === true ? 'the backup folder is on the same disk as the data: a lost disk loses both. Copy backups to another machine' : b.sameDisk === false ? 'the backup folder is on another disk (still the same machine: also keep a copy elsewhere)' : 'could not tell');
    add('recovery', 'A recovery copy of the keys exists', f.recovery === 'current' ? 'ok' : f.recovery === 'stale' ? 'warn' : 'missing', f.recovery === 'current' ? 'made and covers the current keys. Where you keep the file and the written recovery key is something only you can check' : f.recovery === 'stale' ? 'a key was replaced after the recovery copy was made: make a new one (vsa-idle vault recovery create)' : 'none was made: if the key folder is lost, the sealed secrets are gone for good (vsa-idle vault recovery create)');
    add('keys-apart', 'The keys are kept apart from the data', f.keysApart === true ? 'ok' : f.keysApart === false ? 'warn' : 'unknown', f.keysApart === true ? 'the key folder is outside the data folder, so a copy of the data does not contain the keys' : f.keysApart === false ? 'a key folder problem was reported: vsa-idle vault status' : 'not checked');
    add('program', 'The program files match the shipped version', f.integrity === 'ok' ? 'ok' : f.integrity === 'differs' ? 'warn' : 'unknown', f.integrity === 'ok' ? 'checked against the manifest' : f.integrity === 'differs' ? 'files differ: vsa-idle integrity' : 'no manifest to compare with');
    add('journal', 'No cut-off operation is waiting', (f.journalInterrupted || 0) === 0 ? 'ok' : 'warn', (f.journalInterrupted || 0) === 0 ? 'the transaction journal has nothing open' : f.journalInterrupted + ' operation(s) need a look: vsa-idle journal open');
    add('baseline', 'A security baseline was approved', f.baselineApproved ? 'ok' : 'warn', f.baselineApproved ? 'later changes are shown against it' : 'none yet: vsa-idle baseline approve');
    add('anchor', 'The audit log anchor is kept elsewhere', 'unknown', 'only you can say: the program cannot see where you wrote it down (vsa-idle audit anchor)');
    if (f.cleanRoom) add('clean-room', 'Clean room is ended', 'warn', 'the clean room is still on: community modules are not started (vsa-idle clean-room status)');

    const byId = Object.fromEntries(items.map((i) => [i.id, i]));
    const ok = (id) => byId[id] && byId[id].status === 'ok';
    const SCENARIOS = [
        { id: 'lost-machine', title: 'The VPS or the whole machine is lost', needs: ['backup', 'recovery'], steps: [
            'On the new machine install a release you trust (the zip you kept, or one you built yourself), not a copy taken from the lost machine.',
            'vsa-idle restore BACKUP-FILE   (service not running)  - writes the data files; the keys are NOT in a backup.',
            'vsa-idle vault recovery restore RECOVERY-FILE   - needs the recovery file AND the written recovery key.',
            'vsa-idle clean-room start   - panel and API tokens are revoked, community modules stay off until you release them.',
            'vsa-idle doctor, then start the service; sign in again where Steam asks (vsa-idle login).'] },
        { id: 'disk', title: 'The disk is damaged or files are broken', needs: ['backup'], steps: [
            'vsa-idle db-check   - lists damaged files; the program already keeps a damaged file as NAME.damaged-TIME and uses NAME.prev.',
            'vsa-idle journal recover   - puts back a restore that was cut off (service stopped).',
            'vsa-idle restore BACKUP-FILE for what cannot be read any more.'] },
        { id: 'key-lost', title: 'The encryption key is lost', needs: ['recovery'], steps: [
            'With the recovery file and the recovery key: vsa-idle vault recovery restore FILE.',
            'Without them the sealed secrets (saved logins, Steam Guard secrets, cookies) are gone for good. There is no hidden master key. Sign in again (vsa-idle login) and set up Guard again.'] },
        { id: 'bad-update', title: 'An update or migration went wrong', needs: ['backup'], steps: [
            'deploy.sh keeps the previous version next to the new one (it says where) and puts it back when the new one fails to start.',
            'vsa-idle journal open and vsa-idle integrity show what was cut off and which files differ.',
            'vsa-idle restore BACKUP-FILE when data was changed.'] },
        { id: 'vault', title: 'The Vault (sealed files) is damaged', needs: ['recovery'], steps: [
            'vsa-idle safe-mode   - diagnoses without starting anything and without creating keys.',
            'vsa-idle vault status shows which key or file is the problem; a sealed file has a .prev copy.',
            'vsa-idle vault recovery restore FILE if a key file is gone.'] },
        { id: 'panel', title: 'Someone may have taken over the panel', needs: ['program'], steps: [
            'vsa-idle lockdown   - closes the panel, the API, the modules and the tokens at once.',
            'vsa-idle audit verify   (and compare with the anchor you kept) to see what was done.',
            'vsa-idle clean-room start --drop-logins   - new panel token, API tokens revoked, saved Steam logins removed so each account signs in again.',
            'Change the Steam password and revoke Steam Guard sessions yourself on Steam: this program cannot do that for you.'] },
        { id: 'module', title: 'A module may be compromised', needs: ['program'], steps: [
            'vsa-idle lockdown, then vsa-idle module list / module remove NAME.',
            'vsa-idle integrity and vsa-idle audit list show changed files and what the module could do.',
            'vsa-idle clean-room start   - community modules stay off until you release them one by one.'] }
    ];
    const scenarios = SCENARIOS.map((s) => {
        const missing = s.needs.filter((n) => !ok(n));
        return { id: s.id, title: s.title, ready: missing.length === 0, missing: missing.map((m) => byId[m].name), steps: s.steps };
    });
    return { items, scenarios, worst: items.some((i) => i.status === 'missing') ? 'fail' : items.some((i) => i.status === 'warn') ? 'warn' : 'ok' };
}

module.exports = { assess };
