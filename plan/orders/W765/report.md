# W765 report

## Execution record

- Status: complete; no commit created.
- Requested model/effort: `gpt-6-luna`, `xhigh` per W765.
- Returned model/effort: unavailable from the Codex execution surface.
- Protocol: direct worktree execution from the W765 order; no separate Astra, Opus, or Agent.Space request was made.
- Authority: Opus director dispatch under the standing user statement recorded in W765.
- Request/response identifiers and exact token usage: unavailable; no separate routed model call was made.
- Starting HEAD: `bd7e299d7fa282541496a1e2a78a986eae6bd862`.
- Blockers: none.
- Next permitted action: return this worktree and report to the Opus director for integration review.

## Implementation

- Moved the W727 evaluator into `build/tools/lib/engine_pulse.mjs`; `plan/tools/stage_pulse.mjs` now re-exports it and retains the existing `--follow` output.
- Replaced the plan-local P05 config with `build/config/engine_pulse_policy.json`. The P05 profile values and basis strings are copied unchanged; every production and authoring map stage resolves to an explicit or default profile.
- Added typed stage and engine probes for provider route health, Claude bridge registration and wait, disk reserve, stale journal lock, provider rate-limit share, reuse misses, unit/output progress, stage budgets, and pulse tick duration. Unreadable signals produce `UNKNOWN` faults.
- Wired one pulse tick after each autopilot watch pass, including failed supervisor passes. It writes transition-only, deduplicated alert rows and the latest snapshot under `build/runtime/pulse/`; stage-scoped ALERT transitions write a repair brief. The pulse does not change job state.
- Added EnginePulseV1 and EnginePulseAlertV1 schemas and offline fixture coverage. Alert persistence uses secret redaction.

## Changed paths

- `build/tools/autopilot.mjs`
- `build/tools/lib/engine_pulse.mjs`
- `build/config/engine_pulse_policy.json`
- `build/schemas/EnginePulseV1.schema.json`
- `build/schemas/EnginePulseAlertV1.schema.json`
- `build/tools/test_w765_engine_pulse.mjs`
- `plan/tools/stage_pulse.mjs`
- `plan/tools/stage_pulse.config.json` (deleted)
- `plan/orders/W765/report.md`

No changes were made to `build/tools/lib/gate_file_tiers.mjs`, `build/config/affected_tests.json`, `build/config/rule_registry.json`, or `package.json`.

## Shared-file rows for director review

Suggested `build/config/affected_tests.json` entries (not applied under this order):

```json
[
  {"path":"build/tools/autopilot.mjs","tests":["build/tools/test_w765_engine_pulse.mjs","build/tools/test_autopilot_drain.mjs","build/tools/test_autopilot_omniroute_start.mjs","build/tools/test_autopilot_workflow_resume_integration.mjs"]},
  {"path":"build/tools/lib/engine_pulse.mjs","tests":["build/tools/test_w765_engine_pulse.mjs","plan/tools/test_stage_pulse.mjs","plan/tools/test_director_watch.mjs"]},
  {"path":"build/config/engine_pulse_policy.json","tests":["build/tools/test_w765_engine_pulse.mjs","plan/tools/test_stage_pulse.mjs"]},
  {"path":"build/schemas/EnginePulseV1.schema.json","tests":["build/tools/test_w765_engine_pulse.mjs"]},
  {"path":"build/schemas/EnginePulseAlertV1.schema.json","tests":["build/tools/test_w765_engine_pulse.mjs"]},
  {"path":"plan/tools/stage_pulse.mjs","tests":["plan/tools/test_stage_pulse.mjs","plan/tools/test_director_watch.mjs"]}
]
```

No gate-tier entry is proposed because these files add observability and its schema checks, without changing gate decisions. No new rule-registry row is proposed because this order adds no new production authorization or policy invariant. No package-script row is needed; acceptance invokes the new test directly with Node.

## Validation

- `node build/tools/test_w765_engine_pulse.mjs` — PASS.
- `node plan/tools/test_stage_pulse.mjs` — PASS.
- `node plan/tools/test_director_watch.mjs` — PASS.
- `npm.cmd run test:affected -- --base HEAD` — PASS, 15 passed, 0 failed.
- `git diff --check` — PASS.

The affected runner reported an incomplete cache trace for `build/tools/test_resume_anytime.mjs` because external npm paths were unreadable. It reran that test and reported PASS.

## Evidence hashes

SHA-256 of final implementation artifacts:

- `build/tools/autopilot.mjs`: `83EBF3D43219D3C969BF214178DCF3E9D1D9C155AE74DAA7FBC4E9FEAC93E6BF`
- `build/tools/lib/engine_pulse.mjs`: `7080CBB37A3AB72A1DD577C72093EAFBEE40B70DC2C5037D4B10CAAE0ED542C1`
- `build/config/engine_pulse_policy.json`: `ADE3392E68C4D24BEC021D2DC43104B86D53D4F36F7B6B4E27C60B65723D732C`
- `build/schemas/EnginePulseV1.schema.json`: `092CDC4591CCB06B6B180F7B0B014971B52D6AFD16356E4B15F87F7E0990D925`
- `build/schemas/EnginePulseAlertV1.schema.json`: `58D527AF49B1854F3D12A2F665968E789408DE74B49861B798B4A4EAB50F9065`
- `build/tools/test_w765_engine_pulse.mjs`: `ED29E7FEC6F6735B4465D21DA0EA56273E4F3C3A31A318E8010BA5802A279B05`
- `plan/tools/stage_pulse.mjs`: `682D789DD4C28A72238233C2C23005A4D3DB341B9EAE2F8BE21915D2B2427A9A`
