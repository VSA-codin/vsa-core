<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Modules shipped with VSA Core

A module is a page in the panel with its own small server. Modules start with **no permission**. What each may do is listed here from its `module.json` and kept equal by a test (see [NEW-MODULES-MATRIX.md](NEW-MODULES-MATRIX.md) for the detail per module). Permissions: `farmRead`, `statsRead`, `accountStatusRead`, `resourceRead`, `fileRead` (read-only views), `events`, `network`, `deliver` (brokered: every use goes through a Core broker with limits).

| Module | Permissions |
|---|---|
| Account Diary | accountStatusRead |
| Achievement Tracker | none |
| Badge Planner | none |
| Card Market | network, events |
| Community Game Database | none |
| Steam Deck & Linux Explorer | network |
| DLC & Ownership Tracker | none |
| Farm Insights | farmRead |
| Farm Intelligence | farmRead, accountStatusRead, resourceRead |
| Fleet Manager | none |
| Game Hub | network, events |
| Game Save Manager | fileRead |
| Game Storage Manager | fileRead, resourceRead |
| Hosting Advisor | farmRead, resourceRead |
| Local Integration Bridge | deliver |
| Inventory Manager | none |
| Personal Knowledge Base | none |
| Shareable Reports Studio | none |
| Resource History | resourceRead |
| Review Pulse | network |
| Rotation Intelligence | farmRead, resourceRead |
| Presets | none |
| Stats Studio | statsRead |
| News Watch | network, events |
| Store Explorer | network |
| Workflow Studio | none |
| Workshop Watch | none |

## Network modules

A module with `network` names the hosts and endpoints in its manifest; the Network Broker allows only those, resolves each host and refuses non-public addresses, follows no redirects, and keeps rate limits. See [NETWORK-BROKER.md](NETWORK-BROKER.md). **No network module has been checked against the live site by the author** (no network access where they were written); their parsers are tested on synthetic samples only.

## Delivery to your own address

`deliver` is the only way a module's message leaves the machine for an address. You add the address yourself:

```
vsa-idle destination add NAME https://example.org/hook --events steam.news.item.detected --yes
vsa-idle destination list
vsa-idle destination test NAME --yes
vsa-idle destination remove NAME
```

The address is sealed with the Vault (a webhook address can hold a token) and never shown again. A module can only name a destination, hand over a JSON message of at most 8 KB with signature headers, and read the HTTP status. It cannot choose an address, a method, a port or other headers. Core refuses non-public addresses (unless you add the destination with `--allow-private`, which still never allows the cloud-metadata range), follows no redirects, limits sends (30 a minute per destination, 10 per module), refuses everything under Strict Offline, and writes an audit line with the name and event only. Only a module shipped with the program may hold `deliver`. Local Integration Bridge is the only one that uses it: put the destination's name in an outgoing integration.

## Modules from outside

Only read-only permissions (`farmRead`, `statsRead`, `accountStatusRead`) can be given to a module you add from a folder, and it runs only where the isolation exists (Linux with bubblewrap). See [MODULE-DEVELOPMENT/README.md](MODULE-DEVELOPMENT/README.md) and [MODULE-ECOSYSTEM.md](MODULE-ECOSYSTEM.md).
