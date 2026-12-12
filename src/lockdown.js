/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Emergency Lockdown (spec 12.1). One command (or button) that closes everything that could be used by someone else, at once, and says per action
// whether it is CONFIRMED or only requested ("unconfirmed"). It never deletes the Vault, the Steam tokens or the data: nothing is lost, access is closed.
//
// The state is one small file in the data folder ("lockdown.json", mode 600: since, reason, by), so the command line, the running service and the panel
// agree without talking to each other. While it exists the panel and the API answer 423 to everything except the public page assets and
// /api/lockdown (which says only "on" and since when). Only the local command "vsa-idle lockdown release" removes it: there is no panel button to
// undo it, because the panel is exactly what may be in the wrong hands.
//
// What lockdown does in the running service (applyLockdown): ends every module process (revokes all capabilities and the one-time consents),
// cancels the one-time consents, revokes every API token, signs every panel session out. What it does NOT do: stop the accounts that already idle
// (they hold no panel access and stopping them would not protect anything), delete anything, or touch the Vault.
// The incident report (incidents/lockdown-<time>.json) holds times and results only: no secret, no token, no address.

const fs = require('fs');
const path = require('path');

const FILE = 'lockdown.json';
const REPORT = 'lockdown-report.json';
const STATUS = { CONFIRMED: 'confirmed', UNCONFIRMED: 'unconfirmed', FAILED: 'failed', NONE: 'nothing-to-do' };

const clean = (v, n) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

function writeAtomic(file, text) {
    require('./atomic-write').writeAtomic(file, text);
}

function createLockdown({ dir, now = () => Date.now() }) {
    const file = path.join(dir, FILE);
    const reportFile = path.join(dir, REPORT);
    let cached = { at: 0, value: null };

    function read() {
        try {
            const v = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (v && typeof v === 'object' && Number.isFinite(v.since)) return { since: v.since, reason: clean(v.reason, 200), by: clean(v.by, 40) };
            // a damaged file still means "on": the safe reading of a file that is there but unreadable
            return { since: 0, reason: 'the lockdown file is damaged', by: '' };
        } catch (err) {
            if (err && err.code === 'ENOENT') return null;
            return { since: 0, reason: 'the lockdown file cannot be read', by: '' };
        }
    }

    // Cheap enough for every request: the file is re-read at most once a second.
    function active() {
        const t = now();
        if (t - cached.at >= 1000) cached = { at: t, value: read() };
        return cached.value;
    }

    function engage({ reason = '', by = 'cli' } = {}) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const existing = read();
        const state = existing || { since: now(), reason: clean(reason, 200), by: clean(by, 40) };
        if (!existing) writeAtomic(file, JSON.stringify(state) + '\n');
        try { fs.unlinkSync(reportFile); } catch (err) { /* none yet */ }
        cached = { at: 0, value: null };
        return state;
    }

    function release() {
        let was = null;
        try { was = read(); fs.unlinkSync(file); } catch (err) { if (!err || err.code !== 'ENOENT') throw err; }
        cached = { at: 0, value: null };
        return Boolean(was);
    }

    function saveReport(report) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); writeAtomic(reportFile, JSON.stringify(report) + '\n'); }
    function readReport() { try { return JSON.parse(fs.readFileSync(reportFile, 'utf8')); } catch (err) { return null; } }

    function writeIncident(report) {
        const folder = path.join(dir, 'incidents');
        fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
        const name = 'lockdown-' + new Date(report.at).toISOString().replace(/[:.]/g, '-') + '-' + process.pid + '.json';
        writeAtomic(path.join(folder, name), JSON.stringify(report, null, 2) + '\n');
        return name;
    }

    return { active, engage, release, saveReport, readReport, writeIncident, file, reportFile };
}

// The steps that run inside the service. Every step is isolated: one that throws is "failed" and the rest still run.
// `modules` are the loaded panel modules (with revoke/stop), `jit` the one-time consents, `apiTokens` the token store, `signOutAll` returns how many
// sessions it ended, `now` is for tests. Returns { at, steps: [{ step, status, detail }], allConfirmed }.
async function applyLockdown({ modules = [], jit = null, apiTokens = null, signOutAll = null, now = () => Date.now() } = {}) {
    const steps = [];
    const step = async (name, fn) => {
        try { const r = await fn(); steps.push(Object.assign({ step: name }, r)); } catch (err) {
            steps.push({ step: name, status: STATUS.FAILED, detail: clean(err && err.message ? err.message : 'error', 120) });
        }
    };

    await step('modules', async () => {
        if (modules.length === 0) return { status: STATUS.NONE, detail: 'no module is running' };
        let confirmed = 0;
        const open = [];
        for (const m of modules) {
            let proven = false;
            try {
                if (typeof m.revoke === 'function') { const r = await m.revoke({ stop: true, killAfterMs: 2000 }); proven = Boolean(r && r.noActiveAccess); } else if (typeof m.stop === 'function') { m.stop(); proven = false; }
            } catch (err) { proven = false; }
            if (proven) confirmed++; else open.push(m.id);
        }
        return open.length === 0
            ? { status: STATUS.CONFIRMED, detail: confirmed + ' module(s): permissions withdrawn and the process ended' }
            : { status: STATUS.UNCONFIRMED, detail: 'not proven for: ' + open.join(', ') };
    });

    await step('one-time consents', async () => {
        if (!jit) return { status: STATUS.NONE, detail: 'not in use' };
        jit.revokeAll();
        const left = jit.active();
        return left === 0 ? { status: STATUS.CONFIRMED, detail: 'none left' } : { status: STATUS.UNCONFIRMED, detail: left + ' still active' };
    });

    await step('api tokens', async () => {
        if (!apiTokens) return { status: STATUS.NONE, detail: 'not in use' };
        const before = apiTokens.list();
        for (const t of before) apiTokens.revoke(t.id);
        const left = apiTokens.list().length;
        return left === 0 ? { status: before.length ? STATUS.CONFIRMED : STATUS.NONE, detail: before.length + ' revoked' } : { status: STATUS.UNCONFIRMED, detail: left + ' left' };
    });

    await step('panel sessions', async () => {
        if (typeof signOutAll !== 'function') return { status: STATUS.NONE, detail: 'no panel here' };
        const n = signOutAll();
        return { status: STATUS.CONFIRMED, detail: n + ' signed out; new requests answer 423 until unlock' };
    });

    const report = { at: now(), steps, allConfirmed: steps.every((s) => s.status === STATUS.CONFIRMED || s.status === STATUS.NONE) };
    return report;
}

module.exports = { createLockdown, applyLockdown, STATUS };
