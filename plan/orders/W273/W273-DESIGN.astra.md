I’ll pin the three module APIs and existing schema/test conventions from the repository, then return a Luna-ready spec with no open implementation choices. I’ll treat the supplied plan as authoritative and retain only the order’s scope: identity, manifests, work-unit keys, and common errors.The supplied inventory confirms the relevant starting identity is in `build/tools/lib/stage_input_fingerprint.mjs:169-191`, while the current contracts and routing constraints are in `build/config/provider_contracts.json` and `build/config/llm_routing.json`. I’m checking the actual exports and schema style so the spec names concrete signatures rather than inventing parallel conventions.I’m also checking whether an earlier W273 diff exists in the worktree. If it is absent, the spec will state that no draft portion was retained rather than implying an unreviewed change was accepted.## 1. Decisions: every design choice made, one line each, with reason.

- **Approve W273 as a contracts-only implementation:** add content-addressed run identity, artifact manifests, work-unit keys, and common errors; do not migrate the supervisor or stages because those are explicitly out of scope.
- **Retain no prior draft code:** no prior W273 diff was supplied in the provided context, so no unreviewed draft change is accepted.
- **Use SHA-256 with lowercase hexadecimal and the `sha256:` prefix:** this matches the existing hash-bound identity model in `build/tools/lib/stage_input_fingerprint.mjs:169-191` and makes hashes self-describing.
- **Canonicalize JSON recursively:** sort object keys lexicographically, preserve array order, emit compact UTF-8 JSON, reject `undefined`, `NaN`, `Infinity`, functions, and `bigint`; this makes identity independent of object insertion order.
- **Use these identifiers:** `run-v1-<64 hex>`, `artifact-v1-<64 hex>`, and `work-v1-<64 hex>`; fixed prefixes prevent cross-domain identifier confusion.
- **Compute `runId` from all RunConfig identity fields except `runId`:** include episode, channel, engine commit, profile, policy, capability, delivery, provider-contract, input, and reasoning-effort hashes so any material run input produces a new run.
- **Use `reasoningEffort` values `medium` and `high` only:** `xhigh`, `max`, and every other value are schema-invalid under the production constraint.
- **Keep existing stage-fingerprint exports behavior-compatible:** W273 adds new content-addressed helpers without silently invalidating existing S05/S15 checkpoint identities; supervisor migration belongs to a later order.
- **Compute an artifact ID from the artifact bytes:** `contentHash` is the SHA-256 of the exact bytes, and `artifactId` is `artifact-v1-<contentHash>`; file paths and timestamps never affect content identity.
- **Sort `sourceHashes` before manifest creation:** source order is metadata, not identity, and must not create duplicate manifests.
- **Compute a work-unit key from `{runId, stageId, unitType, unitId, inputHashes, producerVersion}`:** attempts are excluded so retrying the same unit resumes the same key; `unitId` must include provider/query/page or other logical frontier identity where applicable.
- **Use exactly the approved common-error codes from `STAGE_PLAN.astra.md` section A:** unknown codes are schema-invalid and cannot be silently mapped.
- **Use exactly these retry classes:** `NONE`, `BACKOFF`, `DEFERRED`, `REPAIR`, and `TERMINAL`; each error code has the fixed class/action mapping specified in the Files section.
- **Always serialize `providerId`:** use a provider string for provider-specific failures and JSON `null` otherwise, preventing ambiguity between “not applicable” and “omitted.”
- **Reject unknown schema properties:** all three schemas use `additionalProperties: false` so Luna cannot invent identity or error fields.
- **Do not modify routing or provider configuration:** no Astra, Sol, Opus, Luna, provider key, or provider-route config changes are part of W273; lanes have no credentials and this order performs no live probes.
- **Run only direct Node tests in the lane:** child-process schema-registry and artifact-DAG suites run at director integration because lane sandbox `spawn` calls fail with `EPERM`, as documented in the director notes.

