/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// `vsa-idle module create` (spec 33.1/33.2): writes a small project for a module, with an EMPTY set of permissions unless you ask for some.
//   - every file the spec lists: module.json, README.md, LICENSE, server.js, view.js (optional), privacy.json, permissions.json, package.json,
//     tests (unit + security contract), CHANGELOG.md, SECURITY.md. The lock file is only needed once a module has dependencies: a module added
//     from a folder may not have any (node_modules is blocked), so none is written and the README says so.
//   - nothing is installed, no network is used, the generated code reads no file of Core and names no secret.
//   - the tests are a plain script (assert only): the scanner accepts only a few Node modules and "node:test" is not one of them.
// A module that asks for network, events, resourceRead or fileRead can only be made with { maintainer: true }: those are not available to a
// module added from a folder, and the generator says so instead of writing something that cannot be installed.

const fs = require('fs');
const path = require('path');
const sdk = require('./module-sdk');

const MIT = (year, who) => 'MIT License\n\nCopyright (c) ' + year + ' ' + who + '\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n';
const ISC = (year, who) => 'ISC License\n\nCopyright (c) ' + year + ' ' + who + '\n\nPermission to use, copy, modify, and/or distribute this software for any\npurpose with or without fee is hereby granted, provided that the above\ncopyright notice and this permission notice appear in all copies.\n\nTHE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH\nREGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY\nAND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,\nINDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM\nLOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR\nOTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR\nPERFORMANCE OF THIS SOFTWARE.\n';
const LICENSE_TEXT = { MIT, ISC };

const Q = "'"; // the generated test needs Node's assert; the code that writes it is not itself loading it
const j = (v) => JSON.stringify(v, null, 2) + '\n';
const lines = (...a) => a.join('\n') + '\n';

function normalize(o = {}) {
    const x = {
        id: String(o.id || ''), title: String(o.title || o.name || o.id || '').trim(), description: String(o.description || '').trim(), author: String(o.author || '').trim(),
        version: String(o.version || '0.1.0'), license: String(o.license || 'MIT'), coreMin: o.coreMin === undefined ? null : String(o.coreMin), coreMax: o.coreMax === undefined || o.coreMax === '' ? null : String(o.coreMax),
        frontend: o.frontend !== false, needs: [...new Set(o.needs || [])], hosts: [...new Set(o.hosts || [])], reason: String(o.reason || '').trim(), endpoints: [...new Set(o.endpoints || [])],
        storage: o.storage === true, retention: String(o.retention || '').trim(), files: (o.files || []).map(String), maintainer: o.maintainer === true, year: Number(o.year) || new Date().getUTCFullYear()
    };
    if (x.coreMin === null) x.coreMin = o.coreVersion || null;
    return x;
}

function manifestOf(x) {
    const m = { id: x.id, title: x.title, version: x.version, author: x.author, description: x.description, license: x.license, sdk: sdk.MODULE_API, core: x.coreMax ? { min: x.coreMin, max: x.coreMax } : { min: x.coreMin }, entry: 'server.js', view: 'view.js' };
    m.needs = x.needs;
    m.sandbox = { read: [], write: [], data: x.storage };
    if (x.needs.includes('network')) m.network = { hosts: x.hosts, reason: x.reason, endpoints: x.endpoints };
    return m;
}

// -> [problem texts]; empty means the options can be written.
function check(x) {
    const out = [];
    if (!x.frontend) { /* a module without a page is allowed */ }
    if (!x.author) out.push('the author (a name or an organisation) is needed');
    if (!x.description) out.push('a short description is needed');
    if (!x.coreMin) out.push('the lowest Core version the module works with is needed (core min)');
    const v = sdk.validateManifest(manifestOf(x), { strict: true, community: !x.maintainer });
    out.push(...v.errors);
    if (x.needs.includes('network') && !x.hosts.length) out.push('"network" needs at least one host');
    if (x.hosts.length && !x.needs.includes('network')) out.push('hosts were given but "network" is not in the permissions');
    if (x.storage && !x.retention) out.push('the module stores data: say how long it keeps it (retention)');
    if (x.needs.includes('network') && !x.reason) out.push('say why the network is needed (reason, shown to the person who installs)');
    return [...new Set(out)];
}

