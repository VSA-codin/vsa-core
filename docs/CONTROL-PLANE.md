<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Control plane and data plane (spec 12.12)

The panel (pages, sign-in, roles, audit) is the control plane. The engine (accounts, queues, statistics, the Vault, the module host) is the data plane. Since v0.62.0 the panel reaches the engine only through `src/control-plane.js`.

    vsa-idle control-api          the methods the panel may call and what is checked
    GET /api/control-api          the same, with live counters (administrators)

## What the interface does

- Only the methods in its contract exist for the panel. Anything else on the engine object (the Vault, the store, keys) is invisible to it.
- Every argument is checked before the engine sees it: type, range, size; objects may not carry `__proto__`, `constructor` or `prototype` keys and are bounded in depth and size.
- Every answer is copied, so the panel cannot change engine state through it, and a value shaped like a Steam token, a sealed secret or a local API token is replaced by `[removed]`, counted and written to the audit log (`controlplane.secret-shaped-value`). This is a second line of defence: the engine is not supposed to return such values.
- An error leaves as message, status and code only (no stack, no engine object).
- A slow call has a time limit (30 s, 180 s for backup, remove and forget); on timeout the panel gets 504 and the engine call is NOT cancelled, so the operations list (`vsa-idle ops`, `GET /api/operations`) tells what it did. At most 32 slow calls run at once (503 after that).
- A change to the engine that the panel uses must be added to the contract; a test fails when the panel code uses a member that is not in it.

## What it does NOT do

- **It is not a process boundary.** Panel and engine run in one Node process. Code that runs inside the panel process (a bug in a request handler, a bad dependency) can still reach the engine's memory. Moving the panel into its own process, with this interface as the message protocol, is the next step and is not done.
- **The panel code can reach the Vault module through its imports.** A test lists every program file reachable from `src/web/` (the Vault module is among them, through the sandbox and config code) and fails when the list grows. The panel code itself does not require the Vault or the store directly (also tested). Opening a sealed file still needs the key files.
- **Authorization is not here.** Who may call which route is decided by the panel's role table (`src/web/roles.js`); this interface only checks the shape of a call.
- A panel crash: a failed request does not stop the engine (each request is handled with its own error catch and answered 500). An error that escapes every catch (an uncaught exception anywhere in the process) makes the whole service exit and restart, accounts included; the panel cannot be restarted on its own.
- The module host and the local API (`/api/v1`) use the engine's data through their own paths, not through this contract (the local API gets only the `apiData` read methods, which are in the contract).