## 2. Files: each file to create/modify (real repo paths; tests are build/tools/test_*.mjs direct node files), and for each the exact functions/exports/config keys to add or change, with signatures and JSON schema fields.

- `build/tools/lib/stage_input_fingerprint.mjs`

  Add these named exports without removing or changing existing exports:

  ```js
  canonicalizeForHash(value: unknown): string
  sha256Hex(value: string | Uint8Array): string
  computeRunId(input: {
    episodeId: string,
    channelId: string,
    engineCommit: string,
    profileHash: string,
    policyHash: string,
    capabilitySnapshotHash: string,
    deliveryProfileHash: string,
    providerContractHashes: Record<string, string>,
    inputHashes: Record<string, string>,
    reasoningEffort: "medium" | "high"
  }): string
  createRunConfig(input: {
    episodeId: string,
    channelId: string,
    engineCommit: string,
    profileHash: string,
    policyHash: string,
    capabilitySnapshotHash: string,
    deliveryProfileHash: string,
    providerContractHashes: Record<string, string>,
    inputHashes: Record<string, string>,
    reasoningEffort: "medium" | "high"
  }): RunConfigV1
  ```

  `sha256Hex` returns `sha256:<64 lowercase hex characters>`. `computeRunId` canonicalizes the input and returns `run-v1-<64 lowercase hex characters>`. Map keys are sorted by `canonicalizeForHash`.

- `build/tools/lib/artifact_manifest.mjs`

  Add these named exports:

  ```js
  createArtifactManifest(input: {
    runId: string,
    producerStageId: string,
    producerVersion: string,
    artifactKind: string,
    mediaType: string,
    payloadSchema: {
      name: string,
      version: string
    },
    bytes: Uint8Array,
    sourceHashes: readonly string[]
  }): ArtifactManifestV1

  validateArtifactManifest(
    value: unknown
  ): { ok: true, value: ArtifactManifestV1 } | { ok: false, errors: string[] }
  ```

  `createArtifactManifest` computes `contentHash` from `bytes`, sorts and deduplicates `sourceHashes`, sets `artifactId` to `artifact-v1-${contentHashWithoutPrefix}`, and does not include paths, credentials, timestamps, or mutable URLs.

- `build/tools/lib/work_unit_key.mjs`

  Add these named exports:

  ```js
  createWorkUnitKey(input: {
    runId: string,
    stageId: string,
    unitType: string,
    unitId: string,
    inputHashes: Record<string, string>,
    producerVersion: string
  }): string

  isWorkUnitKey(value: unknown): boolean
  ```

  The key is `work-v1-<64 lowercase hex characters>` over the canonical JSON of the complete input object. `attempt` is deliberately absent from the signature.

- `build/schemas/RunConfigV1.schema.json`

  Add Draft 2020-12 schema with `$id` `build/schemas/RunConfigV1.schema.json`, `additionalProperties: false`, and these required fields:

  ```json
  {
    "schemaVersion": { "const": "RunConfigV1" },
    "runId": {
      "type": "string",
      "pattern": "^run-v1-[0-9a-f]{64}$"
    },
    "episodeId": { "type": "string", "minLength": 1 },
    "channelId": { "type": "string", "minLength": 1 },
    "engineCommit": { "type": "string", "minLength": 1 },
    "profileHash": {
      "type": "string",
      "pattern": "^sha256:[0-9a-f]{64}$"
    },
    "policyHash": {
      "type": "string",
      "pattern": "^sha256:[0-9a-f]{64}$"
    },
    "capabilitySnapshotHash": {
      "type": "string",
      "pattern": "^sha256:[0-9a-f]{64}$"
    },
    "deliveryProfileHash": {
      "type": "string",
      "pattern": "^sha256:[0-9a-f]{64}$"
    },
    "providerContractHashes": {
      "type": "object",
      "propertyNames": { "pattern": "^[a-z0-9][a-z0-9._-]*$" },
      "additionalProperties": {
        "type": "string",
        "pattern": "^sha256:[0-9a-f]{64}$"
      }
    },
    "inputHashes": {
      "type": "object",
      "propertyNames": { "pattern": "^[A-Za-z0-9][A-Za-z0-9._/-]*$" },
      "additionalProperties": {
        "type": "string",
        "pattern": "^sha256:[0-9a-f]{64}$"
      }
    },
    "reasoningEffort": {
      "type": "string",
      "enum": ["medium", "high"]
    }
  }
  ```

