# W705d implementation report

## Result

Updated the nine named tests to use frozen fixtures or code/config enforcement, added the live-state trace guard and its test, and replaced the P04 CPU timing threshold with deterministic work counts. All edits and fixture files are inside W705d. No registry or affected-test configuration files were edited; proposed JSON for collection is below.

## Proof preserved

| Test | Before | After |
| --- | --- | --- |
| `test_w690f_claim_sources.mjs` | Audited the retained EP001 claim package, required the same source and claim violations, and checked that package reads did not mutate it; it loaded the live channel path from `process.cwd()`. | Copies the four required files from `fixtures/w705d/ep001-package` into its own temp root, verifies their frozen manifest hashes, and runs the same claim audit and read-only hash check. The audit still reports fifty verified claims and thirty-seven two-source violations. |
| `test_w358_p04_p06_real.mjs` | Proved adopted qualification admits the expected seven free documented routes and missing lineage admits none, using the shared fixture builder that compared receipt bytes with the mutable checkout. | Uses a W705d adapter that stages committed W287 receipt blobs in a per-test temp root before invoking the same adopted-channel fixture builder. The route census and missing-lineage assertions are unchanged. |
| `test_provider_qualification_genesis.mjs` | Proved generation-zero export, exact unqualified rows, refusal of invalid lineage states, and valid migration to later generations; its shared fixture builder compared W287 receipts with mutable checkout files. | Uses the committed-receipt fixture adapter. The same seven genesis, refusal, and lineage tests pass. |
| `test_provider_qualification_release.mjs` | Proved negative inventory, snapshot and successor validation, expiry boundaries, release lineage checks, receipt mutation refusals, and stale projection rejection; fixture creation compared W287 receipts with mutable checkout files. | Uses the committed-receipt fixture adapter and resolves repository inputs relative to the test file. All fifteen proof-boundary and integration cases remain unchanged and pass. |
| `test_provider_revalidation.mjs` | Proved receipt reuse windows, credential-change refusal, and P04 preflight derivation with W287 receipts supplied by the shared fixture builder. | Uses the committed-receipt fixture adapter; all three assertions pass with the same behavior. |
| `test_w593_lineage_incremental.mjs` | Proved warm lineage reads scale across one, five, and twelve releases and reject stale cache state; fixture creation compared W287 receipts with mutable checkout files. | Uses the committed-receipt fixture adapter; both warm-read scaling and anchored-prefix/stale-cache tests pass. |
| `test_p04_frontier_scale.mjs` | Proved checkpoint scaling and at least five times faster cached replay using a CPU-time ratio vulnerable to machine load. | Keeps the same cached replay and memo-hit assertions, and compares deterministic fetch/parse counts. The recorded result is forty thousand baseline operations, four thousand cached operations, and thirty-six thousand avoided (ten times). |
| `test_audio_source_classes.mjs` | Checked AI33 approval and authority by reading the prose decision row from `DECISIONS.md`. | Checks the source-class registry with its validator, verifies the configured authority statement hash and prepaid class, and retains the AI33 music classification assertions. |
| `test_w467_p09_readiness.mjs` | Checked AI33-only music approval by reading the prose decision row from `DECISIONS.md`. | Checks the source-class registry with its validator, verifies the configured authority hash and episode ceiling, and retains the music classification assertions. Its scratch fixture now uses the test temp-root helper. |

The new `test_live_state_guard.mjs` recognizes the declared W287 receipt, `.tmp` (excluding `.tmp/t`), build runtime, global inventory, and external channel path families. `test_w705d_no_live_state.mjs` reads cache records and trace sets through `affected_tests.mjs`, checks the nine named tests, and prints a skip line when a current canonical trace is unavailable.

## Validation

- All nine named tests passed from W705d and when launched with W705d test paths from the engine-root working directory.
- `node build/tools/test_w705d_no_live_state.mjs` passed. No current canonical trace was available for the nine tests in this worktree, so it reported all nine as skipped as specified; its pattern self-checks passed.
- `git diff --check` passed.
- `git diff --stat` contains changes only to named test files. New fixtures and guard files are under the order's allowed fixture/new-file paths; the report is the requested output.

## Rule registry row for collection

```json
{
  "id": "tests-read-no-live-state",
  "statement": "Tests build their fixtures in their own temp roots and never read live repository or channel state (live W287 receipts, .tmp, build/runtime, audit inventories, channel directories).",
  "source": "W705c and the 2026-10-21 main-root run: live-state reads failed tests in main and re-ran the slowest tests on every receipt refresh",
  "enforcement": [
    {
      "kind": "guard",
      "file": "build/tools/lib/test_live_state_guard.mjs",
      "symbol": "liveStateReads"
    },
    {
      "kind": "test",
      "file": "build/tools/test_w705d_no_live_state.mjs",
      "symbol": "test_w705d_no_live_state"
    }
  ],
  "status": "enforced"
}
```

## Affected-test mapping rows for collection

```json
[
  {
    "path": "build/tools/fixtures/w705d/manifest.json",
    "tests": [
      "build/tools/test_w690f_claim_sources.mjs",
      "build/tools/test_w358_p04_p06_real.mjs",
      "build/tools/test_provider_qualification_genesis.mjs",
      "build/tools/test_provider_qualification_release.mjs",
      "build/tools/test_provider_revalidation.mjs",
      "build/tools/test_w593_lineage_incremental.mjs"
    ]
  },
  {
    "path": "build/tools/fixtures/w705d/ep001-package/**",
    "tests": ["build/tools/test_w690f_claim_sources.mjs"]
  },
  {
    "path": "build/tools/fixtures/w705d/w287-receipts/**",
    "tests": [
      "build/tools/test_w358_p04_p06_real.mjs",
      "build/tools/test_provider_qualification_genesis.mjs",
      "build/tools/test_provider_qualification_release.mjs",
      "build/tools/test_provider_revalidation.mjs",
      "build/tools/test_w593_lineage_incremental.mjs"
    ]
  },
  {
    "path": "build/tools/fixtures/w705d/adopted_provider_channel.mjs",
    "tests": [
      "build/tools/test_w358_p04_p06_real.mjs",
      "build/tools/test_provider_qualification_genesis.mjs",
      "build/tools/test_provider_qualification_release.mjs",
      "build/tools/test_provider_revalidation.mjs",
      "build/tools/test_w593_lineage_incremental.mjs"
    ]
  },
  {
    "path": "build/tools/lib/test_live_state_guard.mjs",
    "tests": ["build/tools/test_w705d_no_live_state.mjs"]
  },
  {
    "path": "build/tools/test_w705d_no_live_state.mjs",
    "tests": ["build/tools/test_w705d_no_live_state.mjs"]
  },
  {
    "path": "build/tools/lib/canonical_test_cache_inputs.mjs",
    "tests": ["build/tools/test_w705d_no_live_state.mjs"]
  },
  {
    "path": "build/tools/affected_tests.mjs",
    "tests": [
      "build/tools/test_affected_tests_pool.mjs",
      "build/tools/test_affected_tests_pool_identity.mjs",
      "build/tools/test_affected_tests_pool_shared.mjs",
      "build/tools/test_affected_tests_pool_runner.mjs",
      "build/tools/test_w705d_no_live_state.mjs"
    ]
  },
  {
    "path": "build/tools/lib/engine_tree.mjs",
    "tests": [
      "engine/tests/publish_media_flow_gate.test.mjs",
      "build/tools/test_w705d_no_live_state.mjs"
    ]
  }
]
```
