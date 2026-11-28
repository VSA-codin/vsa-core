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
    r4r: path.join(ROOT, 'r4r', 'panel-module'),
    twofa: path.join(ROOT, 'twofa', 'panel-module')
});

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

    if (enabled && index === -1) list.push({ path: folder, options: {} });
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

module.exports = { BUNDLED, names, folderOf, setBundled, isEnabled };
