/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Panel modules: small add-ons from other projects (for example the R4R bot)
// that add a page to this panel.
//
// A module is a folder that YOU list in config.json ("modules"). Nothing is
// downloaded and nothing is found by itself. By default ("isolateModules": true) its code runs in a SEPARATE process under the
// Node permission model (src/module-host.js): it cannot read the data folder or the key folder, and it gets only the capabilities
// that its manifest asks for ("needs") AND that you grant ("grant" in config.json; the bundled r4r and twofa modules get what they
// ask for unless you list something narrower). With "isolateModules": false it runs inside this process with the same rights as
// vsa-idle, so only list folders you trust. The checks and guarantees in this repository cover the core, not the modules.
//
// Folder layout:
//   module.json   { "id": "r4r", "title": "R4R bot", "version": "1.0.0", "entry": "server.js", "view": "view.js",
//                   "needs": ["sessions", "guard"],                       capabilities it asks for: profileNames, sessions, twofa, farmRead, statsRead, accountStatusRead
//                   "sandbox": { "read": ["../src"], "write": ["{R4R_CONTROL}"], "addons": true } }   see src/module-host.js
//   server.js     exports create({ options, log, dataDir, profileNames, sessions, twofa }) -> { handle({ method, route, body }) }
//                 handle returns a JSON-able value or throws an Error with an optional .status
//   view.js       runs in the panel page; calls window.vsaCore.registerModule({ id, render(container, api) })

const fs = require('fs');
const path = require('path');
const { startModule, CAPABILITIES } = require('../module-host');
const { scanModule } = require('../module-scan');

const ID_RE = /^[a-z][a-z0-9-]{1,23}$/;
const MAX_MANIFEST_BYTES = 8192;
const MAX_VIEW_BYTES = 512 * 1024;
// the modules of the owner (config.json allows src/module-limits.js MAX_MODULES) plus the one built-in page (2FA).
const MAX_MODULES = require('../module-limits').MAX_MODULES + 1;

function plainFileName(value, fallback) {
    const name = value === undefined ? fallback : value;
    if (typeof name !== 'string' || name !== path.basename(name) || !/^[A-Za-z0-9._-]+\.js$/.test(name)) {
        throw new Error('"entry" and "view" must be plain .js file names inside the module folder.');
    }
    return name;
}

// What a read-only capability looks like when the owner did not grant it: every method fails with 403.
function deniedCap(name) {
    const methods = { farmRead: ['list'], statsRead: ['summary'], accountStatusRead: ['list'], resourceRead: ['profile', 'snapshot'], fileRead: ['roots', 'list', 'read'], gameMetadata: ['get', 'search', 'status'], events: ['publish', 'recent'], network: ['request', 'blockedUntil'], deliver: ['list', 'send'] }[name] || [];
    const out = {};
    for (const m of methods) out[m] = () => Promise.reject(Object.assign(new Error('This module was not granted "' + name + '" (config.json, modules[].grant).'), { status: 403 }));
    return out;
}

// entries: config.modules, [{ path, options }]. Returns { modules, problems, reports }.
// A module that cannot be loaded is skipped and reported; the panel still starts.
// verify (default on): every module is scanned before it starts (src/module-scan.js) and one with a BLOCK finding does not start; a
// module that does not ship with this program must also have been approved, with these exact files (store: src/module-store.js).
// Tests that load a throw-away module folder pass verify: false; the program never does.
// An old config may list "tokens"/"guard" for the 2FA page; they became one narrow capability, "twofa", and only a module that ships with the program gets it that way.
const legacyGrant = (list, shipped) => list.map((g) => ((g === 'tokens' || g === 'guard') ? (shipped ? 'twofa' : null) : g)).filter((g, i, all) => g && all.indexOf(g) === i);

// A module whose server code sets a timer collects data or does work between requests; starting it only at the first request would
// change what it does. Such a module always runs (the check is a plain text search of the module's .js files except view.js, which runs in the browser).
function hasBackgroundTimer(dir, entryFile) {
    try {
        const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'view.js' && !f.endsWith('.test.js'));
        if (!files.includes(entryFile)) files.push(entryFile);
        return files.some((f) => /\b(setInterval|setTimeout)\b/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
    } catch (err) { return true; }
}

