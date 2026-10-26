# W764 report — validation scorecard and canary capture

## Completion

Implemented the map-driven scorecard, append-only defect ledger, content-addressed canary capture, verification CLI, schemas, and fixture test. No files were staged or committed.

The scorecard reads stage ids from `production/AUTHORING_MAP.json` and `production/EXECUTION_MAP.json`. P stages require a current pointer-bound PASS receipt, a matching completion result, intact output hashes, a matching W528 wall-clock review, reuse audit evidence, and a configured in-budget duration. Authoring stages require successful current authoring state, intact declared output hashes, and a configured in-budget duration. Missing or malformed evidence fails closed.

The defect JSONL validates every row on write and read, redacts persisted values, rejects corrupt rows, and records fixes by appending a new snapshot for the same row id. Canary capture re-computes the requested pass and refuses anything except CLEAN; it copies text/JSON artifacts and narration MP3 only, and records stills/footage by content hash and provider/id recipe. Verification checks the manifest content address, all copied object hashes and sizes, and every media recipe.

## Tests

- PASS — `node build/tools/test_w764_validation_scorecard.mjs`
- PASS — `node build/tools/test_schema_check.mjs`
- PASS — `npm.cmd run test:affected -- --base HEAD`
  - `build/tools/test_architecture_regressions.mjs`
  - `build/tools/test_artifact_set_schema_sync.mjs`
  - `build/tools/test_w764_validation_scorecard.mjs`
  - Summary: 3 passed, 0 failed.
- PASS — `node --check` on the new library, both CLIs, and the fixture test.

PowerShell blocked the `npm` script shim under its execution policy; the equivalent `npm.cmd` command completed successfully.

## Blocker to a real CLEAN pass

`build/config/duration_budgets.json` has no A01–A06 budgets. The scorecard therefore reports `budget-missing` for authoring stages and will not produce CLEAN on a real channel until those budgets are added through an authorized config change. The fixture test supplies temporary budgets to exercise the CLEAN path; no production budget values were invented here.

## Shared-file rows for integration

These files were left untouched as ordered.

### `build/tools/lib/gate_file_tiers.mjs`

Propose `GATE_FILES_HARDCODED` entries for the scorecard gate, both CLIs, all three contract schemas, and their fixture test:

```text
build/tools/lib/validation_scorecard.mjs
build/tools/validation_scorecard.mjs
build/tools/canary_capture.mjs
build/tools/test_w764_validation_scorecard.mjs
build/schemas/ValidationScorecardV1.schema.json
build/schemas/ValidationDefectV1.schema.json
build/schemas/CanaryFixtureV1.schema.json
```

### `build/config/affected_tests.json`

Propose these rows. The existing `build/schemas/*.schema.json` mapping already selects `build/tools/test_artifact_set_schema_sync.mjs` for every new schema.

```json
{"path":"build/tools/lib/validation_scorecard.mjs","tests":["build/tools/test_w764_validation_scorecard.mjs"]},
{"path":"build/tools/validation_scorecard.mjs","tests":["build/tools/test_w764_validation_scorecard.mjs"]},
{"path":"build/tools/canary_capture.mjs","tests":["build/tools/test_w764_validation_scorecard.mjs"]},
{"path":"build/schemas/ValidationScorecardV1.schema.json","tests":["build/tools/test_w764_validation_scorecard.mjs"]},
{"path":"build/schemas/ValidationDefectV1.schema.json","tests":["build/tools/test_w764_validation_scorecard.mjs"]},
{"path":"build/schemas/CanaryFixtureV1.schema.json","tests":["build/tools/test_w764_validation_scorecard.mjs"]},
{"path":"build/tools/test_w764_validation_scorecard.mjs","tests":["build/tools/test_w764_validation_scorecard.mjs"]}
```

### `build/config/rule_registry.json`

Propose this row:

```json
{
  "id": "validation-scorecard-clean-pass",
  "statement": "Every mapped authoring and production stage must have current PASS evidence and be within its configured budget for a CLEAN validation pass; any intervention blocks CLEAN. Canary capture requires CLEAN, copies only text/JSON and narration audio, and records footage/stills as hashes with provider/id re-fetch recipes.",
  "source": "plan/orders/W764/W764.opus.md, decisions 1–4",
  "enforcement": [
    {"kind":"validator","file":"build/tools/lib/validation_scorecard.mjs","symbol":"computeValidationScorecard"},
    {"kind":"validator","file":"build/tools/canary_capture.mjs","symbol":"captureCanary"},
    {"kind":"validator","file":"build/tools/canary_capture.mjs","symbol":"verifyCanary"},
    {"kind":"test","file":"build/tools/test_w764_validation_scorecard.mjs","symbol":"W764 validation scorecard and canary fixtures PASS","assertion":"all-PASS pass is CLEAN; missing receipt, over-budget stage, and intervention block CLEAN; canary refuses non-CLEAN and verification detects tampering"}
  ],
  "status": "enforced",
  "configTier": "HARDCODED"
}
```

### `package.json`

Propose script line:

```json
"test:validation-scorecard": "node build/tools/test_w764_validation_scorecard.mjs",
```

## Worktree and evidence

- Starting HEAD: `838e4d4b73049279d5ebf85b2c4d0555708eb9f0`
- `git diff --stat` was empty because all implementation files were new and untracked; `git status --short` listed only the seven implementation paths before this report was written.
- SHA-256 evidence:

| Path | SHA-256 |
|---|---|
| `build/schemas/ValidationScorecardV1.schema.json` | `26bd04af5d80b9d0b640b762e68e9ce37fdac397f896d29ae46e63b928bf9f42` |
| `build/schemas/ValidationDefectV1.schema.json` | `f23820258350eeffa0b1122ff74367ab917e935189e5238c443ed757a2aef998` |
| `build/schemas/CanaryFixtureV1.schema.json` | `61f428896f625f22c2aee699890dfd85eb129dfdd268e8e9aad0d30b32659cba` |
| `build/tools/lib/validation_scorecard.mjs` | `6339cbc389c94e54c63276082bdc4f382290265546f132659ae8932ec8def9ba` |
| `build/tools/validation_scorecard.mjs` | `72e9f0998d672b5844174ae5a548269c6b35767e273280319c73f33ba0156cbb` |
| `build/tools/canary_capture.mjs` | `df34d8f3c71e872a14fb931133766f162aa972f125d08a38fe11971fb263b8dd` |
| `build/tools/test_w764_validation_scorecard.mjs` | `45f67adc55803911dac6c689ed4fa88a9c70328bee73291f8b2a8fb74dc94cd9` |

## Lane metadata

- Requested model/effort: `gpt-6-luna`, `xhigh`.
- Returned model/effort: exact serving route and effort telemetry unavailable in this session; host identity is Codex/GPT-6.
- Protocol: W764 work order; report format is Markdown as specified by the order.
- Authority mode: Opus-directed implementation under the work order and standing user authority; Codex execution host.
- Request/response identifiers: unavailable.
- Exact token usage: unavailable.
- Next permitted action: review/integrate the proposed shared-file rows and authorize measured A01–A06 budgets, then compute the real validation pass and capture its canary.
