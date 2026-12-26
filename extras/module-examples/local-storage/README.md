# Local Storage and Export

Level 5: a small local file with export, import and wipe.

- Version: 0.1.0
- License: MIT
- Author: VSA Core examples
- Works with Core: 0.100.0 or newer (module SDK 1)

## Permissions

None. The module cannot read any account, statistic or file.

## Data

Stores a small file in the module data folder. Retention: Until you press Wipe or remove the module with --purge. See `privacy.json`.

No network.

## Install

```
node test/module.test.js                       # your own checks, no Core needed
vsa-idle module-kit check . --run            # scan + run against invented accounts
vsa-idle module pack . ../local-storage-0.1.0.zip   # a package with a digest
vsa-idle module verify-pack ../local-storage-0.1.0.zip --extract ../check
vsa-idle module add ../check
```

The module may not bring packages: there is no `node_modules`, so no lock file is needed. A scan is not a proof that a module is safe; read the code and the permissions before you install it.