function serverJs(x) {
    const has = (n) => x.needs.includes(n);
    const args = ['options = {}', 'log = null'];
    if (x.storage) args.push('moduleData = null');
    for (const n of x.needs) args.push(n + ' = null');
    const out = [
        "'use strict';", '',
        '// ' + x.title + ': ' + x.description,
        '// It asks for ' + (x.needs.length ? x.needs.join(', ') : 'no permission at all') + '. Every capability below may be null (not granted): the module then still answers.',
        '// Core calls create() once and handle() for every request of the module page. Answers must be plain JSON.', ''
    ];
    if (x.storage) out.push("const fs = require('fs');", "const path = require('path');", '');
    out.push("const { router, httpError } = require('./sdk-lite');", '');
    out.push('function create({ ' + args.join(', ') + ' } = {}) {');
    if (x.storage) {
        out.push(
            "    if (!moduleData) throw new Error('this module needs its data folder (module.json sandbox.data).');",
            "    const file = path.join(moduleData, 'state.json');",
            '    const MAX_BYTES = 64 * 1024;',
            '    const read = () => { try { const t = fs.readFileSync(file, \'utf8\'); if (t.length > MAX_BYTES) return { counter: 0 }; const v = JSON.parse(t); return Number.isInteger(v.counter) && v.counter >= 0 && v.counter < 1e9 ? { counter: v.counter } : { counter: 0 }; } catch (err) { return { counter: 0 }; } };',
            '    const write = (v) => { const tmp = file + \'.tmp\'; fs.writeFileSync(tmp, JSON.stringify({ version: 1, counter: v.counter }), { mode: 0o600 }); fs.renameSync(tmp, file); };', '');
    }
    out.push('    async function state() {', "        const out = { message: 'Hello from " + x.id + "' };");
    if (has('accountStatusRead')) out.push('        if (accountStatusRead) { const list = await accountStatusRead.list(); out.accounts = list.length; out.withProblem = list.filter((a) => a.status !== \'online\').length; }');
    if (has('farmRead')) out.push('        if (farmRead) { const list = await farmRead.list(); out.farming = list.filter((a) => a.enabled).length; }');
    if (has('statsRead')) out.push('        if (statsRead) { const s = await statsRead.summary({ days: 7 }); out.onlineMinutes7d = s.days.reduce((n, d) => n + (d.onlineMinutes || 0), 0); }');
    if (has('resourceRead')) out.push('        if (resourceRead) out.resources = await resourceRead.snapshot();');
    if (has('fileRead')) out.push('        if (fileRead) out.roots = await fileRead.roots();');
    if (has('events')) out.push('        if (events) out.recentEvents = (await events.recent({ limit: 5 })).map((e) => ({ type: e.type, at: e.occurredAt }));');
    if (has('network')) out.push('        out.networkGranted = Boolean(network);');
    if (x.storage) out.push('        out.counter = read().counter;');
    out.push('        return out;', '    }', '');
    out.push('    const table = { GET: { state } };');
    if (x.storage) {
        out.push(
            "    table.POST = {",
            "        bump: () => { const v = read(); v.counter += 1; write(v); return { counter: v.counter }; },",
            "        import: (b) => { if (!Number.isInteger(b.counter) || b.counter < 0 || b.counter > 1e9) throw httpError(400, 'counter must be a whole number from 0 to 1000000000'); write({ counter: b.counter }); return { counter: b.counter }; },",
            "        wipe: () => { try { fs.unlinkSync(file); } catch (err) { /* nothing was stored */ } return { ok: true }; }",
            '    };',
            '    table.GET.export = () => ({ version: 1, counter: read().counter });');
    }
    if (has('network') && x.endpoints[0]) {
        out.push('', "    // One request through the Network Broker, by endpoint name. The module gives no address and no header.",
            "    table.POST = Object.assign(table.POST || {}, { refresh: async () => { if (!network) throw httpError(503, 'The network capability was not granted.'); const r = await network.request('" + x.endpoints[0] + "', {}); return { status: r.status, bytes: String(r.body || '').length }; } });");
    }
    out.push('', '    return { handle: router(table), stop() {} };', '}', '', 'module.exports = { create };');
    return out.join('\n') + '\n';
}

