# W753c implementation report

## Execution record

- Order: W753c, implementation, isolated worktree only.
- Base HEAD: `6b590ed056afecaac263634065ad7259aa9a297d`.
- Requested route: `gpt-6-luna`, xhigh, as stated in the order. Returned route/effort, request and response identifiers, and exact usage were unavailable to this executor.
- Protocol: isolated lane worktree dispatched through `plan/tools/lane.sh`, per the order. Authority: the W753c order under the user statement dated 2026-09-28. Execution host: Codex.
- Request/response identifiers: unavailable. Exact input/output usage: unavailable. No packet governance was edited, no production action was run, and no commit was made.
- Result: census implemented; proven superseded modules and dedicated tests removed; accepted tests and exact protected rows for collection are recorded below.

## Changed paths

- Added: `build/config/wiring_census_allowlist.json`, `build/tools/test_w753c_wiring_census.mjs`, and this report.
- Modified configuration: `build/config/generated_image_profile.json`, `build/config/provider_rate_limits.json`, `build/config/provider_registry.json`, `build/config/render_backends.json`, and `build/config/worker_orchestration.json` received only the disabled-reason fields listed below.
- Modified code/tests: `build/tools/lib/hardening_test_catalog.mjs`, `build/tools/legacy/test_w29_vis.mjs`, `build/tools/test_alignment_gate.mjs`, `build/tools/test_hoover_retained_hashes.mjs`, `build/tools/test_idempotency_keys.mjs`, and `build/tools/test_sot_phase_a.mjs`.
- Deleted files are enumerated in the disposition table and dedicated-test list below.

## Deleted items and reachability proof

Before removal, the census graph was rooted from package script module paths and `build/config` module strings. Every module below was outside that graph. Repository searches found no production import, package script, or `build/config` module reference to these items. Any test-only references are named in the last column. `p_stage_gates.mjs` and its P00-P13 handlers remain; the deleted `stage_gates.mjs` was a separate unreachable module.

| Deleted item | Proof and related test cleanup |
| --- | --- |
| `build/tools/lib/asset_manifest.mjs` | No package/config root or non-test import; no dedicated test or persistent fixture found. |
| `build/tools/lib/film_restore.mjs` | No package/config root or non-test import. Removed the film-restore assertions from `legacy/test_w29_vis.mjs`, corrected its stale relative helper imports so remaining checks resolve, and retained the other media tests. |
| `build/tools/lib/review_funnel.mjs` | No package/config root or non-test import; deleted its dedicated `test_review_funnel.mjs`. |
| `build/tools/lib/s15_current_batch_continuation.mjs` | No package/config root or non-test import; no dedicated test or persistent fixture found. |
| `build/tools/lib/sot_captions.mjs` | Only test consumer was `test_sot_phase_a.mjs`; removed its caption-track assertions while retaining the other SOT tests. |
| `build/tools/lib/sot_safety.mjs` | Only test consumer was `test_sot_phase_a.mjs`; removed its safety and evidence-manifest assertions while retaining the other SOT tests. |
| `build/tools/lib/stage_gates.mjs` | Only test consumer was `test_alignment_gate.mjs`; removed calls to its helpers and kept the independent P02/P03-P12 execution-map checks. |
| `build/tools/lib/voice_isolation.mjs` | Only consumer was the dedicated legacy `test_sot_voice_isolation.mjs`, which was deleted. |
| `build/tools/lib/performance_metrics.mjs` | No package/config root or non-test import; deleted its dedicated `test_performance_metrics.mjs`. W696d's `run_ledger.mjs` remains the current replacement. |
| `build/tools/lib/p_editorial_adapters.mjs` | No package/config root or non-test import. Its only remaining registration is a protected gate-tier row listed below. |
| `build/tools/lib/contact_sheet_observation.mjs` | No package/config root or non-test import; deleted its dedicated `test_contact_sheet_observation.mjs`. |
| `build/tools/lib/render_frontier.mjs` | No package/config root or non-test import; removed only its render-frontier cases from `test_idempotency_keys.mjs`, preserving page, candidate, allocation, and checkpoint cases. |
| `build/tools/lib/undefined_identifiers.mjs` | No package/config root or non-test import; its dedicated test and checker were deleted. The protected affected-test map still contains the deleted test path; see the collection rows below. |
| `build/tools/lib/w194_real_command_preload.mjs` | No package/config root or non-test import; no dedicated test or persistent fixture found. |
| `build/tools/lib/w260_baseline.mjs` | No package/config root or non-test import; deleted the W260 integration test and removed only W260 baseline cases from `test_hoover_retained_hashes.mjs`. Its independent file-digest and canonical-report-hash checks remain. |
| `build/tools/check_undefined_identifiers.mjs` | No package/config root or non-test import; its only test reference was in the deleted dedicated undefined-identifiers test. |
| `build/tools/freeze_w260_baseline.mjs` | No package/config root or non-test import; its only caller was the deleted W260 integration test. |
| `build/tools/reconcile_s15_verifier_exclusions.mjs` | No package/config root or non-test import; no dedicated test or persistent fixture found. |
| `build/tools/shadow_w472_stage_contracts.mjs` | No package/config root. Its only module consumer was the also-unrooted `shadow_w472_unit_reuse.mjs`, deleted with it. |
| `build/tools/shadow_w472_unit_reuse.mjs` | No package/config root or importer from a rooted module; deleted with its unrooted stage-contract helper. |
| `build/config/supervisor_side_lane.json` | Deleted as explicitly ordered: it was disabled and named only S12. `readSupervisorSideLaneConfig` returns `{enabled:false, stages:[]}` when the file is absent, so the retained supervisor code fails closed. Its protected gate-tier and rule-registry references remain listed for collection. |

