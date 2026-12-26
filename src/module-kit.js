/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Offline Developer Kit (spec 12.57): make and check a module on this machine with no real account, no Steam and none of your secrets.
//   scaffold  a small module with a manifest, a server file, a view file (written with textContent only)
//   fictionalCore  read-only capabilities (farmRead, statsRead, accountStatusRead) that answer from invented accounts; a network mock that
//                  answers only from fixtures you give it
//   check     manifest scan (as a module you add yourself, with the same rules as an install), conflict check against the shipped modules, and
//             with run:true your module's code is loaded and exercised against the fictional core.
// WHAT THIS IS NOT: run:true executes YOUR module code in THIS process, not in the system sandbox, so it shows that your code works against the
// contract and answers in plain JSON; it says nothing about sandbox behaviour or escapes. Those tests are in Core's own test suite and in
// `vsa-idle sandbox check` and are reported as NOT RUN here. A scan is not a proof of safety.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { MODULE_ID_RE } = require('./web/module-frame');
const { scanModule } = require('./module-scan');
const conflicts = require('./module-conflicts');
const ipc = require('./ipc-protocol');

const A = (n) => String(n).repeat(16).slice(0, 16);

// An invented event bus: publish keeps the declared fields, recent returns them; nothing leaves the process.
function fictionalEvents(now) {
    const list = []; let n = 0;
    return {
        publish: async (type, data) => { if (!MODULE_EVENTS.includes(type)) throw Object.assign(new Error('A module may publish only: ' + MODULE_EVENTS.join(', ') + '.'), { status: 403 }); n += 1; const e = { eventId: 'fiction-' + n, type, occurredAt: new Date(now()).toISOString(), source: 'your-module', data: data && typeof data === 'object' ? data : {} }; list.push(e); return { eventId: e.eventId }; },
        recent: async ({ type = null, limit = 20 } = {}) => list.filter((e) => type === null || e.type === type).slice(-limit)
    };
}
const MODULE_EVENTS = ['steam.game.metadata.updated', 'steam.news.item.detected', 'market.price.threshold.crossed'];

function fictionalCore({ now = () => 1_800_000_000_000, fixtures = {} } = {}) {
    const accounts = [
        { accountId: A('a'), label: 'Account 1', status: 'online', mode: 'farming', enabled: true, dropsLeft: 7, games: [{ appid: 440, dropsRemaining: 3, hours: 12.5, playing: true }, { appid: 570, dropsRemaining: 4, hours: 3, playing: false }] },
        { accountId: A('b'), label: 'Account 2', status: 'reconnecting', mode: null, enabled: false, dropsLeft: null, games: [] },
        { accountId: A('c'), label: 'Account 3', status: 'needs-login', mode: null, enabled: false, dropsLeft: 0, games: [] }
    ];
    return {
        accounts,
        capabilities: {
            accountStatusRead: { list: async () => accounts.map((a) => ({ accountId: a.accountId, label: a.label, status: a.status, observedAt: new Date(now()).toISOString() })) },
            farmRead: { list: async () => accounts.map((a) => ({ accountId: a.accountId, label: a.label, enabled: a.enabled, mode: a.mode, checkedAt: a.enabled ? now() - 60000 : null, error: null, dropsLeft: a.dropsLeft, games: a.games })) },
            statsRead: { summary: async ({ days = 14 } = {}) => {
                if (!Number.isInteger(days) || days < 1 || days > 90) throw Object.assign(new Error('"days" must be a whole number from 1 to 90.'), { status: 400 });
                return { days: Array.from({ length: days }, (_, i) => ({ day: new Date(now() - (days - 1 - i) * 86400000).toISOString().slice(0, 10), onlineMinutes: 600, gameMinutes: 480, measured: true })), accounts: accounts.map((a) => ({ account: a.label, onlineMinutes: [600, 120, 0][accounts.indexOf(a)] })) };
            } },
            resourceRead: { profile: async () => ({ name: 'balanced' }), snapshot: async () => ({ memory: { usedPct: 41 }, load: { one: 0.3 }, disk: { usedPct: 55 }, measured: true }) },
            gameMetadata: { get: async (appId) => (appId === 440 ? { appid: 440, name: 'Fictional Game', ownedByAccounts: 2 } : null), search: async () => [{ appid: 440, name: 'Fictional Game', ownedByAccounts: 2 }], status: async (appId) => ({ appid: appId, known: appId === 440, hasName: appId === 440, ownedByAccounts: appId === 440 ? 2 : 0, status: 'partial', ageSeconds: 0 }) },
            events: fictionalEvents(now),
            network: { request: async (endpoint) => { if (Object.prototype.hasOwnProperty.call(fixtures, endpoint)) return fixtures[endpoint]; throw Object.assign(new Error('The kit has no fixture for "' + String(endpoint).slice(0, 40) + '"; give one with --fixture or the fixtures option.'), { status: 503 }); }, blockedUntil: () => 0 }
        }
    };
}

const TEMPLATE_SERVER = `'use strict';
// A starting point. The module asks for one read-only capability (accountStatusRead); it cannot change anything.
function create({ options = {}, log = null, moduleData = null, accountStatusRead = null } = {}) {
    async function handle({ method, route }) {
        if (route === 'state' && method === 'GET') {
            const list = accountStatusRead ? await accountStatusRead.list() : [];
            return { accounts: list.length, problems: list.filter((a) => a.status !== 'online').length };
        }
        throw Object.assign(new Error('Unknown route.'), { status: 404 });
    }
    function stop() {}
    return { handle, stop };
}
module.exports = { create };
`;
const TEMPLATE_VIEW = `(function () {
  'use strict';
  window.vsaCore.registerModule({
    id: '__ID__',
    render(container, api) {
      const p = api.el('p', 'hint', '');
      container.appendChild(p);
      api.post('state', {}).then((s) => { p.textContent = s.accounts + ' account(s), ' + s.problems + ' with a problem'; }).catch((e) => { p.textContent = e.message; });
    }
  });
})();
`;

