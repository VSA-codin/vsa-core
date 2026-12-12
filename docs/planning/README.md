<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Planning documents

Two sets of notes written in Polish for the people (and the assistants) who work on VSA Core. They are plans, not promises, and they are kept here unchanged so that anyone can read them.

| File | What it is | Where it stands (0.48.0) |
|---|---|---|
| [VSA-SECURITY-AND-COMMUNITY-ROADMAP.md](VSA-SECURITY-AND-COMMUNITY-ROADMAP.md) | Security, privacy and community roadmap, written against 0.32.0. Its first stage is an audit and a report, with no code changes. | **Not started.** The audit has not been run and nothing in it is implemented. It does not describe the current code: check each claim against the code of the version you use. |
| [module-ideas/](module-ideas/00-INDEX.md) | Eight module specifications (Farm Insights, Stats Studio, Account Diary, Rotation Presets, Resource History, Steam Store Explorer, Steam News Watch, Card Market Watch). | The eight modules exist in `modules/` (see the [changelog](../../CHANGELOG.md)). The text says "not implemented yet" because it was written before they were; the specifications themselves are unchanged. |

The rules in the roadmap (no telemetry, no account on a server of ours, nothing leaves the machine without a visible reason) are the same rules the rest of this repository follows; see [SECURITY.md](../../SECURITY.md) and the [README](../../README.md).