- `build/schemas/ArtifactManifestV1.schema.json`

  Add Draft 2020-12 schema with `$id` `build/schemas/ArtifactManifestV1.schema.json`, `additionalProperties: false`, and these required fields:

  ```json
  {
    "schemaVersion": { "const": "ArtifactManifestV1" },
    "artifactId": {
      "type": "string",
      "pattern": "^artifact-v1-[0-9a-f]{64}$"
    },
    "contentHash": {
      "type": "string",
      "pattern": "^sha256:[0-9a-f]{64}$"
    },
    "byteLength": {
      "type": "integer",
      "minimum": 0
    },
    "mediaType": {
      "type": "string",
      "pattern": "^[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*$"
    },
    "artifactKind": {
      "type": "string",
      "pattern": "^[a-z][a-z0-9._-]{1,63}$"
    },
    "runId": {
      "type": "string",
      "pattern": "^run-v1-[0-9a-f]{64}$"
    },
    "producerStageId": {
      "type": "string",
      "minLength": 1
    },
    "producerVersion": {
      "type": "string",
      "minLength": 1
    },
    "payloadSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": ["name", "version"],
      "properties": {
        "name": { "type": "string", "minLength": 1 },
        "version": { "type": "string", "pattern": "^V[0-9]+$" }
      }
    },
    "sourceHashes": {
      "type": "array",
      "uniqueItems": true,
      "items": {
        "type": "string",
        "pattern": "^sha256:[0-9a-f]{64}$"
      }
    }
  }
  ```

  Require `artifactId` to equal `artifact-v1-` plus the hexadecimal portion of `contentHash`; the JSON Schema alone may not express this equality, so `validateArtifactManifest` must enforce it.

