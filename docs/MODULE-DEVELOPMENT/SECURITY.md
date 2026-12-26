<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Module security: what protects, what does not

This page says what Core does and does not do to a module, and how to test your own.

## What Core does

1. **Scan before install.** `module add` reads every file as text. It blocks, among others: secret file names, `child_process`, `eval`, `new Function`, web addresses to hosts you did not declare, file types other than `.js .json .md .txt .css`, hidden files, links, `node_modules`, a manifest that asks for a permission that does not exist or that a community module cannot hold. The result is shown to the owner.
2. **Hash approval.** The owner approves the exact files. At every start Core scans again; a changed file means "approve again". Every approval leaves a receipt (`module receipts`).
3. **Own process, system sandbox.** The module runs in a separate process. Where the system supports it (Linux bubblewrap), the sandbox blocks the network, other processes and the home folder; `vsa-idle sandbox check` runs a self-test, and the `doctor` shows its result. Where it is not available, `doctor` and the policy rule `outside-modules-sandboxed` say so; the scanner alone does not restrict the network.
4. **Capabilities, not access.** A module receives objects with a few read-only methods. It never receives a token, a session, a Guard secret, a cookie, a vault key or the config.
5. **Brokers.** Network, files and events go through Core: hosts you granted, a catalog of endpoints, address checks, size and time limits, rate limits, 429 pause; read-only files in folders you added; public events only.
6. **Frame for the page.** The page runs in `<iframe sandbox="allow-scripts">` without `allow-same-origin`: an opaque origin, no panel cookies or storage, no panel DOM, no navigation of the panel. Its own policy allows the module's inline blocks by hash and nothing else: no network, frames, forms or base tag.
7. **Revocation.** `module revoke` and the panel button withdraw permissions; the change is audited and published as an event.

## What Core does NOT do

* A scan is not a proof. It cannot see what code does at run time.
* The kit (`module-kit check --run`) loads your code in its own process, not in the sandbox. It does not test escapes.
* The scanner does not restrict the network of a community module; the system sandbox does, and only where the system supports it. Read the code you install.
* Core cannot judge whether a module's *purpose* is harmless. Accessibility, translations and the accuracy of what a page shows are the author's duty and are not checked.
* A signature on a package says which key signed the bytes. It says nothing about the module.

## Test your own module

`module create` writes `test/module.test.js`. It checks that:

* `module.json` and `permissions.json` ask for the same permissions;
* the manifest has the published fields and `privacy.json` says what is stored;
* the code does not use the environment, child processes, dynamic code or HTML writes, and requires only allowed modules;
* `state` answers plain JSON with and without the permissions;
* unknown routes are 404 and wrong methods 405, including `__proto__`.

Add your own tests for: wrong types and sizes in every route (as the examples do), a missing permission (503), a damaged or oversized file in your data folder, and a rate limit or timeout from the network (`network-enabled/test/example.test.js` shows the pattern with a fake broker).

What the kit cannot test, and Core's own tests cover: sandbox escapes (`test/module-host.test.js`, `test/sandbox-provider.test.js`), Network Broker address checks and redirects (`test/network-broker.test.js`), file broker symlink and path tricks (`test/file-broker.test.js`), and the capability boundary (`test/capabilities-boundary.test.js`). Results are `PASS`, `FAIL`, `NOT RUN` or `NOT VERIFIED`; a green scan is none of them.

## Network and SSRF

A module never gives an address. It names an endpoint from the Core catalog and gives the parameters the catalog allows (a whole-number game id, a country code from a list). Core builds the request, resolves the name, refuses private and local addresses, refuses redirects, caps the size of the answer and the time. Validate your parameters before you ask (the examples show how) so that a bad value never leaves your module.

## Dependencies

A module may not bring packages. Lifecycle scripts (`preinstall`, `install`, `postinstall`) in a `package.json` are listed in the package's provenance and shown by `verify-pack`; Core never runs them. A new version is new code: it needs a new scan, a new hash approval and a new receipt.

## Reporting

For a vulnerability in Core: see the repository `SECURITY.md`. For a module: the `SECURITY.md` of that module names who to write to. Do not paste secrets or real account data into a report.
