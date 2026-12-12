<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Module permission simulator and sandbox tester (spec 12.41, 12.42)

Status: **PARTIAL.** `vsa-idle module-sim FOLDER|NAME` and `vsa-idle module-matrix` exist; the sandbox escape test lab is **NOT built**.

## What module-sim does
It runs the real scanner, then derives the module's reach from the enforcing code: the community capability list (`src/capabilities.js`), the broker endpoint catalog (`src/network-broker.js`), the sandbox level of this machine (`src/sandbox-provider.js`) and the manifest's file lists. It runs nothing of the module. Output is CAN / DEPENDS / CANNOT with a reason for each line, and the sentence that it is not a proof.

## What it does not do (spec asks for more)
- No fictional accounts, mock Steam or test Vault in a live sandbox: `module-kit check --run` (0.80) loads a module against an invented core, but in the CLI process (EXC-009), not in the system sandbox.
- No escape tests (file, network, IPC) against a module in the sandbox. The sandbox itself is covered by `test/sandbox-provider.test.js`, `test/module-host.test.js`, `test/capabilities-boundary.test.js` and `vsa-idle sandbox check`, whose output on the server has NOT been seen.
- "CANNOT" lines say the enforcing code refuses the thing by design; they were not each tried against a hostile module.

## Compatibility matrix (12.42)
Fields come only from `module.json`: optional `requires {core, node, os[]}`, `license`, `maintainer`, `lastUpdated`, `deprecated`, `supersededBy`, `audit`, `dataSchema`. None of the shipped modules declares them yet, so the matrix shows "unknown" (which is not "fine"). Popularity is never used. There is no registry of maintainers, no known-vulnerability feed for modules and no automatic deprecation notice; modules have no packages of their own, so their dependency vulnerabilities are not tracked.