- `build/schemas/CommonErrorV1.schema.json`

  Add Draft 2020-12 schema with `$id` `build/schemas/CommonErrorV1.schema.json`, `additionalProperties: false`, and these required fields:

  ```json
  {
    "schemaVersion": { "const": "CommonErrorV1" },
    "code": {
      "type": "string",
      "enum": [
        "SCHEMA_MISMATCH",
        "MISSING_FIELD",
        "AUTH_UNAVAILABLE",
        "RATE_LIMIT",
        "TRANSPORT_FAILURE",
        "PROVIDER_SHAPE_ERROR",
        "UNKNOWN_RIGHTS",
        "TECHNICAL_REJECT",
        "RELEVANCE_REJECT",
        "NO_COVERAGE",
        "CAPABILITY_UNAVAILABLE",
        "QUOTA_EXHAUSTED",
        "RENDER_FAILURE",
        "QA_FAILURE",
        "STALE_CHECKPOINT"
      ]
    },
    "stageId": { "type": "string", "minLength": 1 },
    "unitId": { "type": "string", "minLength": 1 },
    "providerId": {
      "type": ["string", "null"],
      "minLength": 1
    },
    "retryClass": {
      "type": "string",
      "enum": ["NONE", "BACKOFF", "DEFERRED", "REPAIR", "TERMINAL"]
    },
    "attempt": {
      "type": "integer",
      "minimum": 1
    },
    "inputHashes": {
      "type": "object",
      "propertyNames": { "pattern": "^[A-Za-z0-9][A-Za-z0-9._/-]*$" },
      "additionalProperties": {
        "type": "string",
        "pattern": "^sha256:[0-9a-f]{64}$"
      }
    },
    "recoveryAction": {
      "type": "string",
      "enum": [
        "NONE",
        "RETRY",
        "BACKOFF",
        "DEFER",
        "REPAIR_INPUT",
        "REQUALIFY_PROVIDER",
        "QUARANTINE_UNIT",
        "REJECT_UNIT",
        "BLOCK_RUN",
        "REOPEN_CHECKPOINT"
      ]
    },
    "message": {
      "type": "string",
      "minLength": 1
    }
  }
  ```

  Implement the fixed code mapping in `artifact_manifest.mjs` or a new helper is out of scope; therefore `CommonErrorV1` is schema-only in this order. Callers must supply these exact pairings:

  - `SCHEMA_MISMATCH`, `MISSING_FIELD` → `REPAIR` / `REPAIR_INPUT`
  - `AUTH_UNAVAILABLE` → `DEFERRED` / `DEFER`
  - `RATE_LIMIT` → `BACKOFF` / `BACKOFF`
  - `TRANSPORT_FAILURE`, `RENDER_FAILURE` → `BACKOFF` / `RETRY`
  - `PROVIDER_SHAPE_ERROR` → `TERMINAL` / `QUARANTINE_UNIT`
  - `UNKNOWN_RIGHTS`, `TECHNICAL_REJECT`, `RELEVANCE_REJECT` → `TERMINAL` / `REJECT_UNIT`
  - `NO_COVERAGE`, `CAPABILITY_UNAVAILABLE`, `QA_FAILURE` → `TERMINAL` / `BLOCK_RUN`
  - `QUOTA_EXHAUSTED` → `DEFERRED` / `DEFER`
  - `STALE_CHECKPOINT` → `REPAIR` / `REOPEN_CHECKPOINT`

- `build/tools/test_run_config.mjs`

  Create a direct Node test file. No child processes, provider calls, or credentials.

- `build/tools/test_work_unit_key.mjs`

  Create a direct Node test file. No child processes, provider calls, or credentials.

- `build/tools/test_common_error.mjs`

  Create a direct Node test file. No child processes, provider calls, or credentials.

- `build/config/llm_routing.json`, `build/config/provider_contracts.json`, `build/config/worker_orchestration.json`

  Do not modify these files and add no configuration keys. W273 introduces no production route and must not name `gpt-6-astra`, Sol, or any provider credential.

## 3. Steps: ordered, mechanical implementation steps.

1. Start from the W272 dependency baseline and inspect existing exports in `build/tools/lib/stage_input_fingerprint.mjs`; preserve every existing export and its current behavior.
2. Add recursive canonical JSON serialization and SHA-256 hashing to `stage_input_fingerprint.mjs`; reject unsupported values exactly as specified.
3. Add `computeRunId` and `createRunConfig`; sort map keys through the canonicalizer and validate the `medium`/`high` effort enum before returning.
4. Add `RunConfigV1.schema.json` with the exact fields, patterns, required list, and strict-property behavior above.
5. Add `createArtifactManifest` and `validateArtifactManifest`; hash the exact `Uint8Array`, sort/deduplicate source hashes, derive `artifactId`, and enforce the `artifactId`/`contentHash` relationship.
6. Add `ArtifactManifestV1.schema.json` with the exact fields and strict-property behavior above.
7. Add `createWorkUnitKey` and `isWorkUnitKey`; hash the complete canonical work-unit tuple and exclude retry attempt from the tuple.
8. Add `CommonErrorV1.schema.json` with the exact code, retry-class, recovery-action, and field enums above.
9. Add the three direct Node tests and make every assertion use deterministic fixed hashes and byte arrays; do not use current time, random values, environment keys, or network access.
10. Run the three direct tests and JavaScript syntax checks.
11. The director runs schema-registry validation against all three new schemas and full artifact-DAG validation against the new run, artifact, and work-unit identities; those child-process suites are integration-only because lane sandbox subprocesses fail with `spawn EPERM`.
12. Do not change supervisor persistence, execution ordering, provider contracts, model routing, treatment capability, production routes, or any stage consumer in this order.

