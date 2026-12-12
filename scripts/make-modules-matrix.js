/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
// Writes docs/NEW-MODULES-MATRIX.md (spec 26). The columns that come from the manifests (capabilities, hosts) are READ from each module.json, so
// they cannot drift; the other columns are written here by hand and a test (test/modules-matrix.test.js) keeps the file equal to this output, checks
// that every bundled module is listed and that every named test file exists.
//   node scripts/make-modules-matrix.js          write the file
//   node scripts/make-modules-matrix.js --check  exit 1 if the file differs
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'NEW-MODULES-MATRIX.md');

const LOC = (id) => '`<data folder>/modules/' + id + '/`';
const RET = (extra) => 'Until you delete it (export, then wipe, or `module remove ID --purge`). ' + extra;

// type: standalone | integrated | suite | core service. status: the state in docs/MASTER-IMPLEMENTATION-MATRIX.md; note: what is NOT there.
const META = {
    'farm-insights': { name: 'Farm Insights', type: 'standalone', spec: '23.1', src: 'farmRead; own history', scope: 'Per-account farm progress under neutral account ids; no logins', ret: RET('Bounded by the module\'s size limit (a few MB).'), test: 'mod-farm-insights', status: 'PARTIAL', note: 'synthetic fixtures; parser against the real farming page not verified here' },
    'stats-studio': { name: 'Stats Studio', type: 'standalone', spec: '23.2', src: 'statsRead', scope: 'Daily online and game minutes (1 to 90 days); goals and dashboards you define', ret: RET('Goals and dashboard layouts; the statistics stay in Core.'), test: 'mod-stats-studio', status: 'PARTIAL', note: 'view covers dashboards' },
    'account-diary': { name: 'Account Diary', type: 'standalone', spec: '23.3', src: 'accountStatusRead; your notes', scope: 'Notes you write per neutral account id', ret: RET('Notes are kept as long as you keep them.'), test: 'mod-account-diary', status: 'PARTIAL', note: 'panel view not extended; host-resource link not done' },
    'rotation-presets': { name: 'Rotation Presets', type: 'standalone', spec: '23.4 / 21.11', src: 'your presets; imported pack files (JSON, no code)', scope: 'Presets, assignments and packs (data only, hash checked)', ret: RET('Presets stay until removed.'), test: 'mod-rotation-presets', status: 'PARTIAL', note: 'time scheduling not done; packs carry a hash, not a signature' },
    'resource-history': { name: 'Resource History', type: 'standalone', spec: '23.5', src: 'resourceRead', scope: 'Memory, load and disk figures of this machine and the program', ret: RET('Bounded by the module\'s own size limits.'), test: 'mod-resource-history', status: 'PARTIAL', note: 'per-module metrics not done' },
    'steam-store-explorer': { name: 'Steam Store Explorer', type: 'standalone', spec: '23.6 / 22.9 / 22.19', src: 'Network Broker: store.search, store.details', scope: 'Public store data of games you look up; your wishlist import, collections, deal history', ret: RET('Cached store data expires (stale is shown as stale); history is bounded.'), test: 'mod-store-explorer', status: 'PARTIAL', note: 'Game Hub integration only by documents' },
    'steam-news-watch': { name: 'Steam News Watch', type: 'standalone', spec: '23.7 / 22.20', src: 'Network Broker: news.app', scope: 'Public news items of games you watch; reminders; calendar of confirmed items', ret: RET('Items and change history are bounded.'), test: 'mod-news-watch', status: 'PARTIAL', note: 'publishes steam.news.item.detected' },
    'card-market-watch': { name: 'Card Market Watch', type: 'standalone', spec: '23.8', src: 'Network Broker: market.priceoverview', scope: 'Public prices of the cards you watch, with currency and read time', ret: RET('Daily history is bounded.'), test: 'mod-card-market', status: 'PARTIAL', note: 'publishes market.price.threshold.crossed; no market operation exists' },
    'game-hub': { name: 'Game Hub (Universal Game Library)', type: 'suite', spec: '21.1 / 22.17', src: 'Network Broker: store.details, news.app; your lists', scope: 'Games by AppID, collections, play status (to play, to finish, to watch), CSV import and export', ret: RET('Cache expires; lists stay until you remove them.'), test: 'mod-game-hub', status: 'PARTIAL', note: 'the suite shows its own data; other modules are not required' },
    'farm-intelligence': { name: 'Farm Intelligence', type: 'suite', spec: '21.2', src: 'farmRead, accountStatusRead, resourceRead', scope: 'Readings over the farm and the host; no change to the farm', ret: RET('Bounded by the module\'s own size limits.'), test: 'mod-farm-intelligence', status: 'PARTIAL', note: '' },
    'badge-planner': { name: 'Badge Planner (with Booster Pack Planner)', type: 'standalone', spec: '21.3 / 22.4', src: 'your card counts and prices; no network', scope: 'Sets, cards, booster register, forecasts marked as forecasts', ret: RET('History is bounded.'), test: 'mod-badge-planner', status: 'PARTIAL', note: 'Card Market and Inventory Manager are not connected' },
    'rotation-intelligence': { name: 'Rotation Intelligence', type: 'suite', spec: '21.4', src: 'farmRead, resourceRead; presets', scope: 'Reads that explain a rotation; proposals, never applied by itself', ret: RET('Bounded by the module\'s own size limits.'), test: 'mod-rotation-intelligence', status: 'PARTIAL', note: '' },
    'inventory-manager': { name: 'Inventory Manager', type: 'standalone', spec: '22.1', src: 'import (validated); manual entries', scope: 'Items, quantities and notes you enter or import', ret: RET('Up to 5000 items.'), test: 'mod-inventory-manager', status: 'PARTIAL', note: 'no live inventory read exists' },
    'achievement-tracker': { name: 'Achievement Tracker', type: 'standalone', spec: '22.2', src: 'import; manual entries', scope: 'Achievement lists you import or type, with progress', ret: RET('Up to 200 games, 500 achievements each.'), test: 'mod-achievement-tracker', status: 'PARTIAL', note: 'no private data is read from Steam' },
    'deck-linux-explorer': { name: 'Steam Deck & Linux Explorer', type: 'standalone', spec: '22.3', src: 'Network Broker: store.details', scope: 'Compatibility fields of games you look up, each with its source and status', ret: RET('Cached answers expire.'), test: 'mod-deck-linux-explorer', status: 'PARTIAL', note: 'parser known only from synthetic fixtures (provenance: not verified)' },
    'workflow-studio': { name: 'Workflow Studio', type: 'standalone', spec: '22.5', src: 'your rules (a fixed list of conditions and actions)', scope: 'Declarative rules and simulation results', ret: RET('Up to 50 workflows.'), test: 'mod-workflow-studio', status: 'PARTIAL', note: 'simulation only: nothing is executed' },
    'hosting-advisor': { name: 'Hosting Advisor', type: 'standalone', spec: '22.6', src: 'farmRead, resourceRead', scope: 'Measurements of this machine and a recommendation built from them', ret: RET('Bounded by the module\'s own size limits.'), test: 'mod-hosting-advisor', status: 'PARTIAL', note: 'a recommendation, not a guarantee' },
    'integration-bridge': { name: 'Local Integration Bridge', type: 'standalone', spec: '22.7', src: 'your integration definitions', scope: 'Integrations, signed message bodies, replay guard', ret: RET('Up to 20 integrations, 500 nonces, 200 history rows.'), test: 'mod-integration-bridge', status: 'PARTIAL', note: 'signs and verifies; delivers nothing (no destination broker in Core)' },
    'fleet-manager': { name: 'Fleet Manager', type: 'standalone', spec: '22.8', src: 'your manual register', scope: 'Devices you list, per-device key you can revoke', ret: RET('Up to 30 devices.'), test: 'mod-fleet-manager', status: 'PARTIAL', note: 'manual register: no pairing channel, no remote control' },
    'workshop-watch': { name: 'Workshop Watch', type: 'standalone', spec: '22.10', src: 'your entries (metadata only)', scope: 'Item ids, titles and observed numbers you type or import', ret: RET('Up to 100 items, 60 observations each.'), test: 'mod-workshop-watch', status: 'PARTIAL', note: 'local only: nothing is fetched, downloaded or run' },
    'game-save-manager': { name: 'Game Save Manager', type: 'standalone', spec: '22.11', src: 'fileRead (folders you shared)', scope: 'Snapshots of save folders you chose, optionally sealed with a passphrase', ret: RET('Snapshots stay until you delete them.'), test: 'mod-game-save-manager', status: 'PARTIAL', note: 'restore writes only into the module\'s own folder, never into the game folder' },
    'dlc-tracker': { name: 'DLC & Ownership Tracker', type: 'standalone', spec: '22.12', src: 'import; manual entries', scope: 'Games and DLC you own or want, with the source of each entry', ret: RET('Up to 5000 entries.'), test: 'mod-dlc-tracker', status: 'PARTIAL', note: 'no data is shown as "not owned"; unknown stays unknown' },
    'review-pulse': { name: 'Review Pulse', type: 'standalone', spec: '22.13', src: 'Network Broker: store.reviews', scope: 'Public review counts and the newest public reviews of games you watch; author names are not kept', ret: RET('Snapshots and reviews are bounded.'), test: 'mod-review-pulse', status: 'PARTIAL', note: 'parser known only from synthetic fixtures (provenance: not verified)' },
    'game-storage-manager': { name: 'Game Storage Manager', type: 'standalone', spec: '22.14', src: 'fileRead, resourceRead', scope: 'Sizes of folders you shared; no file is named if it looks like a key or token', ret: RET('Scan history is bounded.'), test: 'mod-game-storage-manager', status: 'PARTIAL', note: 'read only: it has no delete function' },
    'community-game-db': { name: 'Community Game Database', type: 'standalone', spec: '22.15', src: 'dataset files you import', scope: 'Entries with source, status, date and license; datasets can carry an Ed25519 signature', ret: RET('Up to 10 datasets.'), test: 'mod-community-game-db', status: 'PARTIAL', note: 'you add the public keys yourself; there is no moderation service and no catalog' },
    'reports-studio': { name: 'Shareable Reports Studio', type: 'standalone', spec: '22.16', src: 'text or CSV you paste', scope: 'A redacted preview; nothing is uploaded', ret: RET('Reports are text you copy; only your drafts are kept.'), test: 'mod-reports-studio', status: 'PARTIAL', note: 'no upload and no PDF' },
    'knowledge-base': { name: 'Personal Knowledge Base', type: 'standalone', spec: '22.18', src: 'your notes', scope: 'Notes, checklists, links, tags; private by default', ret: RET('Optional retention in days (30 to 3650).'), test: 'mod-knowledge-base', status: 'PARTIAL', note: 'the passphrase is never stored and cannot be recovered' }
};

