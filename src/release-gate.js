/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Public release gate (spec 34, 36, 37, 38, 39). It answers one question from evidence in the folder: how far may this version be released?
//
// What it can prove: that files, commands, tests and statements exist and say what they should (static checks, the same on every machine).
// What it cannot prove, and says so: that anything was run on a clean Windows, macOS or Linux system, that a person other than the author
// followed the guides, that anyone independent reviewed the security boundaries, that releases are signed. Those items are NOT RUN, NOT VERIFIED or
// FAIL, never PASS. Nothing is summed into a score (spec 34.7).
//
// Statuses: PASS (done and shown by evidence here) | FAIL (a problem, or the thing does not exist) | NOT RUN (a test nobody has run) |
//           NOT VERIFIED (no evidence either way) | WAIVED (the maintainer accepted it in release-waivers.json with reason, scope and an expiry date).
// Priority P0 = a failing P0 item forbids the verdict "Stable"; P1 = a limitation to state.

const fs = require('fs');
const path = require('path');

const STATUSES = Object.freeze(['PASS', 'FAIL', 'NOT RUN', 'NOT VERIFIED', 'WAIVED']);
const AREAS = Object.freeze(['source', 'installer', 'documentation', 'modules', 'stable']);
const AREA_TITLE = Object.freeze({ source: 'Public source readiness', installer: 'Installer readiness', documentation: 'Documentation readiness', modules: 'Module ecosystem readiness', stable: 'Stable 1.0 readiness' });
const CHANNELS = Object.freeze(['NOT READY', 'READY FOR PUBLIC ALPHA', 'READY FOR PUBLIC BETA', 'READY FOR RELEASE CANDIDATE', 'READY FOR STABLE 1.0']);

function context(root) {
    const exists = (p) => fs.existsSync(path.join(root, p));
    const read = (p) => { try { return fs.readFileSync(path.join(root, p), 'utf8'); } catch (e) { return ''; } };
    const json = (p) => { try { return JSON.parse(read(p)); } catch (e) { return null; } };
    const pkg = json('package.json') || {};
    return { root, exists, read, json, pkg, bin: read('bin/vsa-idle.js') };
}
const pass = (evidence) => ({ status: 'PASS', evidence });
const fail = (evidence) => ({ status: 'FAIL', evidence });
const notRun = (evidence) => ({ status: 'NOT RUN', evidence });
const notVerified = (evidence) => ({ status: 'NOT VERIFIED', evidence });
const files = (...list) => (ctx) => { const missing = list.filter((f) => !ctx.exists(f)); return missing.length ? fail('missing: ' + missing.join(', ')) : pass(list.join(', ')); };
const hasCommand = (name) => (ctx) => (ctx.bin.includes("case '" + name + "'") ? pass('command `vsa-idle ' + name + '`') : fail('no command ' + name));

