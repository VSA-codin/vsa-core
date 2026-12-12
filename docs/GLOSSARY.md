<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Glossary

- **Account label**: the masked login name shown in logs (`va***d`).
- **Audit log**: the tamper-evident record of security operations (`vsa-idle audit`).
- **Broker**: the one place in Core that does something on a module's behalf (network, file reading, events, destinations), with limits.
- **Capability**: a permission a module can be granted.
- **Destination**: an address you added for modules to deliver signed messages to.
- **Event**: a small local message with fixed fields (for example `backup.verification.completed`).
- **Grant**: your approval of a capability for one module.
- **Isolation**: running a module in its own process with only what it needs (Linux with bubblewrap).
- **Module**: a page in the panel with its own small server.
- **Panel**: the local web page ("Control center").
- **Quarantine**: an account hidden from every module.
- **Strict Offline**: no connection to anything outside this machine.
- **Vault**: the keys that seal tokens, passwords and sessions; kept outside the data folder.
