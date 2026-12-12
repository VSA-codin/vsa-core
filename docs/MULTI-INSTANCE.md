<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Several instances on one machine (spec 12.53)

Status: **PARTIAL. A description check exists (`vsa-idle isolation check FILE`); no run was done with two live instances.**

Each instance needs its own: data folder (`VSA_IDLE_DIR`), key folder (`VSA_KEY_DIR`, outside the data folder), 2FA folder (`R4R_2FA_DIR`), web port (`web.port`). The best split is a separate operating-system user per instance; with one user, only the folders separate them.

`instances.json` example:
```
[{"name":"live","env":{"VSA_IDLE_DIR":"/srv/live/data","VSA_KEY_DIR":"/srv/live/keys","R4R_2FA_DIR":"/srv/live/r4r"},"port":8787,"user":"live"},
 {"name":"test","env":{"VSA_IDLE_DIR":"/srv/test/data","VSA_KEY_DIR":"/srv/test/keys","R4R_2FA_DIR":"/srv/test/r4r"},"port":8788,"user":"test"}]
```
It reports shared or nested folders, shared ports and a shared user (a risk, not a fault). It does not look at running processes and cannot stop one Steam account being used from two instances at once: do not add the same account to two instances.