// Each item: id, area, p0, spec, title, check(ctx) -> { status, evidence }. The list is the checklist; the order is the report order.
function items() {
    const L = [];
    const add = (id, area, p0, spec, title, check) => L.push({ id, area, p0, spec, title, check });

    // ---- public source (spec 34, alpha conditions; 34.6)
    add('SRC-LICENSE', 'source', true, '34 / 34.6', 'A licence chosen by the owner is in the repository', (ctx) => (/^MIT License/.test(ctx.read('LICENSE')) && ctx.pkg.license === 'MIT' ? pass('LICENSE (MIT) and package.json "license" agree; the owner chose it') : fail('LICENSE and package.json do not agree')));
    add('SRC-NOTICES', 'source', false, '34.6', 'Third-party notices can be produced from the lockfile', (ctx) => (ctx.bin.includes("'notices'") || ctx.bin.includes('supply') ? pass('`vsa-idle supply notices` builds them from package-lock.json') : fail('no notices command')));
    add('SRC-LOCK', 'source', true, '34.2', 'package-lock.json is for this version', (ctx) => { const l = ctx.json('package-lock.json'); return l && l.version === ctx.pkg.version ? pass('lockfile version ' + l.version) : fail('lockfile version ' + (l && l.version) + ' differs from package.json ' + ctx.pkg.version); });
    add('SRC-README-STATUS', 'source', true, '34', 'README states the status and the known limitations', (ctx) => { const r = ctx.read('README.md'); return /## Status: v[\d.]+ \(early\)/.test(r) && /What it does not do yet/.test(r) && /has been verified against the live Steam network/i.test(r) ? pass('README: status, "What it does not do yet", and the statement about live Steam') : fail('README lacks the status or limitations block'); });
    add('SRC-NO-OVERCLAIM', 'source', true, '34 / 34.2', 'No document claims what no report supports ("audited", "independently reviewed", "unhackable")', (ctx) => {
        const bad = []; const scan = ['README.md', 'SECURITY.md'].concat(['docs/INSTALLATION', 'docs'].flatMap((d) => (fs.existsSync(path.join(ctx.root, d)) ? fs.readdirSync(path.join(ctx.root, d)).filter((f) => f.endsWith('.md')).map((f) => d + '/' + f) : [])));
        for (const f of new Set(scan)) { if (/PUBLIC-READINESS-REPORT|RELEASE-CHECKLIST/.test(f)) continue; // they quote the phrases they forbid
         const t = ctx.read(f).split('\n'); t.forEach((line, i) => { if (/\b(unhackable|bulletproof|100% safe|military[- ]grade|fully audited)\b/i.test(line)) bad.push(f + ':' + (i + 1)); if (/\bindependently (audited|reviewed)\b/i.test(line) && !/\b(no|not|never|without|nothing|unless|until|is there|if there is)\b/i.test(line)) bad.push(f + ':' + (i + 1)); }); }
        return bad.length ? fail(bad.slice(0, 5).join(', ')) : pass('no overclaiming phrase in README, SECURITY and docs/*.md');
    });
    add('SRC-SECURITY', 'source', true, '34 / 34.6', 'A private way to report a vulnerability and disclosure rules', (ctx) => (/private vulnerability reporting/i.test(ctx.read('SECURITY.md')) ? pass('SECURITY.md names GitHub private reporting') : fail('SECURITY.md has no private channel')));
    add('SRC-SECRETS-IGNORED', 'source', true, '34', 'Runtime and secret files are ignored by git and refused by CI', (ctx) => (/tokens\.json/.test(ctx.read('.gitignore')) && /tokens\\\.json/.test(ctx.read('.github/workflows/ci.yml')) ? pass('.gitignore and the CI step name tokens.json, config.json, web-token and others') : fail('.gitignore or CI step missing')));
    add('SRC-SECRET-TOOL', 'source', false, '34.2', 'A secret scanner for the data folder exists (`vsa-idle scan-secrets`)', hasCommand('scan-secrets'));
    add('SRC-SECRETS-HISTORY', 'source', true, '34 / 34.2', 'No secret, private data or real token in the repository files or in its git history', () => notVerified('not checked: this build has no git history, and `scan-secrets` is made for the data folder (on the source tree it reports about a hundred made-up values in tests and documents). Run a history scanner such as gitleaks or trufflehog on the full repository, then record it in release-attestations.json'));
    add('SRC-CONTRIB', 'source', false, '34.6', 'CONTRIBUTING, CODE_OF_CONDUCT, GOVERNANCE and issue / PR templates exist', (ctx) => {
        const need = ['CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'docs/GOVERNANCE.md', '.github/pull_request_template.md', '.github/ISSUE_TEMPLATE/bug_report.md', '.github/ISSUE_TEMPLATE/feature_request.md', '.github/ISSUE_TEMPLATE/rfc.md'];
        const miss = need.filter((f) => !ctx.exists(f)); return miss.length ? fail('missing: ' + miss.join(', ')) : pass('all present; the code of conduct is a DRAFT the maintainer has not adopted');
    });
    add('SRC-OWNER-DECISIONS', 'source', false, '34.6', 'Maintainer roles, review policy, release manager and hand-over are decided', (ctx) => (/OWNER DECISION/.test(ctx.read('docs/GOVERNANCE.md')) ? notVerified('docs/GOVERNANCE.md still lists OWNER DECISION items (second maintainer, DCO/CLA, code of conduct, removal of a maintainer)') : pass('no open decision listed')));
    add('SRC-ASSETS', 'source', false, '34.6', 'Every file and resource checked for copyright, licence and other people\'s marks', () => notVerified('no review of artwork, names and third-party text is recorded; dependency licences come from the lockfile only'));

    // ---- security gate (34.2) — belongs to stable, mostly human evidence
    add('SEC-THREAT', 'stable', true, '34.2', 'Threat model and data-flow documents are current', files('docs/THREAT-MODEL.md', 'docs/DATA-FLOW.md', 'data-flows.json', 'data-inventory.json'));
    add('SEC-TESTS', 'stable', true, '34.2', 'Tests for the Vault, panel sessions and authorisation, SSRF, DNS rebinding, IPC, sandbox, module frames and the Network Broker exist', (ctx) => {
        const need = ['test/vault.test.js', 'test/web-auth.test.js', 'test/web-hardening.test.js', 'test/network-broker.test.js', 'test/ipc-protocol.test.js', 'test/sandbox-provider.test.js', 'test/module-frame.test.js', 'test/module-host.test.js', 'test/capabilities-boundary.test.js', 'test/destination-broker.test.js'];
        const miss = need.filter((f) => !ctx.exists(f)); return miss.length ? notVerified('not found under the expected names: ' + miss.join(', ')) : pass('test files exist; their results are in `npm test`, not in this report');
    });
    add('SEC-EXCEPTIONS', 'stable', true, '34.2', 'Dependency audit gate, SBOM and an exceptions registry exist', files('scripts/audit-gate.js', 'audit-allowlist.json', 'security-exceptions.json'));
    add('SEC-SIGNING', 'stable', true, '34.2 / 35', 'Releases are signed, with provenance and TUF or equivalent', () => fail('no signature on any release; provenance is an unsigned JSON; BLOCKED until the owner decides on keys and metadata hosting (docs/RELEASE-TRUST.md)'));
    add('SEC-TWO-REVIEWERS', 'stable', false, '34.2', 'Critical changes reviewed by at least two people', () => notVerified('one maintainer; no second reviewer exists'));
    add('SEC-INDEPENDENT', 'stable', true, '34.2', 'Independent review of the critical boundaries (Vault, modules, update, panel)', () => notRun('no independent audit has been done and no report exists; do not write "audited"'));

    // ---- installer / platform gate (34.3, 35)
    const platform = (id, spec, title) => add(id, 'installer', true, spec, title, () => fail('does not exist; BLOCKED (needs a build machine and a signing certificate) — the platform stays EXPERIMENTAL / NOT VERIFIED'));
    platform('INST-WINDOWS', '31.4 / 35', 'Windows x64 installer (.msi or signed .exe)');
    platform('INST-MACOS', '31.5 / 35', 'macOS installer (.pkg or .dmg) with Developer ID and notarisation');
    platform('INST-DEB', '31.6 / 35', 'Debian/Ubuntu .deb (signed package or repository)');
    platform('INST-RPM', '31.6 / 35', 'Fedora/RHEL .rpm');
    add('INST-VPS', 'installer', false, '31.7 / 35', 'Linux VPS: verified tarball or installer CLI, dedicated non-root user', (ctx) => (ctx.exists('deploy/deploy.sh') ? { status: 'PASS', evidence: 'deploy/deploy.sh with rollback and an optional pinned SHA-256; used by the owner on a real server. No one-command bootstrap and no signature.' } : fail('no deploy script')));
    add('INST-DOCKER', 'installer', false, '31.8 / 35', 'Docker Compose bundle and OCI image (multi-arch, signed, SBOM, provenance)', (ctx) => (ctx.exists('Dockerfile') && ctx.exists('docker-compose.yml') ? notRun('Dockerfile and compose file exist; never built or run; no image signature, SBOM or multi-arch build') : fail('no Dockerfile')));
    add('INST-SOURCE', 'installer', false, '35', 'Source archive with lockfile, checksum and build instructions', (ctx) => (ctx.exists('package-lock.json') && ctx.exists('docs/INSTALLATION/FROM-SOURCE.md') ? pass('lockfile, a deterministic zip with manifest, docs/INSTALLATION/FROM-SOURCE.md') : fail('missing lockfile or instructions')));
    for (const [id, title] of [['CLEAN-INSTALL', 'Clean install on a clean machine'], ['DOCTOR-DEEP', 'First start and `doctor --deep`'], ['ACCOUNT-ADD', 'Adding an account in a controlled environment'], ['BACKUP-RESTORE', 'Backup, verify and restore on that platform'], ['UPGRADE-ROLLBACK', 'Upgrade from the previous version and rollback'], ['UNINSTALL', 'Uninstall and what happens to the data']]) add('PLAT-' + id, 'installer', true, '34.3', title + ' (per SUPPORTED platform)', () => notRun('no platform is declared SUPPORTED, so none of these was run on a clean system; Linux VPS steps were used by the owner but not recorded as a test'));

    // ---- documentation gate (34.4, 37)
    add('DOC-GUIDES', 'documentation', true, '34.4 / VSA-DOC-001..006', 'Guides for Windows, macOS, Linux, VPS, Docker and source; upgrade, uninstall, troubleshooting', files('docs/INSTALLATION/README.md', 'docs/INSTALLATION/WINDOWS.md', 'docs/INSTALLATION/MACOS.md', 'docs/INSTALLATION/LINUX.md', 'docs/INSTALLATION/VPS.md', 'docs/INSTALLATION/DOCKER.md', 'docs/INSTALLATION/FROM-SOURCE.md', 'docs/INSTALLATION/UPGRADE.md', 'docs/INSTALLATION/UNINSTALL.md', 'docs/INSTALLATION/TROUBLESHOOTING.md'));
    add('DOC-RECOVERY', 'documentation', true, '34.4 / VSA-DOC-008', 'Backup / restore, disaster recovery, FAQ, glossary', files('docs/BACKUP-RESTORE.md', 'docs/DISASTER-RECOVERY.md', 'docs/RECOVERY.md', 'docs/FAQ.md', 'docs/GLOSSARY.md'));
    add('DOC-REFERENCE', 'documentation', true, '34.4', 'Configuration, module list, supported platforms, release verification, release policy', files('docs/CONFIGURATION.md', 'docs/MODULES.md', 'docs/SUPPORTED-PLATFORMS.md', 'docs/RELEASE-VERIFICATION.md', 'docs/RELEASE-POLICY.md'));
    add('DOC-API', 'documentation', false, '34.4', 'API reference with an OpenAPI document equal to the code', (ctx) => { try { const have = ctx.json('docs/openapi.json'); const want = JSON.parse(JSON.stringify(require('./api-v1').openapi(ctx.pkg.version))); return JSON.stringify(have) === JSON.stringify(want) ? pass('docs/openapi.json equals `vsa-idle api openapi`') : fail('docs/openapi.json differs from the code'); } catch (e) { return fail('cannot compare: ' + e.message); } });
    add('DOC-COMMANDS', 'documentation', true, '34.5', 'Every command shown in the user documentation exists (test/install-docs.test.js)', files('test/install-docs.test.js'));
    add('DOC-WALKTHROUGH', 'documentation', true, '34.4 / 37', 'A person who does not know the project followed the install guide on a clean system and reported blocking places', () => notRun('nobody but the author has been asked; this is the one check that decides if the guides are finished'));
    add('DOC-BEGINNER-NODE', 'documentation', true, '37', 'A beginner does not have to guess which Node to install, where Docker comes from, which command to run as root, or where the Vault is', (ctx) => (/22\.13/.test(ctx.read('docs/INSTALLATION/README.md')) && /vsa-keys/.test(ctx.read('docs/INSTALLATION/FROM-SOURCE.md')) ? { status: 'NOT VERIFIED', evidence: 'the Node version and the keys folder are written down; there is no installer that detects or installs Node, and Docker\'s source is not described' } : fail('the Node version or the Vault location is not written down')));

    // ---- spec 37: beginner journey, 11 steps
    const beginner = [
        ['1', 'Open GitHub Releases', () => notRun('no GitHub release has been published by this process')],
        ['2', 'Download the installer for their system', () => fail('no installer exists for Windows or macOS')],
        ['3', 'Verify where it came from by the instructions', () => ({ status: 'FAIL', evidence: 'instructions exist (docs/RELEASE-VERIFICATION.md) but a release has no signature; only a hash you get from another place' })],
        ['4', 'Run the wizard', () => fail('no installer wizard; the panel has a first-run welcome page')],
        ['5', 'See what is already there and what is missing', (ctx) => (ctx.bin.includes("case 'doctor'") ? { status: 'PASS', evidence: '`vsa-idle doctor` lists every check as OK, WARN or FAIL (it does not install anything)' } : fail('no doctor'))],
        ['6', 'Approve installing the missing parts', () => fail('nothing installs Node or other parts for the user')],
        ['7', 'Configure without editing many files', (ctx) => (ctx.exists('docs/CONFIGURATION.md') ? { status: 'NOT VERIFIED', evidence: 'the panel changes most settings; `login` and `login-qr` need no file; no one outside the author tried it' } : fail('no configuration guide'))],
        ['8', 'Start and open the local panel', (ctx) => (ctx.exists('docs/INSTALLATION/VPS.md') ? { status: 'NOT VERIFIED', evidence: 'documented (`run`, `web-token`, SSH tunnel); the owner uses it; no beginner has' } : fail('no guide'))],
        ['9', 'Add an account as documented', () => notVerified('documented; the live Steam sign-in was not verified by the author for every path')],
        ['10', 'Make and verify a backup', (ctx) => (ctx.exists('docs/BACKUP-RESTORE.md') && ctx.bin.includes("case 'backup-verify'") ? { status: 'PASS', evidence: '`backup`, `backup-verify`, `restore` and docs/BACKUP-RESTORE.md; automatic backups are read back since 0.101.0' } : fail('missing backup guide or command'))],
        ['11', 'Find update, uninstall and recovery instructions', files('docs/INSTALLATION/UPGRADE.md', 'docs/INSTALLATION/UNINSTALL.md', 'docs/RECOVERY.md')]
    ];
    for (const [n, title, fn] of beginner) add('BEG-' + n.padStart(2, '0'), 'documentation', n === '5' || n === '10' || n === '11' ? false : true, '37', 'Beginner step ' + n + ': ' + title, fn);

    // ---- spec 38: module author journey, 11 steps
    const author = [
        ['1', 'Find the Quickstart', files('docs/MODULE-DEVELOPMENT/QUICKSTART.md')],
        ['2', 'Run the module generator', hasCommand('module')],
        ['3', 'Understand the manifest and capabilities', files('docs/MODULE-DEVELOPMENT/API.md', 'docs/module-manifest.schema.json', 'src/module-sdk.js')],
        ['4', 'Run the offline simulator', hasCommand('module-sim')],
        ['5', 'Build a module without real Steam accounts', hasCommand('module-kit')],
        ['6', 'Run tests and validation', (ctx) => (ctx.exists('extras/module-examples/hello-module/test/module.test.js') ? pass('every example ships its tests; `module-kit check` validates') : fail('no example tests'))],
        ['7', 'See the permissions and the data a module needs', files('extras/module-examples/hello-module/permissions.json', 'extras/module-examples/hello-module/privacy.json')],
        ['8', 'Pack and verify it', (ctx) => (ctx.bin.includes('verify-pack') ? pass('`module pack` and `module verify-pack` (hashes, strict zip, optional Ed25519 signature)') : fail('no pack command'))],
        ['9', 'Publish a version in their own repository', files('docs/MODULE-DEVELOPMENT/PUBLISHING.md')],
        ['10', 'Submit metadata to a Community Hub', () => fail('no Community Hub exists (it would be a server run by someone); publishing is in the author\'s own repository only')],
        ['11', 'Update with compatibility and security policy', (ctx) => (/Compatibility/.test(ctx.read('docs/MODULE-DEVELOPMENT/API.md')) && ctx.exists('docs/RELEASE-POLICY.md') ? pass('API.md "Compatibility" and docs/RELEASE-POLICY.md') : fail('missing'))]
    ];
    for (const [n, title, fn] of author) add('MOD-' + n.padStart(2, '0'), 'modules', n !== '10', '38', 'Module author step ' + n + ': ' + title, fn);
    add('MOD-NO-SECRETS', 'modules', true, '38 / 34.2', 'An outside module cannot reach a secret, a file path, a login name or a network address of its own (tests per capability)', (ctx) => (ctx.exists('test/module-sdk.test.js') && ctx.exists('test/policy-engine.test.js') && ctx.exists('test/capabilities-boundary.test.js') ? pass('tests exist; community modules get read-only capabilities only; results are in `npm test`') : notVerified('expected test files not found')));
    add('MOD-OUTSIDE-REVIEW', 'modules', false, '38', 'A module author other than the maintainer built and published a module from the docs', () => notRun('nobody has tried; the five examples were written by the maintainer\'s tooling'));

    // ---- stable quality gate (34.5)
    add('QA-CI', 'stable', true, '34.5', 'CI on every supported OS, architecture and Node version', (ctx) => {
        const yml = ctx.read('.github/workflows/ci.yml');
        if (!/node: \[22, 24, 26\]/.test(yml)) return fail('no CI matrix');
        const has = ['ubuntu-latest', 'ubuntu-24.04-arm', 'windows-latest', 'macos-latest'].every((os) => yml.includes(os)) && yml.includes('scripts/platform-smoke.js');
        return has ? { status: 'NOT RUN', evidence: 'the workflow has jobs for Linux x64 and arm64, Windows and macOS (Node 22, 24, 26 on Linux; Node 24 elsewhere); no run of them is recorded here. Record a green run in release-attestations.json' } : { status: 'FAIL', evidence: 'CI runs Node 22, 24, 26 on ubuntu-latest only; no Windows, macOS or arm64 job' };
    });
    add('QA-TEST-KINDS', 'stable', false, '34.5', 'Unit, integration, fuzzing, chaos and regression tests exist', (ctx) => (['fuzz', 'chaos', 'drill'].every((n) => ctx.bin.includes("case '" + n + "'")) ? pass('`npm test`, `fuzz`, `chaos`, `drill`; no end-to-end run against live Steam') : fail('missing a test kind')));
    for (const [id, title] of [['LONG-RUN', 'Multi-hour run and controlled restarts'], ['FULL-DISK', 'Interrupted write, full disk, no memory, module crash on a real system'], ['LOAD', 'Load tests on described hardware profiles'], ['MIGRATE-ALL', 'Migration from every supported earlier version'], ['LIVE-STEAM', 'Sign-in, farming and groups against live Steam']]) add('QA-' + id, 'stable', id !== 'LOAD', '34.5', title, () => notRun(id === 'LIVE-STEAM' ? 'never run by the author; every Steam-facing feature is unverified live' : id === 'MIGRATE-ALL' ? 'migrations are tested on synthetic files; the one real upgrade path (0.99.0 to 0.100.0) was done by the owner' : 'not run on a real system and not recorded'));
    add('QA-API-STABILITY', 'stable', false, '34.5', 'API and Module SDK stability described (semver and deprecation)', files('docs/RELEASE-POLICY.md', 'docs/MODULE-DEVELOPMENT/API.md'));
    add('QA-CHANNELS', 'stable', false, '34.1', 'Release channels defined; the program never switches channel by itself', (ctx) => (ctx.exists('docs/RELEASE-POLICY.md') ? pass('docs/RELEASE-POLICY.md; the program has no auto-update and no update check') : fail('no policy')));
    add('QA-CHECKLIST', 'stable', true, '34.7', 'docs/RELEASE-CHECKLIST.md with a status, version, commit, OS, architecture, runtime, log and approver per item', files('docs/RELEASE-CHECKLIST.md'));
    return L;
}

// release-waivers.json: { "ITEM-ID": { "reason": "...", "scope": "...", "expires": "YYYY-MM-DD", "approvedBy": "..." } }. Without all five fields, or after the date, a waiver does nothing.
function applyWaivers(results, waivers, today) {
    return results.map((r) => {
        const w = waivers && waivers[r.id];
        if (!w || r.status === 'PASS') return r;
        const ok = ['reason', 'scope', 'expires', 'approvedBy'].every((k) => typeof w[k] === 'string' && w[k].trim()) && /^\d{4}-\d{2}-\d{2}$/.test(w.expires) && w.expires >= today;
        return ok ? Object.assign({}, r, { status: 'WAIVED', evidence: r.evidence + ' | WAIVED by ' + w.approvedBy + ' until ' + w.expires + ': ' + w.reason + ' (scope: ' + w.scope + ')' }) : r;
    });
}

// release-attestations.json: { "ITEM-ID": { "by": "name", "date": "YYYY-MM-DD", "note": "what was done and what was seen", "os": "...", "arch": "...", "runtime": "...", "log": "where the log is" } }.
// A person records a check that only a person can do. It turns NOT RUN / NOT VERIFIED into PASS and says "attested", because this program cannot check it. A FAIL cannot be attested
// away (the thing does not exist: build it). Platform items (PLAT-*) also need os, arch, runtime and log.
function applyAttestations(results, attestations) {
    return results.map((r) => {
        const a = attestations && attestations[r.id];
        if (!a || (r.status !== 'NOT RUN' && r.status !== 'NOT VERIFIED')) return r;
        const need = ['by', 'date', 'note'].concat(r.id.startsWith('PLAT-') ? ['os', 'arch', 'runtime', 'log'] : []);
        if (!need.every((k) => typeof a[k] === 'string' && a[k].trim()) || !/^\d{4}-\d{2}-\d{2}$/.test(a.date)) return r;
        return Object.assign({}, r, { status: 'PASS', evidence: 'ATTESTED by ' + a.by + ' on ' + a.date + ' (not checked by this program): ' + a.note + (r.id.startsWith('PLAT-') ? ' [' + a.os + ' ' + a.arch + ', ' + a.runtime + ', log: ' + a.log + ']' : '') });
    });
}

// area verdict (spec 39): READY | READY WITH LIMITATIONS | NOT READY
function areaVerdict(results, area) {
    const mine = results.filter((r) => r.area === area);
    if (mine.some((r) => r.p0 && (r.status === 'FAIL' || r.status === 'NOT RUN' || r.status === 'NOT VERIFIED'))) return 'NOT READY';
    if (mine.some((r) => r.status !== 'PASS' && r.status !== 'WAIVED')) return 'READY WITH LIMITATIONS';
    return mine.some((r) => r.status === 'WAIVED') ? 'READY WITH LIMITATIONS' : 'READY';
}

// channel (spec 34.8). Alpha needs the public-source P0 items (spec 34, alpha conditions). Beta also needs docs and at least one platform
// with a passing clean-install test. RC needs no P0 failure anywhere except what a waiver covers. Stable needs every P0 item PASS or WAIVED.
function channelVerdict(results) {
    const p0 = results.filter((r) => r.p0);
    const open = (list) => list.filter((r) => r.status !== 'PASS' && r.status !== 'WAIVED');
    if (open(results.filter((r) => r.area === 'source' && r.p0)).length) return 'NOT READY';
    if (!open(p0).length) return 'READY FOR STABLE 1.0';
    const platformOk = results.filter((r) => r.id.startsWith('PLAT-')).every((r) => r.status === 'PASS' || r.status === 'WAIVED');
    const docsOk = !open(results.filter((r) => r.area === 'documentation' && r.p0)).length;
    if (platformOk && docsOk && !open(p0.filter((r) => r.area !== 'stable' || /^(SEC-SIGNING|SEC-INDEPENDENT)$/.test(r.id) === false)).length) return 'READY FOR RELEASE CANDIDATE';
    if (platformOk && docsOk) return 'READY FOR PUBLIC BETA';
    return 'READY FOR PUBLIC ALPHA';
}

function evaluate(root, { today = null, waivers = null, attestations = null } = {}) {
    const ctx = context(root);
    const w = waivers || ctx.json('release-waivers.json');
    let results = items().map((it) => { let r; try { r = it.check(ctx); } catch (e) { r = { status: 'FAIL', evidence: 'the check itself failed: ' + e.message }; } return { id: it.id, area: it.area, p0: it.p0, spec: it.spec, title: it.title, status: r.status, evidence: r.evidence }; });
    results = applyAttestations(results, attestations || ctx.json('release-attestations.json'));
    results = applyWaivers(results, w, today || new Date().toISOString().slice(0, 10));
    const areas = {}; for (const a of AREAS) areas[a] = areaVerdict(results, a);
    return { version: ctx.pkg.version || 'unknown', results, areas, channel: channelVerdict(results), counts: STATUSES.reduce((o, s) => { o[s] = results.filter((r) => r.status === s).length; return o; }, {}) };
}

const cell = (t) => String(t).replace(/\|/g, '\\|').replace(/\n/g, ' ');

// The public report and the checklist: deterministic (no dates, no machine facts) so a test can compare them with the generated text.
function renderReport(ev) {
    const L = ['# Public readiness report (spec 39)', '', 'Generated by `node scripts/make-readiness-report.js` from `src/release-gate.js` (a test fails if this file differs). Version ' + ev.version + '. It lists what the repository can show by itself; it cannot show that anything ran on a clean machine, that a stranger followed the guides, or that anyone independent reviewed the security. Those items stay NOT RUN, NOT VERIFIED or FAIL until a person does them and records it. **Statuses are not added up into a score** (spec 34.7).', '', '## Verdict', '', '**Release channel: ' + ev.channel + '**', '', '| Area | Verdict |', '|---|---|'];
    for (const a of AREAS) L.push('| ' + AREA_TITLE[a] + ' | ' + ev.areas[a] + ' |');
    L.push('', 'Stable 1.0 is forbidden while any P0 item is not PASS or WAIVED. The source can be made public as Alpha/Preview once every P0 item of "Public source readiness" is PASS; that is a different decision from a stable binary release, and it needs the limitations below to stay written down.', '');
    L.push('## Supported systems', '', 'None is declared SUPPORTED. The Linux VPS path is used by the owner on a real server and is the only one with real use; Windows, macOS and Docker are EXPERIMENTAL / NOT VERIFIED (see [SUPPORTED-PLATFORMS.md](SUPPORTED-PLATFORMS.md)). There is no installer for any system.', '');
    L.push('## Counts (information, not a score)', '', '| PASS | FAIL | NOT RUN | NOT VERIFIED | WAIVED |', '|---|---|---|---|---|', '| ' + STATUSES.map((s) => ev.counts[s]).join(' | ') + ' |', '');
    L.push('## Every item that is not PASS', '', '| ID | P | Spec | Item | Status | Why |', '|---|---|---|---|---|---|');
    for (const r of ev.results.filter((x) => x.status !== 'PASS')) L.push('| `' + r.id + '` | ' + (r.p0 ? 'P0' : 'P1') + ' | ' + r.spec + ' | ' + cell(r.title) + ' | ' + r.status + ' | ' + cell(r.evidence) + ' |');
    L.push('', '## Every item that is PASS', '', '| ID | P | Spec | Item | Evidence |', '|---|---|---|---|---|');
    for (const r of ev.results.filter((x) => x.status === 'PASS')) L.push('| `' + r.id + '` | ' + (r.p0 ? 'P0' : 'P1') + ' | ' + r.spec + ' | ' + cell(r.title) + ' | ' + cell(r.evidence) + ' |');
    L.push('', '## NOT RUN (all of them)', '');
    for (const r of ev.results.filter((x) => x.status === 'NOT RUN')) L.push('- `' + r.id + '`: ' + r.title);
    L.push('', '## What would move the verdict', '', '0. Run a secret scanner on the full git history and the files (`SRC-SECRETS-HISTORY`) and record it; that is the one thing between this version and "READY FOR PUBLIC ALPHA".', '1. A person other than the author follows `docs/INSTALLATION/` on a clean system and reports the blocking places (`DOC-WALKTHROUGH`, `BEG-*`).', '2. Clean-system runs of install, backup / restore, upgrade / rollback and uninstall on each platform that is to be called SUPPORTED (`PLAT-*`), recorded in `docs/RELEASE-CHECKLIST.md`.', '3. Decide on signing keys and metadata hosting, then add signed releases (`SEC-SIGNING`); installers need a build machine and a certificate per system.', '4. An independent review of the Vault, module, update and panel boundaries, with a real report (`SEC-INDEPENDENT`).', '5. A CI job on Windows, macOS and arm64 for every platform to be supported (`QA-CI`).', '', 'A person records a check only a person can do in `release-attestations.json` (who, date, what was seen; platform checks also OS, architecture, runtime and log): it turns NOT RUN / NOT VERIFIED into PASS marked ATTESTED, because this program cannot check it. A FAIL cannot be attested away. A decision to accept a gap goes in `release-waivers.json` (reason, scope, expiry date, approver); the gate ignores a waiver that lacks any of them or has expired.', '');
    return L.join('\n');
}

function renderChecklist(ev) {
    const L = ['# Release checklist (spec 34.7)', '', 'Generated from `src/release-gate.js` (version ' + ev.version + '). Statuses: PASS (done and documented), FAIL (a problem or it does not exist), NOT RUN, NOT VERIFIED (no evidence), WAIVED (maintainer exception with reason, scope and expiry in `release-waivers.json`). The columns for commit, OS, architecture, runtime, test log and approver are **filled in by the person who runs a check**; a row with an empty approver is not a pass of a human check. Nothing here is summed into a score.', '', '| ID | Item | Status | Version | Commit | OS / arch | Runtime | Log | Approver |', '|---|---|---|---|---|---|---|---|---|'];
    for (const r of ev.results) L.push('| `' + r.id + '` | ' + cell(r.title) + ' | ' + r.status + ' | ' + ev.version + ' |  |  |  |  |  |');
    L.push('');
    return L.join('\n');
}

module.exports = { applyAttestations, evaluate, renderReport, renderChecklist, items, applyWaivers, areaVerdict, channelVerdict, STATUSES, AREAS, CHANNELS, AREA_TITLE };
