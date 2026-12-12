/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
// The user documentation (spec 32): every link and file path it names exists, every command it shows exists, and it keeps the honest statements.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const FILES = fs.readdirSync(path.join(ROOT, 'docs', 'INSTALLATION')).map((f) => 'docs/INSTALLATION/' + f)
    .concat(['docs/BACKUP-RESTORE.md', 'docs/CONFIGURATION.md', 'docs/MODULES.md', 'docs/FAQ.md', 'docs/GLOSSARY.md', 'docs/SUPPORTED-PLATFORMS.md', 'docs/RELEASE-VERIFICATION.md']);

test('the user documentation exists in full (spec 32.1 to 32.9 and the guides around them)', () => {
    for (const f of ['INSTALLATION/README', 'INSTALLATION/WINDOWS', 'INSTALLATION/MACOS', 'INSTALLATION/LINUX', 'INSTALLATION/VPS', 'INSTALLATION/DOCKER', 'INSTALLATION/FROM-SOURCE', 'INSTALLATION/UPGRADE', 'INSTALLATION/UNINSTALL', 'INSTALLATION/TROUBLESHOOTING'])
        assert.ok(read('docs/' + f + '.md').length > 400, f);
    assert.ok(FILES.length >= 17);
});

test('every relative link and every file path the guides name exists', () => {
    for (const f of FILES) {
        const text = read(f);
        for (const m of text.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) { if (/^[a-z]+:/.test(m[1])) continue; assert.ok(fs.existsSync(path.join(ROOT, path.dirname(f), m[1])), f + ' links to a missing file ' + m[1]); }
        for (const m of text.matchAll(/`((?:src|docs|modules|extras|scripts|deploy|test|bin)\/[A-Za-z0-9_./-]+\.(?:js|md|json|sh|service))`/g)) assert.ok(fs.existsSync(path.join(ROOT, m[1])), f + ' names a missing file ' + m[1]);
    }
});

test('every vsa-idle command the guides show is a command of the program', () => {
    const bin = read('bin/vsa-idle.js');
    for (const f of FILES) for (const m of read(f).matchAll(/vsa-idle ([a-z][a-z0-9-]+)/g)) {
        if (['core', 'idle', 'service', 'is', 'in', 'has', 'user'].includes(m[1])) continue;
        assert.ok(bin.includes("case '" + m[1] + "'"), f + ' shows an unknown command: ' + m[1]);
    }
});

test('the guides stay honest: no installers, Docker never run, modules from outside off on Windows and macOS, no signatures', () => {
    assert.match(read('docs/INSTALLATION/WINDOWS.md'), /no Windows installer/i);
    assert.match(read('docs/INSTALLATION/MACOS.md'), /no macOS installer/i);
    assert.match(read('docs/INSTALLATION/DOCKER.md'), /never been built or run/i);
    assert.match(read('docs/SUPPORTED-PLATFORMS.md'), /untested/i);
    assert.match(read('docs/RELEASE-VERIFICATION.md'), /no signature on a release/i);
    for (const f of FILES) assert.ok(!/\b(guaranteed|100% safe|bulletproof|unhackable|military)\b/i.test(read(f)), f + ' makes a claim the project cannot back');
});

test('docs/MODULES.md lists every shipped module with the permissions its manifest asks for', () => {
    const text = read('docs/MODULES.md');
    for (const d of fs.readdirSync(path.join(ROOT, 'modules'))) {
        const mf = path.join(ROOT, 'modules', d, 'module.json'); if (!fs.existsSync(mf)) continue;
        const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
        const row = text.split('\n').find((l) => l.startsWith('| ' + m.title + ' |'));
        assert.ok(row, m.title + ' is not listed');
        const want = (m.needs || []).length ? m.needs.slice().sort().join(', ') : 'none';
        const got = row.split('|')[2].trim().split(', ').sort().join(', ');
        assert.strictEqual(got, want, m.title);
    }
});