// -> the files written. Refuses a bad id or a folder that is not empty.
function scaffold(dir, id) {
    if (!MODULE_ID_RE.test(String(id))) throw new Error('The id must be 2 to 24 characters: lower-case letters, digits and "-", starting with a letter.');
    const target = path.resolve(dir);
    if (fs.existsSync(target) && fs.readdirSync(target).length) throw new Error('The folder is not empty: ' + target);
    fs.mkdirSync(target, { recursive: true });
    const manifest = { id, title: id, version: '0.1.0', author: 'you', entry: 'server.js', view: 'view.js', needs: ['accountStatusRead'], sandbox: { read: [], write: [], data: true } };
    const files = { 'module.json': JSON.stringify(manifest, null, 2) + '\n', 'server.js': TEMPLATE_SERVER, 'view.js': TEMPLATE_VIEW.replace('__ID__', id) };
    for (const [n, text] of Object.entries(files)) fs.writeFileSync(path.join(target, n), text, { mode: 0o644 });
    return Object.keys(files);
}

const step = (name, status, detail) => ({ name, status, detail });

// -> { steps: [{ name, status: 'PASS'|'FAIL'|'NOT RUN'|'WARN', detail }], ok }
async function check(folder, { run = false, shippedDir = null, fixtures = {}, timeoutMs = 3000, maintainer = false } = {}) {
    const steps = [];
    let manifest = null;
    try { manifest = JSON.parse(fs.readFileSync(path.join(folder, 'module.json'), 'utf8')); } catch (err) { return { ok: false, steps: [step('manifest', 'FAIL', 'module.json cannot be read as JSON')] }; }
    if (!MODULE_ID_RE.test(String(manifest.id))) steps.push(step('manifest id', 'FAIL', 'the id is not valid'));
    const report = scanModule(folder, { trust: maintainer ? 'bundled' : 'none' });
    const blocks = (report.findings || []).filter((f) => f.level === 'block');
    const warns = (report.findings || []).filter((f) => f.level === 'warn');
    steps.push(step(maintainer ? 'scan as a module that ships with Core (--maintainer)' : 'scan as a module you add yourself', blocks.length ? 'FAIL' : warns.length ? 'WARN' : 'PASS', report.verdict + (blocks.length ? '; ' + blocks.slice(0, 3).map((f) => f.message).join('; ') : '') + (warns.length ? '; ' + warns.length + ' warning(s)' : '') + '. A scan is not a proof of safety.'));
    let others = [];
    if (shippedDir) { try { others = fs.readdirSync(shippedDir).filter((n) => path.resolve(shippedDir, n) !== path.resolve(folder)).map((n) => { try { return JSON.parse(fs.readFileSync(path.join(shippedDir, n, 'module.json'), 'utf8')); } catch (e) { return null; } }).filter(Boolean); } catch (err) { others = []; } }
    const found = conflicts.detect([manifest, ...others]).filter((f) => f.modules.includes(manifest.id));
    steps.push(step('conflicts with the shipped modules', found.some((f) => f.level === 'block') ? 'FAIL' : found.length ? 'WARN' : 'PASS', found.length ? found.map((f) => f.code).join(', ') : 'none found in the manifests'));
    if (!run) steps.push(step('run against the fictional core', 'NOT RUN', 'add --run: this loads YOUR module code in this process'));
    else if (blocks.length) steps.push(step('run against the fictional core', 'NOT RUN', 'the scan blocks this module; fix that first'));
    else {
        const data = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-kit-'));
        let inst = null;
        try {
            const mod = require(path.resolve(folder, manifest.entry || 'server.js'));
            if (typeof mod.create !== 'function') throw new Error('the entry file must export create()');
            const core = fictionalCore({ fixtures });
            const args = { options: {}, log: { info() {}, warn() {} }, moduleData: manifest.sandbox && manifest.sandbox.data ? data : null, deps: { setInterval: () => ({ unref() {} }), setTimeout: () => ({ unref() {} }) } };
            for (const n of manifest.needs || []) if (core.capabilities[n]) args[n] = core.capabilities[n];
            inst = mod.create(args);
            if (!inst || typeof inst.handle !== 'function') throw new Error('create() must return an object with handle()');
            const out = await Promise.race([inst.handle({ method: 'GET', route: 'state', body: {} }), new Promise((_, rej) => setTimeout(() => rej(new Error('no answer within ' + timeoutMs + ' ms')), timeoutMs))]);
            const bad = ipc.checkJson(out === undefined ? null : out);
            steps.push(step('run against the fictional core', bad ? 'FAIL' : 'PASS', bad ? 'the answer is not plain JSON within the limits: ' + bad : 'GET state answered with plain JSON (' + JSON.stringify(out === undefined ? null : out).length + ' bytes)'));
        } catch (err) {
            steps.push(step('run against the fictional core', 'FAIL', String(err && err.message ? err.message : err).slice(0, 200)));
        } finally {
            try { if (inst && typeof inst.stop === 'function') inst.stop(); } catch (err) { /* ignore */ }
            fs.rmSync(data, { recursive: true, force: true });
        }
    }
    steps.push(step('escape tests in the system sandbox', 'NOT RUN', 'not part of the kit: see `vsa-idle sandbox check` and Core\'s own tests (module-host, sandbox-provider)'));
    return { ok: !steps.some((s) => s.status === 'FAIL'), steps };
}

module.exports = { fictionalCore, scaffold, check };