## 4. Tests: each test file, its cases and the exact assertions; which suites the director runs at integration (child-process suites fail with spawn EPERM inside lanes).

- `build/tools/test_run_config.mjs`

  - Build a fixed valid input and assert `createRunConfig(input).schemaVersion === "RunConfigV1"`.
  - Assert `runId` matches `/^run-v1-[0-9a-f]{64}$/`.
  - Assert the returned `runId` equals `computeRunId(input)`.
  - Reorder `providerContractHashes` and `inputHashes`; assert the resulting `runId` is identical.
  - Change `profileHash`; assert the resulting `runId` differs.
  - Change one provider contract hash; assert the resulting `runId` differs.
  - Change one input hash; assert the resulting `runId` differs.
  - Use `reasoningEffort: "medium"` and `"high"`; assert both succeed.
  - Use `"xhigh"` and `"max"`; assert creation throws.
  - Pass an unsupported canonicalization value such as `undefined` or `NaN`; assert hashing throws.
  - Assert the generated object contains exactly the RunConfig fields listed in `RunConfigV1.schema.json`.

- `build/tools/test_work_unit_key.mjs`

  - Build a fixed valid tuple and assert the key matches `/^work-v1-[0-9a-f]{64}$/`.
  - Reorder `inputHashes`; assert the key is identical.
  - Change `runId`, `stageId`, `unitType`, `unitId`, `producerVersion`, and one input hash independently; assert each change produces a different key.
  - Add an external `attempt` value only to the test fixture, not the function input; assert retry attempts use the same key.
  - Assert `isWorkUnitKey(validKey) === true`.
  - Assert `isWorkUnitKey("run-v1-" + "0".repeat(64)) === false`.
  - Assert malformed, empty, and non-string values return `false`.

- `build/tools/test_common_error.mjs`

  - Construct one error for every one of the 15 approved codes; assert each code is accepted.
  - Assert each error contains `schemaVersion === "CommonErrorV1"`, non-empty `stageId`, non-empty `unitId`, `attempt >= 1`, a hash-only `inputHashes` object, a non-empty `message`, and an explicit `providerId` value or `null`.
  - Assert every allowed `retryClass` is accepted: `NONE`, `BACKOFF`, `DEFERRED`, `REPAIR`, `TERMINAL`.
  - Assert every allowed `recoveryAction` is accepted.
  - Assert an unknown error code is rejected.
  - Assert `attempt: 0` and a non-hash input value are rejected.
  - Assert omission of `providerId`, `retryClass`, `attempt`, `inputHashes`, `recoveryAction`, or `message` is rejected.
  - Assert an extra property is rejected.
  - Assert the code/action/retry mappings listed in section 2 are accepted and mismatched mappings are rejected by the test helper used for schema validation.

- Director integration suites:

  - **Schema-registry suite:** load `RunConfigV1`, `ArtifactManifestV1`, and `CommonErrorV1` through the repository schema registry; assert all three IDs resolve, valid fixtures pass, unknown properties fail, invalid hash prefixes fail, and `xhigh`/`max` reasoning effort fails.
  - **Full artifact-DAG validation suite:** assert every manifest reference resolves by content hash, every artifact and work unit uses the same `runId`, every source hash exists, duplicate content produces one artifact identity, and a retry reuses the same work-unit key.
  - The director runs these suites during integration; the lane does not run child-process suites because the sandbox produces `spawn EPERM`, consistent with the supplied director notes and the failed subprocess checks recorded in `SYSTEM_INVENTORY.md`.

## 5. Acceptance: the commands that must pass and the report line `WNNN-READY-TO-SHIP: yes|no`.

The following lane commands must pass:

