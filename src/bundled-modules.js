/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { validate } = require('./config');

// Modules that ship inside this project. They are still opt-in: nothing is
// loaded until the owner runs `vsa-idle module enable <name>`, which only adds
// the folder to "modules" in config.json.
const ROOT = path.join(__dirname, '..');
const BUNDLED = Object.freeze({
    twofa: path.join(ROOT, 'twofa', 'panel-module'),
    // Optional pages, off until `vsa-idle module enable <name>`. Each one runs in the sandbox with only what its module.json asks for.
    'rotation-presets': path.join(ROOT, 'modules', 'rotation-presets'),
    'rotation-intelligence': path.join(ROOT, 'modules', 'rotation-intelligence'),
    'steam-store-explorer': path.join(ROOT, 'modules', 'steam-store-explorer'),
    'farm-insights': path.join(ROOT, 'modules', 'farm-insights'),
    'stats-studio': path.join(ROOT, 'modules', 'stats-studio'),
    'account-diary': path.join(ROOT, 'modules', 'account-diary'),
    'resource-history': path.join(ROOT, 'modules', 'resource-history'),
    'steam-news-watch': path.join(ROOT, 'modules', 'steam-news-watch'),
    'card-market-watch': path.join(ROOT, 'modules', 'card-market-watch'),
    'badge-planner': path.join(ROOT, 'modules', 'badge-planner'),
    'dlc-tracker': path.join(ROOT, 'modules', 'dlc-tracker'),
    'inventory-manager': path.join(ROOT, 'modules', 'inventory-manager'),
    'farm-intelligence': path.join(ROOT, 'modules', 'farm-intelligence'),
    'game-hub': path.join(ROOT, 'modules', 'game-hub'),
    'achievement-tracker': path.join(ROOT, 'modules', 'achievement-tracker'),
    'hosting-advisor': path.join(ROOT, 'modules', 'hosting-advisor'),
    'workflow-studio': path.join(ROOT, 'modules', 'workflow-studio'),
    'game-save-manager': path.join(ROOT, 'modules', 'game-save-manager'),
    'game-storage-manager': path.join(ROOT, 'modules', 'game-storage-manager'),
    'knowledge-base': path.join(ROOT, 'modules', 'knowledge-base'),
    'community-game-db': path.join(ROOT, 'modules', 'community-game-db'),
    'reports-studio': path.join(ROOT, 'modules', 'reports-studio'),
    'review-pulse': path.join(ROOT, 'modules', 'review-pulse'),
    'deck-linux-explorer': path.join(ROOT, 'modules', 'deck-linux-explorer'),
    'workshop-watch': path.join(ROOT, 'modules', 'workshop-watch'),
    'integration-bridge': path.join(ROOT, 'modules', 'integration-bridge'),
    'fleet-manager': path.join(ROOT, 'modules', 'fleet-manager')
});

// Modules that are part of the program itself: loaded without being listed in "modules" (config "twofa.enabled" switches the 2FA page off).
const BUILTIN = Object.freeze(['twofa']);

function names() {
    return Object.keys(BUNDLED);
}

function folderOf(name) {
    if (!Object.prototype.hasOwnProperty.call(BUNDLED, name)) {
        throw new Error('Unknown bundled module "' + name + '". Available: ' + names().join(', ') + '.');
    }
    return BUNDLED[name];
}

function readRaw(file) {
    try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid config: the file must contain a JSON object.');
        return raw;
    } catch (err) {
        if (err.code === 'ENOENT') return {};
        if (err instanceof SyntaxError) throw new Error('Invalid config: the existing config.json is not valid JSON, fix it by hand first.');
        throw err;
    }
}

function writeConfig(file, raw) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(raw, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch (err) { /* best effort */ }
    fs.renameSync(tmp, file);
}

// The capabilities a bundled module asks for (its module.json "needs"); written to config.json so the owner can see and narrow them.
function needsOf(folder) {
    try {
        const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'module.json'), 'utf8'));
        return Array.isArray(manifest.needs) ? manifest.needs : [];
    } catch (err) {
        return [];
    }
}

function same(a, b) {
    return path.resolve(a) === path.resolve(b);
}

// Adds or removes a bundled module in config.json. Returns { changed, modules }.
// Other keys and the options of other modules are kept. Nothing is written when
// the result would be invalid.
function setBundled(file, name, enabled, folder = folderOf(name)) {
    const raw = readRaw(file);
    const list = Array.isArray(raw.modules) ? raw.modules.slice() : [];
    const index = list.findIndex((m) => m && typeof m.path === 'string' && same(m.path, folder));

    if (enabled && index === -1) list.push({ path: folder, options: {}, grant: needsOf(folder) });
    else if (!enabled && index !== -1) list.splice(index, 1);
    else return { changed: false, modules: list };

    raw.modules = list;
    validate(raw);
    writeConfig(file, raw);
    return { changed: true, modules: list };
}

function isEnabled(file, name, folder = folderOf(name)) {
    const raw = readRaw(file);
    return Array.isArray(raw.modules) && raw.modules.some((m) => m && typeof m.path === 'string' && same(m.path, folder));
}

// The module list the panel loads: the owner's "modules" plus the built-in ones that are switched on and not listed already.
function withBuiltins(config) {
    const list = Array.isArray(config.modules) ? config.modules.slice() : [];
    for (const id of BUILTIN) {
        const enabled = id === 'twofa' ? !(config.twofa && config.twofa.enabled === false) : true;
        const folder = BUNDLED[id];
        if (enabled && !list.some((m) => m && typeof m.path === 'string' && same(m.path, folder))) {
            list.push({ path: folder, options: {}, grant: needsOf(folder) });
        }
    }
    return list;
}

module.exports = { BUNDLED, BUILTIN, names, folderOf, setBundled, isEnabled, withBuiltins, readRaw, writeConfig, same };
