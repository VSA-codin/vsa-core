/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// "Forget account" (spec 4.13): lists every place on this machine where data of ONE account can be, shows what is there, and removes it
// only after the owner confirmed. Everything is local; nothing is sent anywhere.
//
// The caller (the running program, or the command line when the program is stopped) hands in the context: which account, how the stores
// are reached, and the other accounts (so a shared masked label can never delete another account's numbers).
//
// What it cannot do is said in plan().external: copies in backups (encrypted, not edited), in Telegram, in the Steam account itself,
// in the system's own backups/snapshots, and old blocks on an SSD. It never claims that every trace is gone.

const fs = require('fs');
const path = require('path');

const MAX_MODULE_FILE = 16 * 1024 * 1024;
const MAX_MODULE_FILES = 200;
const HEX16 = /^[0-9a-f]{16}$/;

const labelOf = (ctx) => ctx.label;

function otherHasLabel(ctx) {
    return (ctx.others || []).some((o) => o.account !== ctx.account && o.label === ctx.label);
}

// ---- module data: files under <data>/modules/<module>/ that hold the account's module id ----
function moduleFiles(ctx) {
    const root = path.join(ctx.dir, 'modules');
    const out = [];
    let mods = [];
    try { mods = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && /^[a-z0-9][a-z0-9-]{0,63}$/.test(d.name)); } catch (err) { return out; }
    for (const m of mods) {
        const ids = [...new Set([ctx.accountIdOf(ctx.account, null), ctx.accountIdOf(ctx.account, m.name)])].filter((x) => HEX16.test(x));
        const walk = (dir, depth) => {
            let entries = [];
            try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { return; }
            for (const e of entries) {
                const full = path.join(dir, e.name);
                if (e.isDirectory() && depth < 2) walk(full, depth + 1);
                else if (e.isFile() && /\.(json|jsonl|ndjson)$/.test(e.name) && out.length < MAX_MODULE_FILES) out.push({ module: m.name, file: full, ids });
            }
        };
        walk(path.join(root, m.name), 0);
    }
    return out;
}

// Removes the ids from parsed JSON: object keys named by the id, and array items that are, or have a/accountId equal to, the id.
function scrubValue(value, ids, counter) {
    if (Array.isArray(value)) {
        const kept = [];
        for (const item of value) {
            if (typeof item === 'string' && ids.includes(item)) { counter.n++; continue; }
            if (item && typeof item === 'object' && !Array.isArray(item) && (ids.includes(item.a) || ids.includes(item.accountId))) { counter.n++; continue; }
            kept.push(scrubValue(item, ids, counter));
        }
        return kept;
    }
    if (value && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (k === '__proto__') continue;
            if (ids.includes(k)) { counter.n++; continue; }
            out[k] = scrubValue(v, ids, counter);
        }
        return out;
    }
    return value;
}

function scrubFile(entry, apply) {
    let text;
    try {
        if (fs.statSync(entry.file).size > MAX_MODULE_FILE) return { n: 0, skipped: 'too large' };
        text = fs.readFileSync(entry.file, 'utf8');
    } catch (err) { return { n: 0 }; }
    if (!entry.ids.some((id) => text.includes(id))) return { n: 0 };
    const counter = { n: 0 };
    let next;
    if (/\.jsonl$|\.ndjson$/.test(entry.file)) {
        const kept = [];
        for (const line of text.split('\n')) {
            if (!line.trim()) continue;
            let obj = null;
            try { obj = JSON.parse(line); } catch (err) { kept.push(line); continue; }
            const one = scrubValue([obj], entry.ids, counter);
            if (one.length) kept.push(JSON.stringify(one[0]));
        }
        next = kept.length ? kept.join('\n') + '\n' : '';
    } else {
        let parsed;
        try { parsed = JSON.parse(text); } catch (err) { return { n: 0, skipped: 'not readable JSON' }; }
        const wrapped = scrubValue(Array.isArray(parsed) ? parsed : [parsed], entry.ids, counter);
        next = JSON.stringify(Array.isArray(parsed) ? wrapped : wrapped[0] === undefined ? {} : wrapped[0], null, 2) + '\n';
    }
    if (apply && counter.n > 0) {
        const tmp = entry.file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, next, { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmp, entry.file);
    }
    return { n: counter.n };
}

function countBackups(ctx) {
    try { return fs.readdirSync(path.join(ctx.dir, 'backups')).filter((n) => /\.vsabak$/.test(n)).length; } catch (err) { return 0; }
}