// A copy of the tiny helpers of the SDK so the module folder stands alone (a module added from a folder may read nothing outside its own folder).
function sdkLite() {
    return lines("'use strict';", '', '// A copy of httpError and router from src/module-sdk.js (SDK ' + sdk.SDK_VERSION + '). A module added from a folder cannot read anything outside its own folder,', '// so the helpers are copied, not required.', '',
        'const isObj = (v) => v !== null && typeof v === \'object\' && !Array.isArray(v);',
        'const httpError = (status, message) => Object.assign(new Error(String(message)), { status });', '',
        'function router(table) {',
        '    const routes = Object.create(null);',
        '    for (const method of Object.keys(table)) for (const name of Object.keys(table[method])) (routes[name] = routes[name] || Object.create(null))[method] = table[method][name];',
        '    return async function handle({ method, route, body }) {',
        '        const entry = Object.prototype.hasOwnProperty.call(routes, route) ? routes[route] : null;',
        "        if (!entry) throw httpError(404, 'Unknown route.');",
        '        const fn = Object.prototype.hasOwnProperty.call(entry, method) ? entry[method] : null;',
        "        if (!fn) throw httpError(405, 'Use ' + Object.keys(entry).join(' or ') + ' for this route.');",
        '        return fn(isObj(body) ? body : {});',
        '    };', '}', '', 'module.exports = { httpError, router };');
}

function viewJs(x) {
    // The scanner wants a page file for every module. Without a page of its own the module gets a one-line page that says so.
    if (!x.frontend) return lines("(function () {", "  'use strict';", "  window.vsaCore.registerModule({ id: '" + x.id + "', render(container, api) { container.appendChild(api.el('p', 'hint', 'This module has no page of its own.')); } });", '})();');
    const out = ["(function () {", "  'use strict';", '  // The page runs in a sandboxed frame: it can only talk to its own server.js through api.get / api.post. Write text with textContent, never HTML.',
        '  window.vsaCore.registerModule({', "    id: '" + x.id + "',", '    render(container, api) {',
        "      const p = api.el('p', 'hint', '');", '      container.appendChild(p);',
        "      api.get('state').then((s) => { p.textContent = s.message + (s.counter !== undefined ? ' (counter ' + s.counter + ')' : ''); }).catch((e) => { p.textContent = e.message; });"];
    if (x.storage) out.push("      const b = api.el('button', '', 'Count'); container.appendChild(b);", "      b.addEventListener('click', () => api.post('bump', {}).then((r) => { p.textContent = 'counter ' + r.counter; }).catch((e) => { p.textContent = e.message; }));");
    out.push('    }', '  });', '})();');
    return out.join('\n') + '\n';
}

