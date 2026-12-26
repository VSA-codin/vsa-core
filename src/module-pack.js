/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Module packages (spec 33.7, 33.9): pack a module folder into a zip with a provenance file, and verify such a zip before it is added.
//   pack(folder)         refuses a blocking scan, a manifest that misses published fields, dependencies; builds the same zip from the same files
//                        (names sorted, fixed time stamp), and describes it: file hashes, a software bill of materials (a module may have NO
//                        dependencies, so the list is empty and says so), install scripts found, the scan result, the builder.
//   sign (optional)      a detached Ed25519 signature over the zip bytes, made with Node's own crypto and a PEM private key you give; Core keeps
//                        no key for it and does not know whose key it is. A signature says "these bytes were signed by the holder of this key",
//                        nothing about whether the module is safe.
//   verifyPack(zip, ...) reads the zip with the strict reader, checks the folder name, every file hash against the provenance, scans the files as a
//                        module you add yourself, and checks the signature when you give a public key. Each step is PASS, FAIL, WARN or NOT RUN.
// Nothing here runs the module's code, installs a dependency or opens a network connection. Adding the module is a separate command.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const rl = require('./release-log');
const zr = require('./zip-read');
const { scanModule } = require('./module-scan');
const sdk = require('./module-sdk');

const LIFECYCLE = ['preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'prepublishOnly', 'prepack', 'postpack'];
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const step = (name, status, detail) => ({ name, status, detail });
const keyId = (publicKey) => sha(publicKey.export({ type: 'spki', format: 'der' })).slice(0, 16);

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { return null; } }

// -> { zip, provenance, signature: base64|null }. Throws Error with the reasons.
function pack(folder, { privateKeyPem = null, coreVersion = null, maintainer = false } = {}) {
    const dir = path.resolve(folder);
    const manifest = readJson(path.join(dir, 'module.json'));
    if (!manifest) throw new Error('module.json is missing or is not JSON.');
    const v = sdk.validateManifest(manifest, { strict: true, community: !maintainer });
    if (v.errors.length) throw new Error('The manifest is not ready to publish:\n  ' + v.errors.join('\n  '));
    const report = scanModule(dir, { trust: maintainer ? 'bundled' : 'none' });
    const blocks = report.findings.filter((f) => f.level === 'block');
    if (blocks.length) throw new Error('The scan blocks this module:\n  ' + blocks.slice(0, 5).map((f) => (f.file || '') + ': ' + f.message).join('\n  '));
    const pkg = readJson(path.join(dir, 'package.json'));
    const deps = pkg ? Object.assign({}, pkg.dependencies, pkg.optionalDependencies, pkg.peerDependencies, pkg.devDependencies) : {};
    if (Object.keys(deps).length) throw new Error('package.json lists dependencies (' + Object.keys(deps).slice(0, 5).join(', ') + '): a module may not bring packages, use Node\'s own modules.');
    const scripts = pkg && pkg.scripts ? LIFECYCLE.filter((k) => typeof pkg.scripts[k] === 'string').map((k) => ({ name: k, command: pkg.scripts[k].slice(0, 200) })) : [];
    const built = rl.buildZip(dir, { top: manifest.id });
    const list = rl.listFiles(dir).sort().map((rel) => { const b = fs.readFileSync(path.join(dir, rel)); return { path: rel, sha256: sha(b), bytes: b.length }; });
    let signature = null; let signer = null;
    if (privateKeyPem) {
        let priv; try { priv = crypto.createPrivateKey(privateKeyPem); } catch (err) { throw new Error('The private key could not be read (PEM expected).'); }
        if (priv.asymmetricKeyType !== 'ed25519') throw new Error('Use an Ed25519 key (openssl genpkey -algorithm ed25519).');
        signature = crypto.sign(null, built.zip, priv).toString('base64');
        signer = { alg: 'ed25519', keyId: keyId(crypto.createPublicKey(priv)) };
    }
    const provenance = {
        kind: 'vsa-module-provenance', v: 1,
        module: { id: manifest.id, version: manifest.version, license: manifest.license, author: manifest.author, sdk: manifest.sdk, core: manifest.core, needs: manifest.needs || [], hosts: (manifest.network && manifest.network.hosts) || [] },
        artifact: { name: manifest.id + '-' + manifest.version + '.zip', sha256: sha(built.zip), bytes: built.zip.length, files: list.length },
        files: list,
        sbom: { format: 'vsa-module-sbom-1', dependencies: [], lockfile: null, note: 'A module may not bring packages; it uses only the Node modules the scanner allows. The list is empty on purpose.' },
        installScripts: scripts,
        scan: { scanner: report.scanner, verdict: report.verdict, hash: report.hash, warnings: report.findings.filter((f) => f.level === 'warn').length, note: 'A scan is not a proof of safety.' },
        compat: coreVersion ? sdk.compat(manifest, coreVersion) : null,
        builder: { tool: 'vsa-idle module pack', node: process.version, zlib: process.versions.zlib },
        signed: Boolean(signature), signer,
        note: signature ? 'Signed with the key shown by keyId. Core does not know whose key it is; check the public key against a source you trust.' : 'Not signed.'
    };
    return { zip: built.zip, provenance, signature };
}

