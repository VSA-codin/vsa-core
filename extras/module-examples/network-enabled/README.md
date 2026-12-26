# Network-enabled Example

Level 4: one Network Broker endpoint for one declared host.

- Version: 0.1.0
- License: MIT
- Author: VSA Core examples
- Works with Core: 0.100.0 or newer (module SDK 1)

## Permissions

- `network`: named endpoints of the Network Broker for hosts declared in the manifest and granted by you

## Data

Stores nothing.

Network: store.steampowered.com (through the Network Broker only). Public store details of one game, only when you press Refresh.

## Install

```
node test/module.test.js                       # your own checks, no Core needed
vsa-idle module-kit check . --run            # scan + run against invented accounts
vsa-idle module pack . ../network-enabled-0.1.0.zip   # a package with a digest
vsa-idle module verify-pack ../network-enabled-0.1.0.zip --extract ../check
vsa-idle module add ../check
```

The module may not bring packages: there is no `node_modules`, so no lock file is needed. A scan is not a proof that a module is safe; read the code and the permissions before you install it.
