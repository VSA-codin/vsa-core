<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Dependency map and order of work (spec 25)

State of this version (0.100.0). A set only *uses* what is listed; no module requires another.

## 25.1 Sets and their dependencies

| Set | Existing modules | Newer parts | Shared services | State |
|---|---|---|---|---|
| Steam Game Hub / Universal Game Library | `steam-store-explorer`, `steam-news-watch` | Wishlist and Deal Watch (in Store Explorer), `workshop-watch`, `dlc-tracker`, `achievement-tracker`, collections (in `game-hub`), `community-game-db` | Shared Intelligence, Event Bus, Notifications | PARTIAL: each part works alone; `game-hub` shows its own data; links between modules are by documents you export and import |
| Farm Intelligence Suite | `farm-insights`, `stats-studio`, `account-diary`, `resource-history` | `farm-intelligence`, `hosting-advisor` | accountStatusRead, farmRead, statsRead, resourceRead | PARTIAL |
| Badge & Market Lab | `farm-insights`, `card-market-watch` | `badge-planner` (with the booster register), `inventory-manager` | catalog, market data, provenance | PARTIAL: Card Market and Inventory Manager are not connected to Badge Planner |
| Rotation Intelligence | `rotation-presets`, `steam-store-explorer`, `farm-insights` | `rotation-intelligence`, preset packs | Config Preview, Policy Engine, Event Bus | PARTIAL: packs have a hash, no signature; no time scheduling |
| Notification Center | notifications in Core | rules, providers | Notification Broker | PARTIAL: CLI and Core; no panel screen |
| Module Operations | Module Manager | Module Observatory, Conflict Detector | Module Host, Resource Broker | PARTIAL |
| Local Integration | Telegram integration | `integration-bridge` | Network Broker, Secret Broker, Notification Broker | PARTIAL: the bridge signs and verifies; there is no destination broker, so it delivers nothing |
| Fleet Operations | CLI and API | `fleet-manager` | secure pairing, API v2, mTLS | PARTIAL: a manual register; no pairing channel, no mTLS, no remote control |

## 25.2 The order of work, as it was done

| Stage | Content | State |
|---|---|---|
| A. Foundations | Event Bus, Shared Intelligence API, AppID normalisation, provenance, Notification Broker, read-only capabilities, file broker, contract API | PARTIAL: all exist (`src/event-bus.js`, `src/shared-intelligence.js`, `src/provenance.js`, `src/notification-broker.js`, `src/file-broker.js`); the metadata API is not offered to modules; module event subscription does not exist |
| B. Quick value on existing modules | Notification Center, Game Hub, extensions of Farm Insights, Stats Studio, Account Diary, Resource History, Rotation Intelligence | PARTIAL (see `docs/MASTER-IMPLEMENTATION-MATRIX.md` 21.x, 23.x) |
| C. Cards and collections | Badge Planner, Booster Pack Planner, Inventory Manager, DLC and Ownership Tracker | PARTIAL |
| D. Game collection | Wishlist Watch, Workshop Watch, Achievement Tracker, collections, Review Pulse, Deck and Linux Explorer, Community Game Database | PARTIAL: Review Pulse and Deck Explorer parsers known only from synthetic data |
| E. Tools and integrations | Hosting Advisor, Game Storage Manager, Game Save Manager, Workflow Studio, Local Integration Bridge, Fleet Manager, Knowledge Base, Reports Studio | PARTIAL: see the "what is not there" table in `docs/NEW-MODULES-MATRIX.md` |

The spec says a later stage does not allow skipping a feature. Nothing was dropped; what is missing is listed per module in `docs/NEW-MODULES-MATRIX.md` and per section in `docs/MASTER-IMPLEMENTATION-MATRIX.md`.

## Not done yet, in order of what unlocks the most

1. A destination broker (so the Integration Bridge and Notification providers can send).
2. Module event subscription (push into a module), which Workflow Studio needs to run anything.
3. A shared metadata API for modules, so Game Hub, Store Explorer and Deck Explorer stop keeping their own copy.
4. Memory and CPU limits per module and per-module metrics.
5. Pairing, API v2 and mTLS for Fleet Manager.
6. Checking the Review Pulse and Deck Explorer parsers against live Steam answers.