function testJs(x) {
    return lines(
        "'use strict';", '// Plain test script: node test/module.test.js   (it uses only Node\'s assert; nothing is installed and no real account or secret is used).',
        'const assert = require(' + Q + 'assert' + Q + ');', "const fs = require('fs');", "const os = require('os');", "const path = require('path');", '',
        "const root = path.join(__dirname, '..');", "const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');",
        "const manifest = JSON.parse(read('module.json'));", "const permissions = JSON.parse(read('permissions.json'));", "const privacy = JSON.parse(read('privacy.json'));", '',
        'let failed = 0;', 'const results = [];',
        "async function run(name, fn) { try { await fn(); results.push('PASS  ' + name); } catch (err) { failed += 1; results.push('FAIL  ' + name + ': ' + err.message); } }", '',
        "// ---- contract: what the files say about each other ----",
        "run('manifest and permissions.json ask for the same capabilities', () => { assert.deepStrictEqual([...manifest.needs].sort(), [...permissions.needs].sort()); });",
        "run('manifest has the published fields', () => { for (const k of ['id', 'title', 'version', 'author', 'description', 'license', 'sdk', 'core']) assert.ok(manifest[k] !== undefined, k); });",
        "run('privacy.json says what is stored and for how long', () => { assert.strictEqual(typeof privacy.retention, 'string'); assert.strictEqual(privacy.storesLocally, Boolean(manifest.sandbox && manifest.sandbox.data)); assert.strictEqual(privacy.telemetry, false); });",
        "run('network hosts in permissions.json equal the manifest', () => { assert.deepStrictEqual((permissions.network && permissions.network.hosts) || [], (manifest.network && manifest.network.hosts) || []); });", '',
        '// ---- security contract (a text check on your own files; it is not a proof of safety) ----',
        "const bad = [['process', '.env'], ['child', '_process'], ['ev', 'al('], ['new ', 'Function'], ['inner', 'HTML =']].map((p) => p.join(''));",
        "const files = ['server.js', 'sdk-lite.js', manifest.view];",
        "run('no environment, no child process, no dynamic code, no HTML writes', () => { for (const f of files) for (const w of bad) assert.ok(!read(f).includes(w), f + ' contains ' + w); });",
        "run('only Node modules a module may use are required', () => { const ok = new Set(['fs', 'path', 'crypto', 'os', 'util', 'url', 'events', 'assert', 'buffer', 'zlib']); for (const f of ['server.js', 'sdk-lite.js']) for (const m of read(f).matchAll(/require\\('([^']+)'\\)/g)) assert.ok(m[1].startsWith('./') || ok.has(m[1]), f + ' requires ' + m[1]); });", '',
        '// ---- behaviour against invented capabilities ----',
        "const fakeFarm = { list: async () => [{ accountId: 'aaaaaaaaaaaaaaaa', label: 'Account 1', status: 'online', enabled: true }] };",
        "const fakeStatus = { list: async () => [{ accountId: 'aaaaaaaaaaaaaaaa', label: 'Account 1', status: 'online' }] };",
        "const fakeStats = { summary: async () => ({ days: [{ day: '2026-01-01', onlineMinutes: 60 }] }) };",
        'const fakes = { farmRead: fakeFarm, accountStatusRead: fakeStatus, statsRead: fakeStats };',
        "const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-mod-test-'));",
        "function make(withCaps) { const args = { options: {}, log: null, moduleData: manifest.sandbox && manifest.sandbox.data ? dataDir : null }; if (withCaps) for (const n of manifest.needs) if (fakes[n]) args[n] = fakes[n]; return require('../server').create(args); }",
        "run('state answers plain JSON with the capabilities granted', async () => { const out = await make(true).handle({ method: 'GET', route: 'state', body: {} }); assert.strictEqual(JSON.stringify(JSON.parse(JSON.stringify(out))), JSON.stringify(out)); });",
        "run('state still answers when no capability was granted', async () => { const out = await make(false).handle({ method: 'GET', route: 'state', body: {} }); assert.strictEqual(typeof out, 'object'); });",
        "run('an unknown route is 404 and a wrong method is 405', async () => { const m = make(false); await assert.rejects(m.handle({ method: 'GET', route: 'nope', body: {} }), (e) => e.status === 404); await assert.rejects(m.handle({ method: 'DELETE', route: 'state', body: {} }), (e) => e.status === 405); await assert.rejects(m.handle({ method: 'GET', route: '__proto__', body: {} }), (e) => e.status === 404); });", '',
        "setImmediate(() => setTimeout(() => { fs.rmSync(dataDir, { recursive: true, force: true }); console.log(results.join('\\n')); console.log(failed ? failed + ' FAILED' : 'all passed (these are your own checks, not a security proof)'); process.exit(failed ? 1 : 0); }, 50));");
}

