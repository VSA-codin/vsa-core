<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Troubleshooting

Start with `vsa-idle doctor`. Each line is OK, WARN or FAIL and says what to do. Exit code 1 means a FAIL.

| What you see | What it usually means | What to do |
|---|---|---|
| Service stops and does not restart, exit code 78 | Steam no longer accepts the saved login | `vsa-idle login ACCOUNT`, then start the service |
| `Node.js ... is not supported` | Node older than 22.13, or an odd-numbered release | install a 22 or 24 LTS, or 26+ |
| Panel does not open | it listens on `127.0.0.1` only | use an SSH tunnel; get the token with `vsa-idle web-token` |
| A module is "off" and the reason mentions isolation | no `bwrap`, or the platform has no backend | `vsa-idle sandbox`; see [LINUX.md](LINUX.md) |
| `restore` refuses | the service is running, or the password is wrong | stop it first; use `backup-verify` to test the password |
| A file in the data folder is reported damaged | power cut or disk problem | `vsa-idle db-check`, then `db-repair` (it shows a plan first) |
| Game pictures are letter tiles | the picture servers did not answer | read the WARN in `doctor` |
| You are not sure the program is intact | a file changed | `vsa-idle integrity`; compare with [RELEASE-VERIFICATION.md](../RELEASE-VERIFICATION.md) |

To ask for help without leaking secrets: `vsa-idle support-bundle` makes a report with logins masked, and `vsa-idle scan-secrets` checks a text before you post it. Read the bundle before you send it.