// The categories. detect() reads only; remove() changes things. Both are given the context.
const CATEGORIES = [
    {
        id: 'token', title: 'Saved login',
        detect: (x) => { const has = x.store.getToken(x.account) !== null; return { present: has, detail: has ? 'the saved login (refresh token) of this account' : '' }; },
        remove: (x) => (x.store.removeToken(x.account) ? 'saved login deleted (no safety copy kept)' : 'nothing to delete')
    },
    {
        id: 'rotation-state', title: 'Rotation state',
        detect: (x) => { const has = x.store.hasState(x.account); return { present: has, detail: has ? 'which batch of games was playing, and since when' : '' }; },
        remove: (x) => (x.store.removeState(x.account) ? 'rotation state deleted' : 'nothing to delete')
    },
    {
        id: 'settings', title: 'Account settings',
        detect: (x) => { const o = x.config && x.config.accountSettings && x.config.accountSettings[x.account]; return { present: Boolean(o && Object.keys(o).length), detail: o ? Object.keys(o).length + ' per-account setting(s) in config.json' : '' }; },
        remove: (x) => { if (typeof x.clearSettings !== 'function') throw new Error('settings cannot be changed here'); x.clearSettings(); return 'per-account settings removed from config.json'; }
    },
    {
        id: 'stats', title: 'Statistics',
        detect: (x) => {
            if (otherHasLabel(x)) return { present: false, blocked: 'another account has the same masked name (' + labelOf(x) + '), so its numbers cannot be told apart; they were left alone' };
            const has = Boolean(x.stats && x.stats.has(x.label));
            return { present: has, detail: has ? 'daily online and game minutes under the masked name ' + labelOf(x) : '' };
        },
        remove: (x) => { if (otherHasLabel(x)) throw new Error('ambiguous masked name; not removed'); const n = x.stats.forget(x.label); x.stats.save(); return n + ' day(s) of numbers removed'; }
    },
    {
        id: 'farm-readings', title: 'Card farming history',
        detect: (x) => {
            if (otherHasLabel(x)) return { present: false, blocked: 'another account has the same masked name (' + labelOf(x) + '); the farming history was left alone' };
            const has = Boolean(x.farmHistory && x.farmHistory.labels().includes(labelOf(x)));
            return { present: has, detail: has ? 'readings of the badge page and changes of drops left, under the masked name ' + labelOf(x) : '' };
        },
        remove: (x) => { if (otherHasLabel(x)) throw new Error('ambiguous masked name; not removed'); x.farmHistory.forget(labelOf(x)); x.farmHistory.save(); return 'card farming history removed'; }
    },
    {
        id: 'goals', title: 'Goals and limits',
        detect: (x) => {
            if (otherHasLabel(x)) return { present: false, blocked: 'another account has the same masked name (' + labelOf(x) + '); goals were left alone' };
            const has = Boolean(x.goals && x.goals.has(x.label));
            return { present: has, detail: has ? 'goal counters and announcements under the masked name ' + labelOf(x) : '' };
        },
        remove: (x) => { if (otherHasLabel(x)) throw new Error('ambiguous masked name; not removed'); x.goals.forget(x.label); x.goals.save(); return 'goal counters removed'; }
    },
    {
        id: 'module-data', title: 'Module data (history of the modules)',
        detect: (x) => {
            let files = 0; let hits = 0; const names = new Set();
            for (const f of moduleFiles(x)) { const r = scrubFile(f, false); if (r.n > 0) { files++; hits += r.n; names.add(f.module); } }
            return { present: hits > 0, detail: hits > 0 ? hits + ' entr' + (hits === 1 ? 'y' : 'ies') + ' in ' + files + ' file(s) of: ' + [...names].join(', ') : '' };
        },
        remove: (x) => { let hits = 0; for (const f of moduleFiles(x)) hits += scrubFile(f, true).n; return hits + ' module entr' + (hits === 1 ? 'y' : 'ies') + ' removed' + ' (history kept by a module under another form is not found by this)'; }
    },
    {
        id: 'twofa', title: 'Steam Guard authenticator (2FA)', risk: 'The authenticator secret and the revocation code are deleted from this machine. Steam keeps the authenticator on the account: without another copy of the secret you cannot make its codes here, and only the revocation code (or Steam support) can remove it. Keep a copy first if you may need it.',
        detect: (x) => {
            const secret = x.twofa && x.twofa.has(x.account);
            const pending = x.twofa && x.twofa.hasPending(x.account);
            return { present: Boolean(secret || pending), detail: (secret ? 'the Steam Guard secret' : '') + (secret && pending ? ' and ' : '') + (pending ? 'an unfinished set-up' : '') };
        },
        remove: (x) => { const a = x.twofa.remove(x.account); const b = x.twofa.removePending(x.account); return (a ? 'Guard secret deleted' : 'no Guard secret') + (b ? '; unfinished set-up deleted' : ''); }
    },
    {
        id: 'rep4rep', title: 'Rep4Rep switch',
        detect: (x) => {
            if (!x.rep4rep) return { present: false };
            if (!x.steamId) return { present: false, blocked: 'the account is not running now, so its Steam ID is not known here; remove it on the Rep4Rep page' };
            const has = x.rep4rep.has(x.steamId);
            return { present: has, detail: has ? 'its on/off switch and last-comment time (rep4rep.json)' : '' };
        },
        remove: (x) => (x.rep4rep.remove(x.steamId) ? 'Rep4Rep entry removed' : 'nothing to delete')
    },
    {
        id: 'avatar', title: 'Picture cache',
        detect: (x) => {
            if (!x.avatarHash || !x.avatars) return { present: false };
            const used = (x.others || []).some((o) => o.account !== x.account && o.avatarHash === x.avatarHash);
            if (used) return { present: false, blocked: 'another account uses the same profile picture; kept' };
            const has = x.avatars.has(x.avatarHash);
            return { present: has, detail: has ? 'the cached profile picture of this account' : '' };
        },
        remove: (x) => (x.avatars.remove(x.avatarHash) ? 'cached picture deleted' : 'nothing to delete')
    },
    {
        id: 'log', title: 'Log lines in memory',
        detect: (x) => {
            if (!x.ring) return { present: false };
            const n = x.ring.lines().filter((l) => l.includes(x.label)).length;
            return { present: n > 0, detail: n + ' line(s) in the panel log mention the masked name ' + labelOf(x) };
        },
        remove: (x) => x.ring.forget((l) => l.includes(x.label)) + ' log line(s) dropped from the panel log'
    }
];