function loadModules(entries, { log, dataDir, profileNames, sessions, unsafeInProcessForTests = false, caps = null, env = process.env, verify = true, store = null, sandbox = null, jit = null, events = null, lazy = false }) {
    const { BUNDLED, BUILTIN } = require('../bundled-modules');
    const bundled = Object.values(BUNDLED).map((f) => { try { return fs.realpathSync(f); } catch (err) { return f; } });
    // Modules always run in their own sandboxed process. Running one inside this process exists only for the test suite
    // (node --test sets NODE_TEST_CONTEXT); in a normal run the option is refused, never silently honoured.
    const inProcess = unsafeInProcessForTests === true && Boolean(process.env.NODE_TEST_CONTEXT);
    const isolate = !inProcess;
    const modules = [];
    const problems = [];
    const reports = [];
    if (unsafeInProcessForTests === true && !inProcess) throw new Error('Modules cannot run inside the panel process.');
    const ids = new Set();

    for (const entry of (entries || []).slice(0, MAX_MODULES)) {
        const label = entry && typeof entry.path === 'string' ? path.basename(entry.path) : '?';
        try {
            if (!entry || typeof entry.path !== 'string' || !path.isAbsolute(entry.path)) throw new Error('"path" must be an absolute folder path.');
            const dir = fs.realpathSync(entry.path);
            if (!fs.statSync(dir).isDirectory()) throw new Error('not a folder.');

            const manifestFile = path.join(dir, 'module.json');
            if (fs.statSync(manifestFile).size > MAX_MANIFEST_BYTES) throw new Error('module.json is too large.');
            const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));

            if (!manifest || typeof manifest.id !== 'string' || !ID_RE.test(manifest.id)) throw new Error('module.json needs an "id" of 2 to 24 lowercase letters, digits or dashes.');
            if (typeof manifest.title !== 'string' || !manifest.title.trim() || manifest.title.length > 40) throw new Error('module.json needs a "title" of up to 40 characters.');
            if (ids.has(manifest.id)) throw new Error('another module already uses the id "' + manifest.id + '".');

            const entryFile = plainFileName(manifest.entry, 'server.js');
            const viewFile = plainFileName(manifest.view, 'view.js');
            if (fs.statSync(path.join(dir, viewFile)).size > MAX_VIEW_BYTES) throw new Error('the view file is too large.');

            if (verify) {
                const shipped = bundled.includes(dir);
                const trust = shipped ? (BUILTIN.includes(manifest.id) && dir === fs.realpathSync(BUNDLED[manifest.id]) ? 'builtin' : 'bundled') : 'none';
                const report = scanModule(dir, { trust });
                const note = { id: manifest.id, dir, trust, report, approved: null, loaded: false, error: null };
                reports.push(note);
                if (report.verdict === 'blocked') {
                    const first = report.findings.filter((f) => f.level === 'block').slice(0, 2).map((f) => (f.file ? f.file + ': ' : '') + f.message).join('; ');
                    note.error = 'blocked by the safety check: ' + first;
                    throw new Error(note.error + ' (see: vsa-idle module scan ' + (shipped ? manifest.id : '"' + dir + '"') + ')');
                }
                if (!shipped) {
                    const why = store ? store.check(manifest.id, report) : 'not approved yet';
                    note.approved = why === null;
                    if (why !== null) { note.error = why; throw new Error(why + '.'); }
                }
            }

            const options = entry.options === undefined ? {} : entry.options;
            if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new Error('"options" must be an object.');

            const needs = manifest.needs === undefined ? [] : manifest.needs;
            if (!Array.isArray(needs) || needs.some((n) => !CAPABILITIES.includes(n))) throw new Error('"needs" must be a list of: ' + CAPABILITIES.join(', ') + '.');

            // The Network Broker endpoints this module declares ("network.endpoints", ids from the catalog in src/network-broker.js). Declaring
            // them is not enough: the module must also ask for the "network" capability, and a module from outside can never have it.
            const declared = manifest.network && typeof manifest.network === 'object' && manifest.network.endpoints !== undefined ? manifest.network.endpoints : [];
            const { CATALOG } = require('../network-broker');
            if (!Array.isArray(declared) || declared.length > 8 || declared.some((e) => typeof e !== 'string' || !Object.prototype.hasOwnProperty.call(CATALOG, e))) throw new Error('"network.endpoints" must be a list of up to 8 endpoint ids from the broker catalog: ' + Object.keys(CATALOG).join(', ') + '.');
            if (declared.length && !needs.includes('network')) throw new Error('"network.endpoints" is set but "needs" does not list "network".');
            if (needs.includes('network') && !declared.length) throw new Error('"needs" lists "network" but "network.endpoints" is empty.');

            // A module from outside can hold only the read-only views, whatever its module.json asks for or the config grants.
            const community = verify && !bundled.includes(dir);
            if (community) {
                const { COMMUNITY_CAPABILITIES } = require('../module-host');
                const refused = needs.filter((n) => !COMMUNITY_CAPABILITIES.includes(n));
                if (refused.length) throw new Error('it asks for ' + refused.join(', ') + '; a module that does not ship with this program can only ask for ' + COMMUNITY_CAPABILITIES.join(', ') + '.');
            }
            // a permission list wider than the one the owner approved needs a new approval (after the checks above, so their reasons come first)
            if (verify && !bundled.includes(dir) && store) {
                const wider = store.check(manifest.id, scanModule(dir, { trust: 'none' }), Array.isArray(entry.grant) ? entry.grant : []);
                if (wider !== null) { const note = reports.find((r) => r.id === manifest.id && r.dir === dir); if (note) note.error = wider; throw new Error(wider + '.'); }
            }
            let instance;
            if (isolate) {
                // What the owner granted: the list in config.json, or (only for the modules that ship with this program) everything they ask for.
                const granted = legacyGrant(Array.isArray(entry.grant) ? entry.grant : (bundled.includes(dir) ? needs : []), bundled.includes(dir));
                // A module that does not ship with this program runs ONLY inside the system-level sandbox (src/sandbox-provider.js).
                // Where there is none, or its self-test failed, it stays off and the reason is shown; there is no weaker fallback.
                let provider = null;
                if (verify && !bundled.includes(dir)) {
                    provider = sandbox || require('../sandbox-provider').getProvider();
                    if (!provider.supported) {
                        const why = 'it does not ship with this program and no system-level sandbox is available (' + provider.status.reasons.join('; ') + '). It was not started';
                        const note = reports.find((r) => r.id === manifest.id && r.dir === dir);
                        if (note) note.error = why;
                        throw new Error(why);
                    }
                }
                instance = startModule({ id: manifest.id, dir, entryFile, options, lazy: lazy && !hasBackgroundTimer(dir, entryFile), provider, community, manifestSandbox: manifest.sandbox, dataRoot: dataDir, jit, events, grants: granted.filter((g) => needs.includes(g)), caps: typeof caps === 'function' ? caps({ options, id: manifest.id, community, endpoints: declared, sharePersonaNames: typeof entry.sharePersonaNames === 'boolean' ? entry.sharePersonaNames : null }) : (caps || {}), log, env });
            } else {
                const mod = require(path.join(dir, entryFile)); // the one place that loads code chosen by the owner into this process (see test/guarantees.test.js)
                if (!mod || typeof mod.create !== 'function') throw new Error(entryFile + ' must export create().');
                // In this process the module could read the files itself anyway; the capabilities are passed so that it behaves the same.
                const own = typeof caps === 'function' ? caps({ options, id: manifest.id, endpoints: declared }) : null;
                const grantedHere = legacyGrant(Array.isArray(entry.grant) ? entry.grant : (bundled.includes(dir) ? needs : []), bundled.includes(dir));
                // The read-only capabilities are passed only when granted (the others answer 403, as in the sandbox).
                const readOnly = {};
                for (const name of ['farmRead', 'statsRead', 'accountStatusRead', 'resourceRead', 'fileRead', 'gameMetadata', 'events', 'network', 'deliver', 'twofa']) {
                    readOnly[name] = own && grantedHere.includes(name) && needs.includes(name) ? own[name] : deniedCap(name);
                }
                let moduleData = null;
                if (manifest.sandbox && manifest.sandbox.data === true && dataDir) {
                    moduleData = path.join(path.resolve(dataDir), 'modules', manifest.id);
                    fs.mkdirSync(moduleData, { recursive: true, mode: 0o700 });
                }
                instance = mod.create(Object.assign({
                    options, log, dataDir, moduleData,
                    profileNames: own ? async () => new Map(own.profileNames()) : profileNames,
                    sessions: own ? own.sessions : sessions
                }, readOnly));
                if (!instance || typeof instance.handle !== 'function') throw new Error('create() must return an object with handle().');
            }

            ids.add(manifest.id);
            const done = reports.find((r) => r.id === manifest.id && r.dir === dir);
            if (done) done.loaded = true;
            modules.push({
                id: manifest.id,
                title: manifest.title.trim(),
                version: typeof manifest.version === 'string' ? manifest.version.slice(0, 20) : '',
                viewPath: path.join(dir, viewFile),
                handle: instance.handle,
                stop: typeof instance.stop === 'function' ? instance.stop : () => {},
                revoke: typeof instance.revoke === 'function' ? instance.revoke : null,
                metrics: typeof instance.metrics === 'function' ? instance.metrics : null,
                granted: Array.isArray(instance.granted) ? instance.granted : []
            });
            if (log) log.info('panel module loaded: ' + manifest.id + (manifest.version ? ' ' + manifest.version : ''));
        } catch (err) {
            const text = 'panel module "' + label + '" was not loaded: ' + (err && err.message ? err.message : String(err));
            problems.push(text);
            if (log) log.warn(text);
        }
    }

    if ((entries || []).length > MAX_MODULES) problems.push('only the first ' + MAX_MODULES + ' modules are used.');
    return { modules, problems, reports };
}

module.exports = { loadModules, ID_RE };