Dedicated test files deleted: `build/tools/test_contact_sheet_observation.mjs`, `build/tools/test_performance_metrics.mjs`, `build/tools/test_review_funnel.mjs`, `build/tools/test_undefined_identifiers.mjs`, `build/tools/legacy/test_sot_voice_isolation.mjs`, and `build/tools/legacy/test_w260_integration.mjs`.

No persistent fixture was used only by those deleted tests. Their fixtures were created under temporary test directories. The shared `build/tools/fixtures/w358_real/production/jobs/titanic-works-v1/job.json` remains as historical, hash-bound rehearsal data; its old engine input hash map names several removed modules, but it does not import or dispatch them.

## Kept candidate items

| Kept item | Reason it remains |
| --- | --- |
| `build/tools/lib/acquisition_proof.mjs` | `build/config/staleness_reconciliation.json` names `acquisition_proof.mjs` as the owner for the historical acquisition-proof rule. The census recognizes this bare module string as a config root. |
| `build/tools/lib/s15_evidence_repair.mjs` | Multiple `build/config/failure_policy.json` rows register this module; `emit_s15_verifier_repair_work_order.mjs` also imports it. |
| `build/tools/emit_s15_verifier_repair_work_order.mjs` | Registered by path in `build/config/failure_policy.json`; kept with its registered repair module. |
| `build/tools/accept_s15_s30_workstation.mjs` | Registered by path in `build/config/failure_policy.json`. |
| `build/tools/qualify_s15_s30_release_candidate.mjs` | The retained workstation-acceptance module invokes this qualification entrypoint. |
| `build/tools/lib/gemini_review_scheduler.mjs` | Registered by path in `failure_policy.json` and `rule_registry.json`, and used by the Gemini routing tests. |
| `build/tools/lib/local_vision.mjs` | Registered by path in `failure_policy.json` and covered by its retained typed-operation tests. |
| `build/tools/lib/openrouter_shadow.mjs` | Registered by path in `failure_policy.json` and covered by its retained shadow-analysis tests. |
| `build/tools/shadow_s15.mjs` | The protected `affected_tests.json` map names this executable. |
| `build/tools/lib/supervisor_side_lane.mjs` and `supervisor_side_lane_lease.mjs` | Reachable from the autopilot/stage runner. The runtime modules remain; the deleted disabled S12 config now resolves to their built-in disabled default. |

The allowlist contains 89 individually named rows, each with non-empty `path`, `reason`, and `owner`: 86 maintenance, authoring, fixture, or qualification entries owned by W753c, plus the three in-flight W753 modules below.

| In-flight module | Owner | Reason |
| --- | --- | --- |
| `build/tools/lib/image_work_orders.mjs` | W753 | W753a checks and wires the transparent-image work-order path into P08 before deciding its disposition. |
| `build/tools/lib/look_layer.mjs` | W753 | W753a wires the look layer into P10. |
| `build/tools/lib/providers/ncei_access.mjs` | W753 | W753b builds and qualifies the NCEI adapter. |

## Disabled configuration reasons

The census exposed existing `enabled:false` rows without the required reason field. Added `disabledReason` text to those rows without changing any enabled flag:

- `generated_image_profile.json`: `ai33-api` and `pollinations-api`, binding user rule dated 2026-09-24.
- `provider_rate_limits.json`: deprecated `deepseek` and `alibaba` routes, user decision dated 2026-09-23.
- `provider_registry.json`: `trove` (missing `TROVE_API_KEY` and live validation pending), `gpt-image-2-codex` (route down and unqualified), `deepseek`, and `alibaba` (deprecated by user decision).
- `render_backends.json`: cloud rendering remains disabled pending the W752 director probe.
- `worker_orchestration.json`: focused qualification is required before free-model discovery is enabled.

## Protected rows for director collection

The order says not to edit `gate_file_tiers.mjs`, `affected_tests.json`, `rule_registry.json`, or `package.json`. They are unchanged in this worktree. Apply these exact removals/additions during collection.

### `build/tools/lib/gate_file_tiers.mjs`

Remove these existing rows:

```js
"build/config/supervisor_side_lane.json",
"build/tools/lib/p_editorial_adapters.mjs",
"build/tools/lib/voice_isolation.mjs",
"build/tools/lib/sot_captions.mjs",
"build/tools/lib/sot_safety.mjs",
```

