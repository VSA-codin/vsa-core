# Hello Module

Level 1: a page and one read-only route, no permissions.

- Version: 0.1.0
- License: MIT
- Author: VSA Core examples
- Works with Core: 0.100.0 or newer (module SDK 1)

## Permissions

None. The module cannot read any account, statistic or file.

## Data

Stores nothing.

No network.

## Install

```
node test/module.test.js                       # your own checks, no Core needed
vsa-idle module-kit check . --run            # scan + run against invented accounts
vsa-idle module pack . ../hello-module-0.1.0.zip   # a package with a digest
vsa-idle module verify-pack ../hello-module-0.1.0.zip --extract ../check
vsa-idle module add ../check
```

The module may not bring packages: there is no `node_modules`, so no lock file is needed. A scan is not a proof that a module is safe; read the code and the permissions before you install it.
