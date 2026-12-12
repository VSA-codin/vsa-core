/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Which accounts a module may see (spec 12.7). Every capability a module gets (farm view, status, stats, sessions list, profile names) is
// filtered by this list, in the main process, before anything is handed over: a module working on account A cannot ask for account B.
//
//   account-scope.json: { v: 1, communityDefault: 'all' | 'none', modules: { "<module id>": { accounts: ["<opaque id>", ...] } } }
//
// The ids are the module's OWN opaque account ids (src/capabilities.js accountIdFactory), so this file holds no login and no SteamID.
// A module with no entry gets the default: bundled modules see all accounts; a module from outside gets "communityDefault" (default "all" so
// that nothing that works today stops; set it to "none" to make every new outside module see nothing until you choose accounts for it).
// An entry with an empty list means "no account". Quarantined accounts stay invisible to every module regardless (src/quarantine.js).

const fs = require('fs');
const path = require('path');
const { writeAtomic } = require('./atomic-write');

const FILE = 'account-scope.json';
const MODULE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const OPAQUE = /^[0-9a-f]{16}$/;
const MAX_ACCOUNTS = 500;

function createScope({ dir }) {
    if (!dir) throw new Error('dir is required');
    const file = path.join(dir, FILE);
    let cache = null; let stamp = '';
    function read() {
        let st = null;
        try { st = fs.statSync(file); } catch (err) { cache = { v: 1, communityDefault: 'all', modules: {} }; stamp = ''; return cache; }
        const s = st.mtimeMs + ':' + st.size;
        if (cache && s === stamp) return cache;
        try {
            const j = JSON.parse(fs.readFileSync(file, 'utf8'));
            const modules = {};
            for (const [k, e] of Object.entries(j.modules && typeof j.modules === 'object' ? j.modules : {})) if (MODULE_ID.test(k) && e && Array.isArray(e.accounts)) modules[k] = { accounts: e.accounts.filter((x) => OPAQUE.test(String(x))).slice(0, MAX_ACCOUNTS) };
            cache = { v: 1, communityDefault: j.communityDefault === 'none' ? 'none' : 'all', modules };
        } catch (err) {
            // An unreadable file must not widen access: it counts as "no account for outside modules".
            cache = { v: 1, communityDefault: 'none', modules: {}, damaged: true };
        }
        stamp = s;
        return cache;
    }
    function write(next) { writeAtomic(file, JSON.stringify({ v: 1, communityDefault: next.communityDefault, modules: next.modules }, null, 1) + '\n', { mode: 0o600 }); cache = null; stamp = ''; }

    // -> true when the module may see the account. opaqueId: the id THIS module would be given for the account.
    function allows(moduleId, opaqueId, { community = false } = {}) {
        const s = read();
        const e = moduleId ? s.modules[moduleId] : null;
        if (e) return e.accounts.includes(opaqueId);
        return community ? s.communityDefault === 'all' : true;
    }
    // the module has an explicit list (so the stats view must be filtered too)
    const restricted = (moduleId, { community = false } = {}) => { const s = read(); return Boolean((moduleId && s.modules[moduleId]) || (community && s.communityDefault === 'none')); };
    function setAccounts(moduleId, ids) {
        if (!MODULE_ID.test(String(moduleId))) throw new Error('Not a module id.');
        if (!Array.isArray(ids) || ids.some((x) => !OPAQUE.test(String(x)))) throw new Error('Account ids must be 16 hex characters.');
        const s = JSON.parse(JSON.stringify(read())); delete s.damaged;
        s.modules[moduleId] = { accounts: [...new Set(ids)].slice(0, MAX_ACCOUNTS) };
        write(s);
    }
    function clear(moduleId) { const s = JSON.parse(JSON.stringify(read())); delete s.damaged; delete s.modules[moduleId]; write(s); }
    function setCommunityDefault(v) { if (v !== 'all' && v !== 'none') throw new Error('The default must be "all" or "none".'); const s = JSON.parse(JSON.stringify(read())); delete s.damaged; s.communityDefault = v; write(s); }
    return { read, allows, restricted, setAccounts, clear, setCommunityDefault, FILE };
}

module.exports = { createScope, FILE };
