# Event-driven Example

Level 3: reads recent public Core events and publishes one.

- Version: 0.1.0
- License: MIT
- Author: VSA Core examples
- Works with Core: 0.100.0 or newer (module SDK 1)

## Permissions

- `events`: publish three public event types (30 a minute) and read recent public events; nothing is pushed into a module

## Data

Stores nothing.

No network.

## Install

```
node test/module.test.js                       # your own checks, no Core needed
vsa-idle module-kit check . --run            # scan + run against invented accounts
vsa-idle module pack . ../event-driven-0.1.0.zip   # a package with a digest
vsa-idle module verify-pack ../event-driven-0.1.0.zip --extract ../check
vsa-idle module add ../check
```

The module may not bring packages: there is no `node_modules`, so no lock file is needed. A scan is not a proof that a module is safe; read the code and the permissions before you install it.
