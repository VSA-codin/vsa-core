/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Account Quarantine (spec 12.9): isolate ONE account without touching the others. While an account is in quarantine
//  - its work is stopped (the idler is paused and cannot be resumed, not by the panel, not by the schedule, not by an hour limit),
//  - no new operation is accepted for it (resume, settings),
//  - modules do not see it at all (status, farm data, counters, sessions, the 2FA page),
//  - its data stays on disk for diagnosis, and "forget" still works,
//  - it is released only by hand: "vsa-idle quarantine release LABEL" or the panel button. Release leaves the account PAUSED; you resume it yourself.
// The state is one small file (quarantine.json, mode 600) keyed by the masked label; the running service applies it within about a second, so the
// command line works while the service runs. A damaged file keeps what the running service has (it never releases anyone because of a read error).

const fs = require('fs');
const path = require('path');

const FILE = 'quarantine.json';
const MAX = 200;
const clean = (v, n) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

class QuarantineError extends Error {}

function createQuarantine({ dir, now = () => Date.now() }) {
    const file = path.join(dir, FILE);

    // -> { ok, accounts: { label: { since, reason } } }; ok false when the file exists but cannot be read
    function read() {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch (err) { return err.code === 'ENOENT' ? { ok: true, accounts: {} } : { ok: false, accounts: {} }; }
        try {
            const v = JSON.parse(text);
            if (!v || v.schema !== 1 || typeof v.accounts !== 'object' || v.accounts === null) return { ok: false, accounts: {} };
            const accounts = {};
            for (const [label, e] of Object.entries(v.accounts).slice(0, MAX)) accounts[clean(label, 64)] = { since: Number(e && e.since) || 0, reason: clean(e && e.reason, 200) };
            return { ok: true, accounts };
        } catch (err) { return { ok: false, accounts: {} }; }
    }

    function write(accounts) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        require('./atomic-write').writeAtomic(file, JSON.stringify({ schema: 1, accounts }, null, 1) + '\n');
    }

    function add(label, reason = '') {
        const l = clean(label, 64);
        if (!l) throw new QuarantineError('Name the account (the masked label that "vsa-idle status" shows).');
        const cur = read();
        if (!cur.ok) throw new QuarantineError('quarantine.json cannot be read. Check it before changing it (a damaged file is never overwritten).');
        if (cur.accounts[l]) return { changed: false, since: cur.accounts[l].since };
        if (Object.keys(cur.accounts).length >= MAX) throw new QuarantineError('At most ' + MAX + ' accounts.');
        cur.accounts[l] = { since: now(), reason: clean(reason, 200) };
        write(cur.accounts);
        return { changed: true, since: cur.accounts[l].since };
    }

    function release(label) {
        const l = clean(label, 64);
        const cur = read();
        if (!cur.ok) throw new QuarantineError('quarantine.json cannot be read. Check it before changing it (a damaged file is never overwritten).');
        if (!cur.accounts[l]) return { changed: false };
        delete cur.accounts[l];
        write(cur.accounts);
        return { changed: true };
    }

    return { read, add, release, file };
}

// Applies the file to the running accounts. A file that cannot be read changes nothing. Returns the labels that changed state.
function apply(quarantine, idlers) {
    const cur = quarantine.read();
    if (!cur.ok) return { ok: false, changed: [] };
    const changed = [];
    for (const idler of idlers) if (idler.setQuarantine(Object.prototype.hasOwnProperty.call(cur.accounts, idler.label))) changed.push(idler.label);
    return { ok: true, changed };
}

module.exports = { createQuarantine, apply, QuarantineError, FILE };