const CATEGORY_IDS = CATEGORIES.map((c) => c.id);

// What exists, per category. Never contains the login.
function plan(ctx) {
    const categories = CATEGORIES.map((cat) => {
        let r;
        try { r = cat.detect(ctx) || { present: false }; } catch (err) { r = { present: false, blocked: 'could not be checked (' + String(err.message).slice(0, 80) + ')' }; }
        return { id: cat.id, title: cat.title, present: Boolean(r.present), detail: r.detail || '', blocked: r.blocked || null, risk: r.present && cat.risk ? cat.risk : null };
    });
    const backups = countBackups(ctx);
    const external = [
        'Backups: ' + (backups ? backups + ' backup file(s) in the backups folder of this machine hold this account (encrypted; this program does not edit them). Delete the ones you no longer need.' : 'any backup you made earlier (file, USB, cloud) still holds this account; this program cannot reach them. Delete those you no longer need.'),
        'Telegram: a backup sent to your Telegram conversation stays there until you delete the message.',
        'Steam: the account, its friends list, inventory and the authenticator on Steam\'s side are not touched. To end sessions on Steam, use "Sign out of all other devices" in Steam account settings; to remove an authenticator use the revocation code or Steam support.',
        'This machine: a deleted file can remain in snapshots, system backups and, on an SSD, in blocks that are only overwritten later. This program cannot erase those and does not claim to.',
        'Service logs: if the program runs as a service, the system journal (journald) may hold old lines with the masked name; clear it with "journalctl --vacuum-time=1s" if you want.'
    ];
    return { account: labelOf(ctx), categories, external };
}

// ids: the categories to remove (default: every one that is present). Returns what was done, per category; one failure does not stop the others.
function execute(ctx, ids) {
    const p = plan(ctx);
    const wanted = Array.isArray(ids) ? ids.filter((x) => CATEGORY_IDS.includes(x)) : p.categories.filter((c) => c.present).map((c) => c.id);
    const done = [];
    for (const cat of CATEGORIES) {
        if (!wanted.includes(cat.id)) continue;
        const info = p.categories.find((c) => c.id === cat.id);
        if (!info.present) { done.push({ id: cat.id, title: cat.title, ok: true, skipped: true, detail: info.blocked ? 'skipped: ' + info.blocked : 'nothing there' }); continue; }
        try { done.push({ id: cat.id, title: cat.title, ok: true, detail: cat.remove(ctx) }); } catch (err) { done.push({ id: cat.id, title: cat.title, ok: false, detail: String(err.message).slice(0, 160) }); }
    }
    return { account: labelOf(ctx), done, external: p.external };
}