// -> { ok, steps }. provenance: parsed provenance (or null: NOT RUN for the hash check). publicKeyPem: to check a signature. extractTo: write the files there (must not exist or be empty)
function verifyPack(zipBuffer, { provenance = null, signature = null, publicKeyPem = null, extractTo = null, coreVersion = null } = {}) {
    const steps = [];
    let zip;
    try { zip = zr.openZip(zipBuffer); steps.push(step('zip reader', 'PASS', zip.names().length + ' file(s); no encryption, links, absolute or parent paths, bombs or duplicates')); }
    catch (err) { return { ok: false, steps: [step('zip reader', 'FAIL', err.message)] }; }
    const names = zip.names();
    const tops = [...new Set(names.map((n) => n.split('/')[0]))];
    const id = tops.length === 1 ? tops[0] : null;
    if (!id || !sdk.ID_RE.test(id) || names.some((n) => !n.includes('/'))) return { ok: false, steps: steps.concat(step('folder name', 'FAIL', 'the zip must hold exactly one folder named like the module id')) };
    steps.push(step('folder name', 'PASS', id));
    if (provenance && provenance.artifact) {
        const got = sha(zipBuffer);
        steps.push(step('zip digest', provenance.artifact.sha256 === got ? 'PASS' : 'FAIL', provenance.artifact.sha256 === got ? 'sha256 ' + got.slice(0, 16) + '... matches the provenance' : 'the zip is not the one the provenance describes'));
        const want = new Map((provenance.files || []).map((f) => [id + '/' + f.path, f]));
        const problems = [];
        for (const n of names) { const f = want.get(n); if (!f) { problems.push(n + ' is not listed'); continue; } const b = zip.read(n); if (sha(b) !== f.sha256) problems.push(n + ' differs'); want.delete(n); }
        for (const n of want.keys()) problems.push(n + ' is missing');
        steps.push(step('file hashes', problems.length ? 'FAIL' : 'PASS', problems.length ? problems.slice(0, 4).join('; ') : names.length + ' file(s) match the provenance'));
        if (Array.isArray(provenance.installScripts) && provenance.installScripts.length) steps.push(step('install scripts', 'WARN', 'package.json has ' + provenance.installScripts.map((s) => s.name).join(', ') + '; Core never runs them, but read them'));
        else steps.push(step('install scripts', 'PASS', 'none'));
        const deps = provenance.sbom && Array.isArray(provenance.sbom.dependencies) ? provenance.sbom.dependencies.length : null;
        steps.push(step('dependencies', deps === 0 ? 'PASS' : 'FAIL', deps === 0 ? 'none (a module may not bring packages)' : 'the provenance lists dependencies or no list'));
    } else steps.push(step('provenance', 'NOT RUN', 'no provenance file given: the file hashes could not be compared'));
    if (signature && publicKeyPem) {
        try { const pub = crypto.createPublicKey(publicKeyPem); const ok = pub.asymmetricKeyType === 'ed25519' && crypto.verify(null, zipBuffer, pub, Buffer.from(signature, 'base64')); steps.push(step('signature', ok ? 'PASS' : 'FAIL', ok ? 'signed by key ' + keyId(pub) + '; this says who signed the bytes, not that the module is safe' : 'the signature does not match this zip and this key')); }
        catch (err) { steps.push(step('signature', 'FAIL', 'the key or the signature cannot be read')); }
    } else if (signature || publicKeyPem) steps.push(step('signature', 'NOT RUN', 'give both the .sig file and the public key'));
    else steps.push(step('signature', 'NOT RUN', 'not signed or no public key given'));
    // scan a copy: the files are written to a temporary folder (or the folder you asked for) and scanned as a module added from a folder
    const tmp = extractTo ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-pack-'));
    const target = extractTo ? path.resolve(extractTo) : tmp;
    try {
        if (extractTo && fs.existsSync(target) && fs.readdirSync(target).length) { steps.push(step('extract', 'FAIL', 'the folder is not empty: ' + target)); return { ok: false, steps }; }
        zr.extractTo(zip, target, { stripTop: id });
        const report = scanModule(target, { trust: 'none' });
        const blocks = report.findings.filter((f) => f.level === 'block'); const warns = report.findings.filter((f) => f.level === 'warn');
        steps.push(step('scan as a module you add yourself', blocks.length ? 'FAIL' : warns.length ? 'WARN' : 'PASS', report.verdict + (blocks.length ? '; ' + blocks.slice(0, 3).map((f) => f.message).join('; ') : '') + '. A scan is not a proof of safety.'));
        const manifest = readJson(path.join(target, 'module.json'));
        const val = manifest ? sdk.validateManifest(manifest, { strict: true }) : { errors: ['module.json cannot be read'], warnings: [] };
        steps.push(step('manifest', val.errors.length ? 'FAIL' : val.warnings.length ? 'WARN' : 'PASS', val.errors.concat(val.warnings).slice(0, 3).join('; ') || 'valid for SDK ' + sdk.MODULE_API));
        if (manifest && manifest.id !== id) steps.push(step('manifest id', 'FAIL', 'the manifest id is "' + manifest.id + '" but the folder is "' + id + '"'));
        if (coreVersion && manifest) { const c = sdk.compat(manifest, coreVersion); steps.push(step('Core version', c.ok === false ? 'FAIL' : c.ok === null ? 'WARN' : 'PASS', c.reason)); }
        for (const s of ['license', 'privacy.json', 'permissions.json', 'SECURITY.md', 'CHANGELOG.md']) { const f = s === 'license' ? ['LICENSE', 'LICENSE.md'].find((n) => fs.existsSync(path.join(target, n))) : (fs.existsSync(path.join(target, s)) ? s : null); if (!f) steps.push(step('file ' + (s === 'license' ? 'LICENSE' : s), 'WARN', 'missing: the guide asks every module to have it')); }
    } catch (err) { steps.push(step('extract', 'FAIL', String(err.message).slice(0, 200))); }
    finally { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); }
    return { ok: !steps.some((s) => s.status === 'FAIL'), steps, id, extractedTo: extractTo ? target : null };
}

module.exports = { pack, verifyPack, keyId };
