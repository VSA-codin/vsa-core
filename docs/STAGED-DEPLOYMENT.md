<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Staged deployment (spec 12.55)

Status: **NOT RUN. Procedure only; nothing automated, no canary rollout.**

1. Build, run `npm test` and `npm run check`, then `node scripts/make-manifest.js` and `scripts/build-release.js`.
2. Install on a TEST instance (own folders, see MULTI-INSTANCE.md) with only invented or one spare account. Run `doctor`, `conformance run all`, `privacy-lab`, `scorecard run all`.
3. Take a backup that you have opened once with `drill` (recovery drill) before touching the live instance.
4. Deploy to the live instance with `deploy/deploy.sh`; run `doctor`. `deploy.sh` leaves the previous version in the folder it names at the end ("The previous version is in ...") so you can go back by hand; it does not roll back by itself.
5. Watch the panel's account health for a day before adding more accounts to the new version.
There is no automatic canary, no gradual percentage rollout and no automatic rollback on a health signal.