```sh
node --check build/tools/lib/stage_input_fingerprint.mjs
node --check build/tools/lib/artifact_manifest.mjs
node --check build/tools/lib/work_unit_key.mjs
node build/tools/test_run_config.mjs
node build/tools/test_work_unit_key.mjs
node build/tools/test_common_error.mjs
```

The director must additionally pass the repository’s schema-registry suite and full artifact-DAG validation suite at integration, including the assertions in section 4. No live provider/model probe is required for W273, and no lane may require provider keys.

Write:

```text
W273-READY-TO-SHIP: yes
```

only when all lane commands and both director integration suites pass. Write `no` if any command, schema check, artifact-DAG check, strict-field assertion, or production-route scan fails.

## 6. Out of scope.

- Supervisor migration, append-only journal migration, checkpoint persistence migration, or artifact-reference dispatch.
- Provider contract changes, query builders, live probes, adapter normalization, provider keys, rights checks, media discovery, or artifact downloading.
- `NarrationAlignmentV1`, phoneme alignment, script conversion, contextual requirements, inventory, allocation, gap resolution, music, SFX, rendering, QA, delivery, or treatment qualification.
- Model routing, production orchestration, Astra/Sol routes, Opus route changes, Luna route changes, Gemini behavior, or reasoning effort values outside this schema’s validation.
- Changes to `build/config/llm_routing.json`, `build/config/provider_contracts.json`, `build/config/worker_orchestration.json`, or any production execution map.
- Adding a production route for Astra, Sol, or any provider other than the already approved production model policy.
- Running child-process integration suites inside the Luna lane.


## Amendment 1

- **Decision: do not add `propertyNames` support to `schema_check.mjs`.** The existing validator already supports and enforces `patternProperties` and `additionalProperties: false` in `build/tools/lib/schema_check.mjs`; changing the validator is unnecessary scope and would require new validator tests.

- **Decision: replace every unsupported `propertyNames` keyword with `patternProperties` in the three new schemas.** This preserves the intended key restrictions while remaining supported by the repository validator. `build/tools/test_schema_check.mjs` must remain unchanged and must pass while walking every schema in `build/schemas/`.

- **`build/schemas/RunConfigV1.schema.json`:** define `providerContractHashes` exactly as:
  ```json
  {
    "type": "object",
    "patternProperties": {
      "^[a-z0-9][a-z0-9._-]*$": {
        "type": "string",
        "pattern": "^sha256:[0-9a-f]{64}$"
      }
    },
    "additionalProperties": false
  }
  ```
  Define `inputHashes` exactly as:
  ```json
  {
    "type": "object",
    "patternProperties": {
      "^[A-Za-z0-9][A-Za-z0-9._/-]*$": {
        "type": "string",
        "pattern": "^sha256:[0-9a-f]{64}$"
      }
    },
    "additionalProperties": false
  }
  ```
  Do not include `propertyNames`.

- **`build/schemas/CommonErrorV1.schema.json`:** define `inputHashes` exactly as:
  ```json
  {
    "type": "object",
    "patternProperties": {
      "^[A-Za-z0-9][A-Za-z0-9._/-]*$": {
        "type": "string",
        "pattern": "^sha256:[0-9a-f]{64}$"
      }
    },
    "additionalProperties": false
  }
  ```
  Do not include `propertyNames`.

- **Decision: `build/schemas/ArtifactManifestV1.schema.json` requires no keyword substitution.** It contains no `propertyNames`; implement its fields exactly as specified, including `additionalProperties: false`.

- **Decision: do not modify `build/tools/lib/schema_check.mjs` or `build/tools/test_schema_check.mjs`.** The amendment is resolved entirely in the new schema files using already-supported keywords. Luna must run:
  ```sh
  node build/tools/test_schema_check.mjs
  ```
  and treat any failure as a blocking implementation failure.

- **Decision: preserve all other W273 requirements unchanged.** The three schemas remain Draft 2020-12 schemas with their specified `$id`, required fields, patterns, enums, and strict unknown-property rejection.