module.exports = { plan, execute, CATEGORY_IDS, scrubValue, scrubFile, moduleFiles };

// ---- the pieces that need the rest of the program ----

function twofaAdapter(guardStore) {
    return {
        has: (account) => { try { return Boolean(guardStore.hasAccountSecrets(account)); } catch (err) { return false; } },
        hasPending: (account) => { try { return guardStore.readPending(account) !== null; } catch (err) { return false; } },
        remove: (account) => guardStore.deleteAccountSecrets(account),
        removePending: (account) => guardStore.deletePending(account)
    };
}

// avatarsDir: the folder with the cached pictures (avatar-HASH.jpg)
function avatarAdapter(avatarsDir) {
    const ok = (h) => typeof h === 'string' && /^[0-9a-f]{40}$/.test(h);
    const file = (h) => path.join(avatarsDir, 'avatar-' + h + '.jpg');
    return {
        has: (h) => ok(h) && fs.existsSync(file(h)),
        remove: (h) => { if (!ok(h)) return false; try { fs.unlinkSync(file(h)); return true; } catch (err) { return false; } }
    };
}

// Used by the running program (the panel) and, when the program is stopped, by the command line.
//   runtime (running program only): idlers, rep4rep, ring, dropIdler(id), clearSettings(account)
function createForgetService({ store, dir, getConfig, stats, goals, farmHistory = null, accountIdOf, guardStore, avatarsDir, runtime = null, redactor = null, log = null }) {
    const twofa = guardStore ? twofaAdapter(guardStore) : null;
    const avatars = avatarsDir ? avatarAdapter(avatarsDir) : null;

    function contextFor(account, label, extra) {
        const others = runtime ? runtime.idlers.filter((i) => i.account !== account).map((i) => ({ account: i.account, label: i.label, avatarHash: i.avatarHash || null }))
            : store.listAccounts().filter((a) => a !== account).map((a) => ({ account: a, label: require('./privacy').maskLogin(a), avatarHash: null }));
        return Object.assign({
            account, label, dir, store, config: getConfig(), stats, goals, farmHistory, twofa, avatars, accountIdOf, others,
            steamId: null, avatarHash: null, rep4rep: null, ring: null, clearSettings: null
        }, extra || {});
    }

    function running(id, label) {
        const idler = runtime && runtime.idlers[id];
        if (!idler || idler.label !== label) throw new Error('No such account (the page may be out of date, reload it).');
        let steamId = null;
        try { const info = idler.webSessionInfo(); steamId = info && typeof info.steamId === 'string' ? info.steamId : null; } catch (err) { /* not signed in on the web */ }
        const r4 = runtime.rep4rep;
        return contextFor(idler.account, idler.label, {
            steamId, avatarHash: idler.avatarHash || null, ring: runtime.ring,
            rep4rep: r4 ? { has: (s) => r4.hasAccount(s), remove: (s) => r4.removeAccount(s) } : null,
            clearSettings: () => runtime.clearSettings(idler.account), idler
        });
    }

    return {
        categories: CATEGORY_IDS,
        // The running program: by the account's position and masked name (a stale page cannot hit another account).
        preview: (id, label) => plan(running(id, label)),
        run(id, label, ids) {
            const ctx = running(id, label);
            const result = execute(ctx, ids);
            const tokenGone = result.done.some((d) => d.id === 'token' && d.ok && !d.skipped);
            if (tokenGone) {
                runtime.dropIdler(id);
                if (redactor) { redactor.unlearn(ctx.account); if (ctx.idler && ctx.idler.personaName) redactor.unlearn(ctx.idler.personaName); }
            }
            if (log) log.info(ctx.label + ': forgotten from this machine (' + result.done.filter((d) => d.ok && !d.skipped).map((d) => d.id).join(', ') + ')');
            return Object.assign(result, { stopped: tokenGone });
        },
        // The stopped program (command line): by login. Parts that need a running account (Steam ID, picture, log buffer) are reported as not reachable.
        previewOffline: (account) => plan(contextFor(account, require('./privacy').maskLogin(account), { rep4rep: { has: () => false, remove: () => false } })),
        runOffline: (account, ids, { clearSettings } = {}) => execute(contextFor(account, require('./privacy').maskLogin(account), { clearSettings, rep4rep: null }), ids)
    };
}

module.exports.createForgetService = createForgetService;
module.exports.twofaAdapter = twofaAdapter;
module.exports.avatarAdapter = avatarAdapter;
