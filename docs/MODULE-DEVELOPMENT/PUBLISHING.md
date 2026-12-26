<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Publishing a module

Core never downloads or runs a module by itself. A person downloads one version, reads the code, the permissions, the data and the network use, checks the package and then adds it. A community catalog is not a certificate of safety.

## 1. Choose a license

Put an SPDX identifier in `module.json` (`"license": "MIT"`). `module create` writes the full text for MIT and ISC; for another license put the full text of it in `LICENSE`. A module with a dependency of someone else's is not possible (no packages), so the license is yours alone.

## 2. Write for the person who installs it

`README.md`: what it does, what it asks for and why, what it stores. Use invented data in screenshots (`Account 1`, a game id of a free game); never a real login, Steam ID or token. `privacy.json` and `permissions.json` must match the code. `CHANGELOG.md`: one entry per version. `SECURITY.md`: how to report a vulnerability.

## 3. Version

Semantic versioning. A new permission, a new host or a new data file is at least a minor version, and the changelog says so. State the Core versions in `core.min` / `core.max`.

## 4. Build and describe the package

```
vsa-idle module pack my-module my-module-1.0.0.zip [--key my-ed25519-key.pem]
```
This refuses a blocking scan, dependencies and a manifest without the published fields. It writes:

* `my-module-1.0.0.zip`: the same files give the same zip bytes;
* `my-module-1.0.0.provenance.json`: sha256 of the zip and of each file, the permissions and hosts, the list of dependencies (always empty, and it says so), lifecycle scripts found, the scan result, the builder;
* `my-module-1.0.0.sig`, only with `--key`: a detached Ed25519 signature over the zip, made with Node's own crypto.

The provenance is not a software supply-chain attestation by a third party; it lets someone else recompute and compare. A vulnerability and license scan of dependencies is not needed because there are none.

## 5. Sign (optional)

```
openssl genpkey -algorithm ed25519 -out my-key.pem
openssl pkey -in my-key.pem -pubout -out my-key.pub.pem
```
Keep `my-key.pem` private and never inside the module folder. Publish `my-key.pub.pem` where people can compare it with a source they trust (your repository profile, your site). Core does not know whose key it is.

## 6. Release on GitHub

Create a release in **your own** repository with the zip, the provenance file, the signature (if any) and the changelog entry. Tag it with the version.

## 7. Tell people how to check it

```
vsa-idle module verify-pack my-module-1.0.0.zip --public-key my-key.pub.pem --extract ./check
vsa-idle module add ./check
```
`verify-pack` reads the zip with the strict reader (no links, absolute or parent paths, bombs, duplicates), compares the digest and each file hash, scans the files as a module added from a folder, checks the manifest and the Core range, and checks the signature. Each step is `PASS`, `FAIL`, `WARN` or `NOT RUN`.

## 8. The catalog

There is no central catalog or hub in this version. Publishing means your own repository. A static index that lists module metadata may be added later; it would list names, versions, hashes and links only, and would not make a module safe.

## 9. After the release

Answer reports, fix vulnerabilities in a new version, and mark old versions as superseded in the changelog. When Core changes an API, raise `core.min`; do not keep a module published that no longer works with the Core it names.
