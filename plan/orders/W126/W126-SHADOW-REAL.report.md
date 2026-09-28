**Shadow run: S30 closed** on the copied EP001 state, which was at S12 `FAILED_RETRYABLE`: 470 mocked candidates, 235 assignments, 50 scenes. The copied channel was untouched.

- **S10:** Empty owned-media inventory blocked the stage. It now accepts an empty array; a fixture regression covers it.
- **S13/S18:** The real plan’s 470 `items` rows describe 235 unique allocations. A shared adapter now converts and deduplicates them, rejecting conflicting intervals.
- **Copy size:** The runner omits `.git`, dependencies, transient `.tmp`, and files over 25 MiB. en-GB inputs passed.

Run with `node plan/tools/shadow_run.mjs titanic-works S12`. Report: `.tmp/shadow-runs/titanic-works-1790531412764/report.json`.

Focused tests and `npm.cmd run test:affected -- --base HEAD` passed (9 tests). S25 assembly and render evidence are mocked; no final MP4 is produced.