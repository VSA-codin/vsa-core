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
// downloaded and nothing is found by itself. Its code runs INSIDE this process
// with the same rights as vsa-idle, so only list folders you trust. The checks
// and guarantees in this repository cover the core, not the modules.
//
// Folder layout:
//   module.json   { "id": "r4r", "title": "R4R bot", "version": "1.0.0", "entry": "server.js", "view": "view.js" }
//   server.js     exports create({ options, log, dataDir }) -> { handle({ method, route, body }) }
//                 handle returns a JSON-able value or throws an Error with an optional .status
//   view.js       runs in the panel page; calls window.vsaCore.registerModule({ id, render(container, api) })

const fs = require('fs');
const path = require('path');

const ID_RE = /^[a-z][a-z0-9-]{1,23}$/;
const MAX_MANIFEST_BYTES = 8192;
const MAX_VIEW_BYTES = 512 * 1024;
const MAX_MODULES = 8;

function plainFileName(value, fallback) {
    const name = value === undefined ? fallback : value;
    if (typeof name !== 'string' || name !== path.basename(name) || !/^[A-Za-z0-9._-]+\.js$/.test(name)) {
        throw new Error('"entry" and "view" must be plain .js file names inside the module folder.');
    }
    return name;
}

// entries: config.modules, [{ path, options }]. Returns { modules, problems }.
// A module that cannot be loaded is skipped and reported; the panel still starts.
function loadModules(entries, { log, dataDir, profileNames }) {
    const modules = [];
    const problems = [];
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

            const options = entry.options === undefined ? {} : entry.options;
            if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new Error('"options" must be an object.');

            const mod = require(path.join(dir, entryFile)); // the one place that loads code chosen by the owner (see test/guarantees.test.js)
            if (!mod || typeof mod.create !== 'function') throw new Error(entryFile + ' must export create().');
            const instance = mod.create({ options, log, dataDir, profileNames });
            if (!instance || typeof instance.handle !== 'function') throw new Error('create() must return an object with handle().');

            ids.add(manifest.id);
            modules.push({
                id: manifest.id,
                title: manifest.title.trim(),
                version: typeof manifest.version === 'string' ? manifest.version.slice(0, 20) : '',
                viewPath: path.join(dir, viewFile),
                handle: instance.handle
            });
            if (log) log.info('panel module loaded: ' + manifest.id + (manifest.version ? ' ' + manifest.version : ''));
        } catch (err) {
            const text = 'panel module "' + label + '" was not loaded: ' + (err && err.message ? err.message : String(err));
            problems.push(text);
            if (log) log.warn(text);
        }
    }

    if ((entries || []).length > MAX_MODULES) problems.push('only the first ' + MAX_MODULES + ' modules are used.');
    return { modules, problems };
}

module.exports = { loadModules, ID_RE };