// spec 26 "special requirements": what the spec asks and what holds, per module
const SPECIAL = {
    'inventory-manager': ['no tokens/guard; no transactions; validated import', 'needs list is empty; there is no function that trades; import is validated'],
    'achievement-tracker': ['does not unlock achievements; private data only by explicit access or import', 'no capability, no network; entries come from your import'],
    'deck-linux-explorer': ['sources and statuses are explicit; community data is not an official certification', 'each field carries source and status; provenance is "not verified" until a real parser run'],
    'badge-planner': ['forecasts are marked; no market operations', 'forecast fields are labelled; the module has no network and no capability'],
    'workflow-studio': ['declarative DSL, not code; sandbox; operation limit; dry-run; approval of sensitive actions', 'fixed condition and action lists with limits; everything is a dry run, so no approval is needed because nothing runs'],
    'hosting-advisor': ['recommendations from measurements, not guarantees', 'every recommendation names its measurement and says it is not a guarantee'],
    'integration-bridge': ['off by default; narrow tokens; HMAC and replay protection; no secrets in payloads', 'a bundled module is off until `module enable`; integrations are off until you turn them on; payloads are built from a fixed field list; replay guard keeps nonces; nothing is delivered'],
    'fleet-manager': ['manual pairing; no central relay; read-only default; a device can be revoked', 'a manual register with a revocable per-device key; there is no relay and no remote action'],
    'steam-store-explorer': ['Wishlist Watch: local or imported lists; no bypass of Steam privacy', 'the wishlist is imported by you; the module reads only public store data'],
    'workshop-watch': ['metadata only; nothing downloaded or run', 'the module has no network and no capability'],
    'game-save-manager': ['chosen folders; safe file broker; dry-run; snapshot before restore; symlink protection', 'reads only through the File Access Broker (symlink and path protection in Core); restore goes only to the module\'s own folder, so there is no change to the game folder to preview or back up'],
    'dlc-tracker': ['missing data does not mean "not owned"; import and manual entries', 'unknown stays unknown; entries carry their source'],
    'review-pulse': ['opinion analysis is a heuristic; no publishing of reviews', 'the notice is a rule on counts and says so; the module cannot write anything to Steam'],
    'game-storage-manager': ['read-only by default; no automatic deletion', 'there is no delete, move or change function at all'],
    'community-game-db': ['provenance, licenses, signed dataset versions, moderation of changes', 'provenance and license per entry; Ed25519 signature checked against keys you add; moderation of changes is not implemented'],
    'reports-studio': ['preview, redaction, secret scan, no auto-upload', 'redaction by field name and value, a preview you confirm, nothing is uploaded'],
    'game-hub': ['Gaming Collections: local lists and export, no secrets', 'lists stay local; CSV and JSON export; the module holds no secret'],
    'knowledge-base': ['local notes, optional encryption, controlled retention', 'local only; optional scrypt + AES-256-GCM sealing; optional retention in days; text that looks like a secret is refused'],
    'steam-news-watch': ['Event Calendar: confirmed events only; source status', 'the calendar lists items found in the public news feed with their source and read time'],
    'card-market-watch': ['Deal Watch style data: source, currency, region, read time; no invented history', 'each reading carries currency and read time; history is only what was read'],
    'rotation-presets': ['Community Preset Packs: data, not code; hash/signature, diff, validation', 'packs are JSON and validated; a hash is checked; a signature is NOT implemented'],
    'farm-insights': ['Rep4Rep Insights extends the existing engine and is read-only by default', 'Rep4Rep Insights lives in Core (`r4r insights`), not here'],
    'resource-history': ['Module Observatory: process data through a broker, no broad system rights for a module', 'figures come through the resourceRead broker (numbers only, no process list)']
};

