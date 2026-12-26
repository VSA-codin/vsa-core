<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Network Broker (0.44.0)

Panel modules do not open connections to the internet themselves. A module that needs public data asks the Network Broker in the main program (`src/network-broker.js`) for one **endpoint** from the catalog below. It never gives an address, a header, a cookie, a proxy or a port. The program builds the request, checks the address it connects to, limits time, size and rate, and returns the text of the answer.

## What the broker enforces

- HTTPS to port 443 of the host named in the catalog; the certificate is verified for that host name as usual.
- The host name is resolved by the program. **Every** answer must be a public, globally routable address. Loopback, private (RFC 1918), carrier-grade NAT, link-local (including the cloud metadata address `169.254.169.254`), multicast, reserved ranges, IPv6 unique-local and link-local, and every IPv6 form that merely wraps an IPv4 address (IPv4-mapped, IPv4-compatible, NAT64, 6to4, Teredo) are refused. One refused answer refuses the whole name.
- The connection goes to the address that was checked (no second lookup), with the host name kept for TLS and the `Host` header; the address of the socket is checked again once connected.
- Redirects are refused (the request is not repeated anywhere).
- A module can send only the parameters listed for the endpoint, validated by type, range, allowed values and text length (no control or direction characters). Unknown or extra parameters (`headers`, `Cookie`, `Authorization`, `host`, `port`, `proxy`, `url`, ...) are refused.
- Headers are fixed by the program: `User-Agent`, `Accept`, `Accept-Encoding: identity`. No cookies and no account data are ever attached.
- Limits per endpoint: time out, size of the answer, at least a minimum gap between requests, one request at a time per module and endpoint, four at once overall. A `429` pauses that module and endpoint (the `Retry-After` is honoured, at least a minute).
- The answer must be a plain (not compressed) response with the expected content type, valid JSON and the expected top-level shape; otherwise the module gets a readable `BAD_FORMAT` error.
- The log gets the module, the endpoint, the status and the time. Never the parameters or the answer.

A module declares the endpoints it uses in `module.json` (`"needs": ["network"]`, `"network": { "hosts": [...], "endpoints": [...], "reason": "..." }`). `hosts` is shown to you as the module's intention; the broker, not the list, is what enforces. **A module that does not ship with this program cannot use the broker at all (network: deny).**

## Catalog

| Endpoint | Request | Why | What is sent | Mode |
|---|---|---|---|---|
| `news.app` | `GET api.steampowered.com/ISteamNews/GetNewsForApp/v2/` | Public Steam news posts of one game. | the game id (appid) and how many posts | default for Steam News Watch |
| `store.search` | `GET store.steampowered.com/api/storesearch/` | Search of the public Steam store. | the search text you typed, a country code and a language | default for Steam Store Explorer |
| `store.reviews` | `GET store.steampowered.com/appreviews/{appid}` | Public review counts and the newest public reviews of one game (read only). The game id is part of the path. | the game id, a language, a filter and how many reviews | default for Review Pulse |
| `store.details` | `GET store.steampowered.com/api/appdetails` | Public store page data of one game. | the game id, a country code and a language | default for Steam Store Explorer |
| `market.priceoverview` | `GET steamcommunity.com/market/priceoverview/` | Public Steam Community Market price of one item (read only). | the game id, a currency code and the exact item name | default for Card Market Watch |

Every module is opt-in (`vsa-idle module enable <name>`); nothing here is contacted until you enable one and use its page or timer.

## What this does not do

The broker cannot stop a module that opens a socket by itself. A bundled module under the Node permission model alone still could (the permission model does not restrict the network). Only the system-level sandbox (`vsa-idle sandbox check`, bubblewrap with no network) removes the network from a module's process, and the bundled modules do not run in it yet. Modules from outside run only inside that sandbox and have no broker access. A test (`test/network-broker.test.js`) checks that no bundled module's code opens a connection, but this is a code check, not a process boundary.
