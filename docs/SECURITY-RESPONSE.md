<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Security response (spec 12.51)

Status: **PARTIAL. This is a written process. No independent security review has been done.**

## Reporting
Report a vulnerability privately to the maintainer with GitHub private vulnerability reporting (Security tab), or through the contact named in `SECURITY.md`. Do not include real secrets: use the support bundle (`vsa-idle support-bundle`), which shows a preview and sends nothing itself.

## Handling (target steps, not promised times)
1. Confirm and reproduce with synthetic data (`module-kit`, `replay`, `privacy-lab` help).
2. Classify the effect: secret disclosure, isolation break, update/integrity break, availability, other. Record it in `security-exceptions.json` when a known gap must stay for a while (owner, reason, expiry; the check fails on an expired entry).
3. Fix with a regression test that fails before the fix. Add the fuzz seed or lab scenario if it applies.
4. Release with a CHANGELOG entry that says what was wrong and who was affected. Add the release to `release-log.json`.
5. Tell affected users with the incident playbooks (`vsa-idle incident list`): they name rotation, quarantine and review steps.

## Honest limits
- One maintainer: no on-call, no guaranteed response time.
- No bug bounty, no third-party audit, no penetration test report. `scorecard` and `conformance` are our own checks.
- Advisories are not published to a feed; the CHANGELOG and `privacy-changes.json` are the record.
