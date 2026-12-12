<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Module ecosystem rules (spec 20.1 to 20.5): where each rule stands

Written from the code and tests of this version (0.100.0). `MET` means a test or a mechanism enforces it; `PARTIAL` names what is missing; `NOT MET` means not done. This is not an audit by a third party. Nothing here was run against a live Steam account.

## 20.1 No second version of the same function

| Rule | State | Evidence and gap |
|---|---|---|
| The eight base modules stay the base | MET | `farm-insights`, `stats-studio`, `account-diary`, `rotation-presets`, `resource-history`, `steam-store-explorer`, `steam-news-watch`, `card-market-watch` are bundled and unchanged in identity |
| New ideas extend them or are clearly separate | MET | Wishlist Watch, Deal Watch, Gaming Collections, Event Calendar and Booster Pack Planner live inside Store Explorer, Game Hub, News Watch and Badge Planner (see `docs/NEW-MODULES-MATRIX.md`) |
| No two modules fetch, store and show the same data independently | PARTIAL | `game-hub`, `steam-store-explorer` and `deck-linux-explorer` can each cache `store.details` for a game they were asked about. Core's broker caches the answer (30 minutes), so the host is not asked twice, but each module keeps its own copy of what it shows. A shared metadata API for modules does not exist yet (see 24.2) |

## 20.2 Types of extension

| Type | Where it exists |
|---|---|
| Standalone module | most modules in the matrix |
| Integrated feature | Wishlist/Deal Watch in Store Explorer; Gaming Collections in Game Hub; Event Calendar in News Watch |
| Suite / workspace | Game Hub, Farm Intelligence, Rotation Intelligence: they show their own data; none takes data or permission from another module, and none is required by another |
| Core service | Event Bus, Notification Center, brokers, Shared Intelligence (in `src/`) |

State: MET for the classification. A suite as a single screen that merges several modules' data is NOT MET: each suite works from its own data.

## 20.3 Requirements for every new module

| Requirement | State | Evidence and gap |
|---|---|---|
| `module.json` with id, name, version, author, API version, dependencies, permissions, environment | PARTIAL | bundled modules have id, title, version, author, needs, sandbox, network. They have no `sdk`, `core` range or `description` (they ship with Core and are versioned with it). Modules made by `module create` have all of them and `module pack` refuses a manifest without them |
| Privacy manifest | PARTIAL | `privacy-changes.json` and `data-inventory.json` describe Core and the bundled modules' data; a per-module `privacy.json` exists for modules made with the generator, not for each bundled module |
| Explicit network scope; no network by default | MET | a module without `network` has none; hosts and endpoints are declared (`test/network-broker.test.js`, `test/module-scan.test.js`) |
| Own data folder; no access to Core or other modules' folders | MET | `sandbox.data`; the scanner refuses reads outside the module; the child is started with only its own data folder (`test/module-host.test.js`) |
| Versioned data schema and migrations | PARTIAL | modules write `version: 1` in their files and refuse unknown shapes (damaged file is reported, not used); there are no module-level migrations yet because there is only version 1 |
| Limits: input size, time, memory, CPU, request count | PARTIAL | input size, time and request limits are applied by Core (`src/ipc-protocol.js`, `src/module-host.js`) and each module has count limits; memory and CPU limits per module are NOT MET (the resource governor reads the program as a whole) |
| Timeouts, errors, 429, backoff, stale data | MET for network modules | broker pause after 429 shared by restarts (`_shared/broker.js`); cached data carries its age |
| Visible states `verified`, `stale`, `partial`, `unavailable`, `not verified`; missing data is not zero | PARTIAL | `_shared/provenance.js` has the states and Review Pulse and Deck Explorer use them; other modules show "not known" in text but do not all use the same five labels |
| Tests: unit, integration, security, contract | PARTIAL | every bundled module has a `test/mod-*.test.js`; the contract and boundary tests are Core-wide (`test/capabilities-boundary.test.js`, `test/conformance*.test.js`); a per-module security test exists where the module takes input from outside |
| Export and delete own data | PARTIAL | most modules export JSON or CSV and can wipe their data; `module remove ID --purge` deletes the folder for all of them. Export is not present in every module |
| Disable, uninstall and migrate without harming Core | MET | opt-in, `module disable/remove`; a failing module is isolated (`test/module-host.test.js`) |
| No raw tokens, passwords, cookies, Guard secrets, vault keys | MET | no capability gives them; scanner blocks the names; tested (`test/capabilities-boundary.test.js`, `test/module-scan.test.js`) |

## 20.4 Data and access model

| Rule | State | Evidence and gap |
|---|---|---|
| A module does not read `config.json`, databases, session files or other modules' processes | MET | boundary tests; scanner blocks secret names; sandbox |
| Core data comes through versioned, narrow APIs with sanitized DTOs | MET | the capabilities in `src/capabilities.js` return small objects; SDK 1 versions the contract |
| AppID is a game id, not a user id; SteamID, login, profile name are different kinds of data | MET | modules use AppID for games; community modules see an opaque `accountId` and a label chosen by the owner |
| Neutral `accountRef` and a user-chosen label | MET | capability `accountId` is derived per module; label is "Account N" for a community module |
| Every external source carries `source`, `fetchedAt`, `staleAfter`, `parserVersion`, validation status | PARTIAL | `_shared/provenance.js` and `src/provenance.js` define it; Review Pulse and Deck Explorer attach it. Other network modules store a read time only |
| No merging of different currencies, regions, sources or ranges without normalization | PARTIAL | Card Market and Store Explorer key their cache by country and language and keep the currency of each reading; there is no conversion and none is promised |
| Private account data stays out of public game data | MET | public game data is cached in the module's own folder; account data is reachable only through the three read views |

## 20.5 Suites are not monoliths

MET: `game-hub`, `farm-intelligence` and `rotation-intelligence` each work with nothing else enabled, and no module lists another as required (`src/module-conflicts.js` is exercised by `test/module-kit.test.js`, and `test/modules-matrix.test.js` checks that no bundled module needs a permission it should not have). A suite does not take over another module's data or permissions.
