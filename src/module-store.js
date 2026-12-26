/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Modules you add yourself (a folder from anywhere) and the record of which exact files you approved.
//
// Adding is a deliberate act on the machine, on the command line (vsa-idle module add FOLDER): the program scans the folder
// (src/module-scan.js), shows what it found, asks you to type "yes", copies the files into <data folder>/modules-installed/<id>,
// and writes down the hash of what you approved in module-approvals.json. The panel never takes module code: a stolen panel
// session cannot bring in a module. At every start the module is scanned again and started only if the scan has no BLOCK and the
// files still have the approved hash (a changed file means "approve again", not "run it anyway").
//
// Stored: module-approvals.json { version: 1, modules: { <id>: { hash, version, approvedAt, source } } }, mode 600. No code, no secrets.

const fs = require('fs');
const path = require('path');
const { scanModule } = require('./module-scan');
const { readRaw, writeConfig, same, BUNDLED } = require('./bundled-modules');
const { validate } = require('./config');

const FILE = 'module-approvals.json';
const INSTALLED = 'modules-installed';
const { MAX_MODULES } = require('./module-limits'); // the same limit as config.json "modules"
const ID_RE = /^[a-z][a-z0-9-]{1,23}$/;

class ModuleStoreError extends Error {}

function createModuleStore({ dir, now = () => new Date(), consent = null }) {
    const file = path.join(dir, FILE);
    const root = path.join(dir, INSTALLED);

    function readApprovals() {
        try {
            const data = JSON.parse(fs.readFileSync(file, 'utf8'));
            return data && data.version === 1 && data.modules && typeof data.modules === 'object' && !Array.isArray(data.modules) ? data.modules : {};
        } catch (err) {
            return {}; // missing or damaged: nothing is approved
        }
    }

    function writeApprovals(modules) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify({ version: 1, modules }, null, 2) + '\n', { mode: 0o600 });
        fs.renameSync(tmp, file);
    }

    const approval = (id) => {
        const a = readApprovals()[id];
        return a && typeof a.hash === 'string' ? a : null;
    };

    function approve(id, report, source, grant) {
        if (!ID_RE.test(id) || !report || report.verdict === 'blocked' || !report.hash) throw new ModuleStoreError('A module with a blocking finding cannot be approved.');
        const all = readApprovals();
        const keep = Array.isArray(grant) ? grant : (all[id] && Array.isArray(all[id].grant) ? all[id].grant : []);
        all[id] = { hash: report.hash, version: report.version || '', approvedAt: now().toISOString(), source: source || 'add', grant: keep.filter((g) => typeof g === 'string' && report.needs.includes(g)) };
        writeApprovals(all);
        if (consent) {
            let manifest = null;
            try { manifest = JSON.parse(fs.readFileSync(path.join(installedPath(id), 'module.json'), 'utf8')); } catch (err) { /* the receipt then has no declared part */ }
            consent.record({ id, report, manifest, granted: all[id].grant, kind: source === 'add' ? 'add' : 'approve', source: null, via: 'cli' });
        }
    }

    // Narrows the permissions of an approved module (never widens them; widening is a new approval). The approved files and their hash stay as they were.
    function narrowGrant(id, grant) {
        const all = readApprovals();
        const a = all[id];
        if (!a || typeof a.hash !== 'string') throw new ModuleStoreError('No approved module "' + id + '".');
        const old = Array.isArray(a.grant) ? a.grant : [];
        const next = (Array.isArray(grant) ? grant : []).filter((g) => typeof g === 'string' && old.includes(g));
        a.grant = next;
        a.grantChangedAt = now().toISOString();
        writeApprovals(all);
        if (consent) consent.record({ id, report: { hash: a.hash, version: a.version, needs: old, network: [], files: 0, verdict: null, title: null }, granted: next, kind: 'revoke', via: 'cli' });
        return next;
    }

    function revoke(id) {
        const all = readApprovals();
        if (!Object.prototype.hasOwnProperty.call(all, id)) return false;
        delete all[id];
        writeApprovals(all);
        return true;
    }

    const installedPath = (id) => path.join(root, id);
    const isInstalled = (id) => ID_RE.test(id) && fs.existsSync(installedPath(id));
    function installedIds() {
        try { return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && ID_RE.test(e.name)).map((e) => e.name).sort(); } catch (err) { return []; }
    }

    // Copies exactly the files the scan accepted (no links, no other file types), checks the copy has the same hash, and puts it in place.
    // grant: the capabilities you give it (a subset of what it asks for; never a secret one). Returns { id, folder, report }.
    function install(source, { update = false, grant = [], configFile = null } = {}) {
        const first = scanModule(source, { trust: 'none' });
        if (first.verdict === 'blocked') throw Object.assign(new ModuleStoreError('The safety check found a problem, so the module was not added.'), { report: first });
        const id = first.id;
        if (Object.keys(BUNDLED).includes(id)) throw new ModuleStoreError('"' + id + '" is the id of a module that ships with the program. Pick another id in module.json.');
        if (!Array.isArray(grant) || grant.some((g) => typeof g !== 'string' || !first.needs.includes(g))) throw new ModuleStoreError('"--grant" may list only what the module asks for: ' + (first.needs.join(', ') || 'nothing') + '.');
        if (isInstalled(id) && !update) throw new ModuleStoreError('A module "' + id + '" is already added. Use --update to replace it (it has to be approved again), or: vsa-idle module remove ' + id);

        fs.mkdirSync(root, { recursive: true, mode: 0o700 });
        const temp = path.join(root, '.adding-' + id + '-' + process.pid);
        fs.rmSync(temp, { recursive: true, force: true });
        fs.mkdirSync(temp, { mode: 0o700 });
        try {
            const realSource = fs.realpathSync(source);
            const copy = (from, to, depth) => {
                for (const e of fs.readdirSync(from, { withFileTypes: true })) {
                    if (e.isSymbolicLink() || e.name === 'node_modules' || e.name.startsWith('.')) continue;
                    const a = path.join(from, e.name);
                    const b = path.join(to, e.name);
                    if (e.isDirectory() && depth < 4) { fs.mkdirSync(b, { mode: 0o700 }); copy(a, b, depth + 1); }
                    else if (e.isFile()) fs.copyFileSync(a, b);
                }
            };
            copy(realSource, temp, 0);
            const second = scanModule(temp, { trust: 'none' });
            if (second.verdict === 'blocked' || second.hash !== first.hash) throw new ModuleStoreError('The files changed while they were being copied. Nothing was added; run the command again.');
            const dest = installedPath(id);
            if (isInstalled(id)) fs.rmSync(dest, { recursive: true, force: true });
            fs.renameSync(temp, dest);
            const final = scanModule(dest, { trust: 'none' });
            approve(id, final, 'add', grant);
            if (configFile) setListed(configFile, dest, true, grant);
            return { id, folder: dest, report: final, granted: grant };
        } finally {
            fs.rmSync(temp, { recursive: true, force: true });
        }
    }

    // The "modules" list of config.json: adds or removes one folder (other keys and entries are kept; nothing is written if the result is not valid).
    function setListed(configFile, folder, enabled, grant) {
        const raw = readRaw(configFile);
        const list = Array.isArray(raw.modules) ? raw.modules.slice() : [];
        const index = list.findIndex((m) => m && typeof m.path === 'string' && same(m.path, folder));
        if (enabled) {
            const entry = { path: folder, options: index === -1 ? {} : (list[index].options || {}), grant: Array.isArray(grant) ? grant : (index === -1 ? [] : (list[index].grant || [])) };
            if (index === -1) list.push(entry); else list[index] = entry;
        } else if (index !== -1) list.splice(index, 1);
        else return false;
        if (list.length > MAX_MODULES) throw new ModuleStoreError('config.json can list at most ' + MAX_MODULES + ' modules. Disable one first (vsa-idle module list).');
        raw.modules = list;
        validate(raw);
        writeConfig(configFile, raw);
        return true;
    }

    function remove(id, { configFile = null, purge = false } = {}) {
        if (!isInstalled(id)) throw new ModuleStoreError('No added module "' + id + '".');
        if (configFile) setListed(configFile, installedPath(id), false);
        fs.rmSync(installedPath(id), { recursive: true, force: true });
        revoke(id);
        if (purge) fs.rmSync(path.join(dir, 'modules', id), { recursive: true, force: true });
        return true;
    }

    // Used by the loader: may this module (not shipped with the program) start? Returns null when yes, or the reason.
    // granted: the grant list now in config.json. It may not be wider than what was approved (a widened grant needs a new approval).
    function check(id, report, granted = null) {
        if (report.verdict === 'blocked') return 'blocked by the safety check';
        const a = approval(id);
        if (!a) return 'not approved yet (vsa-idle module approve ' + id + ')';
        if (a.hash !== report.hash) return 'the files changed since you approved them (vsa-idle module approve ' + id + ')';
        if (Array.isArray(granted) && Array.isArray(a.grant)) {
            const wider = granted.filter((g) => !a.grant.includes(g));
            if (wider.length) return 'the permissions in config.json (' + wider.join(', ') + ') are wider than the ones you approved (vsa-idle module approve ' + id + ' --grant ' + wider.join(',') + ')';
        }
        return null;
    }

    return { approval, approve, narrowGrant, revoke, install, remove, check, setListed, installedPath, installedIds, isInstalled, root, file };
}

module.exports = { createModuleStore, ModuleStoreError, FILE, INSTALLED, MAX_MODULES };