Add these rows to `GATE_FILES_HARDCODED` so the census and its exception policy stay protected:

```js
"build/config/wiring_census_allowlist.json",
"build/tools/test_w753c_wiring_census.mjs",
```

### `build/config/affected_tests.json`

Remove this deleted test entry from the `build/tools/fetch_history_media.mjs` mapping:

```json
"build/tools/test_undefined_identifiers.mjs"
```

Remove this mapping row:

```json
{
  "path": "build/tools/test_undefined_identifiers.mjs",
  "tests": [
    "build/tools/test_undefined_identifiers.mjs"
  ]
}
```

Add this mapping row:

```json
{
  "path": "build/tools/test_w753c_wiring_census.mjs",
  "tests": [
    "build/tools/test_w753c_wiring_census.mjs"
  ]
}
```

### `build/config/rule_registry.json`

Remove this config-coverage row:

```json
{
  "file": "build/config/supervisor_side_lane.json",
  "tier": "HARDCODED"
}
```

Remove the rule `config-governance-supervisor-side-lane`:

```json
{
  "id": "config-governance-supervisor-side-lane",
  "statement": "build/config/supervisor_side_lane.json must remain in exactly one declared HARDCODED integrity tier and follow that tier's authorized update route.",
  "source": "build/config/CLAUDE.md: Every JSON file here must be registered in `lib/gate_integrity.mjs`. Static policy and validator data\nbuild/config/supervisor_side_lane.json: \"schemaVersion\": 1,",
  "enforcement": [
    {
      "kind": "gate",
      "file": "build/tools/lib/gate_integrity.mjs",
      "symbol": "GATE_FILES_HARDCODED"
    },
    {
      "kind": "validator",
      "file": "build/tools/lib/supervisor_side_lane.mjs",
      "symbol": "supervisor_side_lane.json"
    },
    {
      "kind": "test",
      "file": "build/tools/test_rule_registry.mjs",
      "symbol": "assertConfigTierCoverage",
      "assertion": "for (const file of configFiles.filter(file => /_policy\\.json$/.test(file))) assertPolicyConfigIsRegistered(file);"
    }
  ],
  "status": "enforced",
  "configTier": "HARDCODED"
}
```

Add this config-coverage row:

```json
{
  "file": "build/config/wiring_census_allowlist.json",
  "tier": "HARDCODED"
}
```

Add this enforcement rule:

```json
{
  "id": "w753c-wiring-census",
  "statement": "Every non-test module under build/tools and build/treatments is reachable from package scripts or build/config module strings, or has an allowlist row with a reason and owner; every enabled:false config row has a non-empty reason.",
  "source": "plan/orders/W753c/W753c.md: permanent wiring census acceptance.",
  "enforcement": [
    {
      "kind": "test",
      "file": "build/tools/test_w753c_wiring_census.mjs",
      "symbol": "W753c wiring census",
      "assertion": "Unreached modules need a valid allowlist row; enabled:false config rows need a non-empty disabledReason or reason."
    }
  ],
  "status": "enforced"
}
```

### `package.json`

No package script rows refer to deleted items; no package row needs removal. No new npm script is required because the test is in the critical hardening test catalog and is also run directly by the acceptance command.

## Validation

- `node build/tools/test_w753c_wiring_census.mjs` — PASS (759 non-test modules: 670 reachable, 89 documented exceptions; all existing `enabled:false` rows have reasons).
- `node build/tools/test_alignment_gate.mjs` — PASS.
- `node build/tools/test_sot_phase_a.mjs` — PASS.
- `node build/tools/test_hoover_retained_hashes.mjs` — PASS.
- `node build/tools/test_idempotency_keys.mjs` — PASS.
- `git diff --check` — PASS.
- `npm run test:affected -- --base HEAD` — PowerShell blocked the `npm.ps1` shim before the runner started. The Windows route `npm.cmd run test:affected -- --base HEAD` then stopped before executing tests: the protected affected-test override still points to deleted `build/tools/test_undefined_identifiers.mjs`. Remove the mapping rows above at director collection and rerun acceptance.
- `node build/tools/legacy/test_w29_vis.mjs` — FAIL before remaining checks: the legacy test expects the Real-ESRGAN runtime executable/model, which is unavailable in this worktree. Its film-restore cases were removed; the remaining test body is preserved.

The lane did not update protected gate tiers or re-pin any gate. Next permitted action: director collection of the protected rows above, followed by the affected-test acceptance run.

## Evidence hashes

- `build/tools/test_w753c_wiring_census.mjs`: `D5D54E8FB9BFA0D5783086C16AC0EFC4F5761552E60DAF5B864C28E39520079A`
- `build/config/wiring_census_allowlist.json`: `D608CF7537131824239E81E6C15723F14C393B9DBAF38CCCB988F405ED6D7E1F`
- `build/tools/lib/hardening_test_catalog.mjs`: `856BF0184AE4635EA8505C1B1982B52F37A3983BFF586DA1467A9AF3A3F07459`