function readme(x) {
    const caps = x.needs.length ? x.needs.map((n) => '- `' + n + '`: ' + sdk.CAPABILITIES[n].about).join('\n') : 'None. The module cannot read any account, statistic or file.';
    return lines('# ' + x.title, '', x.description, '', '- Version: ' + x.version, '- License: ' + x.license, '- Author: ' + x.author, '- Works with Core: ' + x.coreMin + (x.coreMax ? ' to ' + x.coreMax : ' or newer') + ' (module SDK ' + sdk.MODULE_API + ')', '',
        '## Permissions', '', caps, '', '## Data', '', x.storage ? 'Stores a small file in the module data folder. Retention: ' + x.retention + ' See `privacy.json`.' : 'Stores nothing.', x.hosts.length ? '\nNetwork: ' + x.hosts.join(', ') + ' (through the Network Broker only). ' + x.reason : '\nNo network.', '',
        '## Install', '', '```', 'node test/module.test.js                       # your own checks, no Core needed', 'vsa-idle module-kit check . --run            # scan + run against invented accounts', 'vsa-idle module pack . ../' + x.id + '-' + x.version + '.zip   # a package with a digest', 'vsa-idle module verify-pack ../' + x.id + '-' + x.version + '.zip --extract ../check', 'vsa-idle module add ../check', '```', '',
        'The module may not bring packages: there is no `node_modules`, so no lock file is needed. A scan is not a proof that a module is safe; read the code and the permissions before you install it.');
}

function files(x) {
    const f = {
        'module.json': j(manifestOf(x)), 'server.js': serverJs(x), 'sdk-lite.js': sdkLite(), 'README.md': readme(x),
        'LICENSE': LICENSE_TEXT[x.license] ? LICENSE_TEXT[x.license](x.year, x.author) : 'License: ' + x.license + '\n\nSPDX-License-Identifier: ' + x.license + '\n\nThis module is released under the license named above. Put the full text of that license here before you publish the module.\n',
        'privacy.json': j({ schema: 1, module: x.id, version: x.version, collects: x.needs.length ? x.needs.map((n) => ({ via: n, what: sdk.CAPABILITIES[n].about })) : [], storesLocally: x.storage, files: x.storage ? (x.files.length ? x.files : ['state.json']) : [], retention: x.storage ? x.retention : 'nothing is stored', export: x.storage ? 'route "export" returns the stored data as JSON' : 'nothing to export', deletion: x.storage ? 'route "wipe" deletes the stored file; removing the module with --purge deletes its data folder' : 'nothing to delete', network: x.hosts, sendsData: false, telemetry: false }),
        'permissions.json': j({ schema: 1, sdk: sdk.MODULE_API, needs: x.needs, why: Object.fromEntries(x.needs.map((n) => [n, sdk.CAPABILITIES[n].about])), network: { hosts: x.hosts, endpoints: x.endpoints, reason: x.reason }, sandbox: { read: [], write: [], data: x.storage } }),
        'package.json': j({ name: x.id, version: x.version, private: true, license: x.license, description: x.description, scripts: { test: 'node test/module.test.js' } }),
        'CHANGELOG.md': lines('# Changelog', '', '## ' + x.version, '', '- First version.'),
        'SECURITY.md': lines('# Security', '', 'To report a vulnerability in ' + x.title + ', write privately to the author (' + x.author + ') with the version and what you saw. Do not post secrets or real account data in an issue.', '', 'This module cannot read tokens, sessions or Guard secrets: Core does not hand them out. A scan or a test result is not a promise that the module is safe.'),
        'test/module.test.js': testJs(x)
    };
    f['view.js'] = viewJs(x);
    return f;
}

// o: see normalize. -> { files: [names], warnings }. Throws Error with all problems when the options cannot be written or the folder is used.
function createProject(dir, o) {
    const x = normalize(o);
    const problems = check(x);
    if (problems.length) throw new Error(problems.join('\n'));
    const target = path.resolve(dir);
    if (fs.existsSync(target) && fs.readdirSync(target).length) throw new Error('The folder is not empty: ' + target);
    const set = files(x);
    fs.mkdirSync(path.join(target, 'test'), { recursive: true });
    for (const [name, text] of Object.entries(set)) fs.writeFileSync(path.join(target, name), text, { mode: 0o644 });
    return { files: Object.keys(set), manifest: manifestOf(x), warnings: x.maintainer ? ['made with --maintainer: ' + (x.needs.filter((n) => !sdk.CAPABILITIES[n].community).join(', ') || 'no extra permission') + ' cannot be held by a module added from a folder'] : [] };
}

module.exports = { createProject, normalize, check, manifestOf };