function manifests() {
    const out = {};
    for (const id of Object.keys(META)) out[id] = JSON.parse(fs.readFileSync(path.join(ROOT, 'modules', id, 'module.json'), 'utf8'));
    return out;
}

function render() {
    const mf = manifests();
    const cell = (s) => String(s).replace(/\|/g, '/').replace(/\n/g, ' ');
    const lines = [];
    lines.push('# New modules: acceptance matrix (spec 26)', '', 'Generated by `node scripts/make-modules-matrix.js` from the module manifests and `scripts/make-modules-matrix.js` (a test fails if this file differs). Capabilities and hosts are read from each `module.json`. **Status** is the state in `docs/MASTER-IMPLEMENTATION-MATRIX.md`; PARTIAL means it works and has tests, with the gap named in the last table. Nothing here has been tested against a live Steam account; fixtures are synthetic. Not a security claim.', '');
    lines.push('| ID | Name | Type | Data sources | Capabilities | Network hosts | Data scope | Data location | Retention | Tests | Status |', '|---|---|---|---|---|---|---|---|---|---|---|');
    for (const id of Object.keys(META)) {
        const m = META[id]; const j = mf[id];
        const caps = (j.needs || []).join(', ') || 'none';
        const hosts = (j.network && j.network.hosts && j.network.hosts.length) ? j.network.hosts.join(', ') : 'none';
        lines.push('| `' + id + '` | ' + cell(m.name) + ' | ' + m.type + ' | ' + cell(m.src) + ' | ' + caps + ' | ' + hosts + ' | ' + cell(m.scope) + ' | ' + LOC(id) + ' | ' + cell(m.ret) + ' | `test/' + m.test + '.test.js` | ' + m.status + ' |');
    }
    lines.push('', '## Special requirements of spec 26, one by one', '', '| Module | The spec asks | What holds in this version |', '|---|---|---|');
    for (const id of Object.keys(SPECIAL)) lines.push('| `' + id + '` | ' + cell(SPECIAL[id][0]) + ' | ' + cell(SPECIAL[id][1]) + ' |');
    lines.push('', '## What is not there (per module)', '', '| Module | Gap |', '|---|---|');
    for (const id of Object.keys(META)) if (META[id].note) lines.push('| `' + id + '` | ' + cell(META[id].note) + ' |');
    lines.push('', 'Not covered by any row above: Notification Center, Module Observatory, Account Security Monitor, Rep4Rep Insights, Shared Intelligence and Community Preset Packs are Core services or CLI features; see `docs/MASTER-IMPLEMENTATION-MATRIX.md` (21.5 to 21.11).', '');
    return lines.join('\n');
}

if (require.main === module) {
    const text = render();
    if (process.argv.includes('--check')) { const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''; if (cur !== text) { console.error('docs/NEW-MODULES-MATRIX.md differs from the generator output'); process.exit(1); } console.log('docs/NEW-MODULES-MATRIX.md is up to date'); }
    else { fs.writeFileSync(OUT, text); console.log('Wrote ' + path.relative(ROOT, OUT)); }
}
module.exports = { render, META, SPECIAL, OUT };
