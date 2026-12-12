/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Data classification, data-flow map and privacy comparison (spec 12.23, 12.25).
//  data-inventory.json  every file the program writes: class (Public/Internal/Private/Sensitive/Secret), where, protection, backup, retention
//  data-flows.json      where data leaves or moves: source -> component -> destination, purpose, class, consent, how to turn it off
//  privacy-changes.json what each version added in storage, connections, permissions and retention (itemized from 0.63.0 on)
// `scan` compares a real data folder with the inventory: files nobody classified, secrets that are plain text instead of sealed, private files that
// other users of the machine could read. A test keeps the three files honest against the source (every file name the code writes is listed,
// every internet host named in the code is in the flow map, "sealed" agrees with the backup code).

const fs = require('fs');
const path = require('path');

const CLASSES = ['Public', 'Internal', 'Private', 'Sensitive', 'Secret'];
const SEALED_PREFIX = 'vsa-enc1.';
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (err) { return null; } };
const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;

function load(root) {
    const inv = readJson(path.join(root, 'data-inventory.json')); const flows = readJson(path.join(root, 'data-flows.json')); const priv = readJson(path.join(root, 'privacy-changes.json'));
    const problems = [];
    if (!inv || !Array.isArray(inv.files)) problems.push('data-inventory.json is missing or not valid');
    if (!flows || !Array.isArray(flows.flows)) problems.push('data-flows.json is missing or not valid');
    if (!priv || !Array.isArray(priv.versions)) problems.push('privacy-changes.json is missing or not valid');
    if (problems.length) return { inventory: [], flows: [], privacy: [], problems };
    const names = new Set();
    for (const f of inv.files) {
        if (!f || typeof f.name !== 'string' || !f.name) { problems.push('an inventory entry has no name'); continue; }
        if (names.has(f.name)) problems.push(f.name + ': duplicate'); names.add(f.name);
        if (!CLASSES.includes(f.class)) problems.push(f.name + ': class must be one of ' + CLASSES.join(', '));
        for (const k of ['location', 'contents', 'protection', 'retention']) if (typeof f[k] !== 'string' || f[k].length < 3) problems.push(f.name + ': "' + k + '" is required');
        if (typeof f.inBackup !== 'boolean') problems.push(f.name + ': inBackup must be true or false');
        if ((f.class === 'Secret') && /^plain/i.test(f.protection) && f.name !== 'module-id.salt') problems.push(f.name + ': a Secret cannot be plain text');
    }
    const ids = new Set();
    for (const fl of flows.flows) {
        if (!fl || !/^[a-z0-9-]{3,40}$/.test(fl.id || '')) { problems.push('a flow has no valid id'); continue; }
        if (ids.has(fl.id)) problems.push(fl.id + ': duplicate'); ids.add(fl.id);
        for (const k of ['source', 'component', 'destination', 'purpose', 'dataClass', 'consent', 'canDisable']) if (typeof fl[k] !== 'string' || fl[k].length < 3) problems.push(fl.id + ': "' + k + '" is required');
        for (const h of fl.hosts || []) if (!HOST.test(h)) problems.push(fl.id + ': host "' + String(h).slice(0, 40) + '" is not a host name');
    }
    const seen = new Set();
    for (const v of priv.versions) {
        if (!v || !/^\d+\.\d+\.\d+$/.test(v.version || '')) { problems.push('a privacy entry has no version'); continue; }
        if (seen.has(v.version)) problems.push(v.version + ': duplicate'); seen.add(v.version);
        if (!Array.isArray(v.changes) || !v.changes.length) problems.push(v.version + ': no changes listed (write "none" for a new connection if there was none)');
        else if (!v.changes.some((c) => c.kind === 'new-connection')) problems.push(v.version + ': say whether it added a connection (kind new-connection, "none" when not)');
    }
    return { inventory: inv.files, flows: flows.flows, privacy: priv.versions, problems };
}

function allHosts(flows) { return [...new Set(flows.flatMap((f) => f.hosts || []))].sort(); }

const ver = (v) => v.split('.').map(Number);
const cmp = (a, b) => { const x = ver(a); const y = ver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
// versions in (from, to]
function compare(privacy, from, to) { return privacy.filter((v) => cmp(v.version, from) > 0 && (to === undefined || to === null || cmp(v.version, to) <= 0)).sort((a, b) => cmp(a.version, b.version)); }

const LEFTOVER = /(\.tmp-\d+|\.prev|\.last-good|\.bak(-[0-9A-Za-z._-]+)?|\.old|\.orig|~|\.damaged-.+|\.before-.+|\.1)$/;

// dir: the data folder. -> { rows, unclassified, plainSecrets, tooOpen, leftovers }
function scan(dir, inventory, { platform = process.platform } = {}) {
    const byName = new Map(inventory.map((f) => [f.name, f]));
    const rows = []; const unclassified = []; const plainSecrets = []; const tooOpen = []; const leftovers = [];
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { return { rows, unclassified, plainSecrets, tooOpen, leftovers, error: err.code || 'unreadable' }; }
    for (const ent of list) {
        const key = ent.isDirectory() ? ent.name + '/' : ent.name;
        let item = byName.get(key);
        if (!item && /^avatar-[0-9a-f]+\.jpg$/.test(ent.name)) item = byName.get('artwork/');
        if (!item && LEFTOVER.test(ent.name)) { leftovers.push(ent.name); continue; }
        if (!item) { unclassified.push(key); continue; }
        const row = { name: key, class: item.class, protection: item.protection, state: 'listed' };
        const full = path.join(dir, ent.name);
        if (!ent.isDirectory()) {
            if (item.sealed) {
                let head = ''; try { head = fs.readFileSync(full, 'utf8').trim().slice(0, 12); } catch (err) { head = ''; }
                row.state = head.startsWith(SEALED_PREFIX) ? 'sealed' : 'PLAIN';
                if (row.state === 'PLAIN' && head.length) plainSecrets.push(key);
            }
            if (platform !== 'win32' && ['Private', 'Sensitive', 'Secret'].includes(item.class)) {
                try { const m = fs.statSync(full).mode & 0o777; if (m & 0o077) { row.state += ' mode ' + m.toString(8); tooOpen.push(key + ' (' + m.toString(8) + ')'); } } catch (err) { /* gone */ }
            }
        }
        rows.push(row);
    }
    return { rows, unclassified, plainSecrets, tooOpen, leftovers };
}

module.exports = { load, scan, compare, allHosts, CLASSES };
