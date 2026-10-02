## 1. Decisions

- **Approve W276 as a deterministic registry and validation change; shipping requires W272 and director integration checks.** `ADDENDUM.astra.md` §3 explicitly distinguishes enablement from qualification.
- Use exactly four lowercase statuses: `enabled` = configured but unqualified; `qualified` = qualification claimed and verified; `blocked` = unavailable; `deprecated` = retained for reference but unavailable for new allocations.
- Retain the existing `enabled` boolean for compatibility; require `true` for `enabled|qualified` and `false` for `blocked|deprecated`, preventing contradictory records.
- Migrate existing `enabled:true` records to `status:"enabled"` and `enabled:false` records to `status:"blocked"`; create no qualified or deprecated records.
- Keep `object-3d` blocked with `enabled:false` and no qualification references; `SYSTEM_INVENTORY.md` cites its hold at `build/config/treatment_registry.json:1349` and failed W258 visual review.
- Qualification requires an explicit `qualified` declaration, current passing evidence, complete dependency declarations, and available renderer manifests; receipts alone never promote a treatment.
- Represent unknown required-data and renderer declarations as `null`; reserve `[]` for a verified absence of requirements, avoiding invented capability metadata.
- Initialize fallback lists to `[]`; never infer fallback safety from treatment names, automatically select a fallback, or treat a fallback as qualification of its parent.
- Define `registryHash` over the capability definition, excluding lifecycle fields; define `snapshotHash` over the complete snapshot, so promotion avoids circular evidence hashes while lifecycle changes still invalidate snapshots.
- Bind qualification to the exact supplied `engineCommit`; an engine change requires requalification, accepting conservative invalidation over stale acceptance.
- Invalid registry structure fails validation; stale or unavailable qualification produces an effective `blocked` snapshot entry without modifying the registry.
- Introduce no model calls, production routes, effort settings, provider probes, or credentials; this order is entirely local and deterministic.
- **Reuse no W261 code as approved evidence.** No draft diff or callable workspace was supplied here; the inventory reports missing W261 evidence. Retain only the addendum’s qualification-field requirements and coverage intent.
- The supplied inventory does not expose existing capability APIs, W272 exports, or integration-suite filenames; the APIs and new test paths below are explicit additions, not claims about inspected code.

## 2. Files

**`build/config/treatment_registry.json` — modify.**

Preserve its existing container layout, IDs, record order, and unrelated fields. Add these fields to every existing treatment record:

```text
status: "enabled" | "qualified" | "blocked" | "deprecated"
statusReason: nonempty string
qualificationRefs: unique SHA-256 strings[]
requiredDataKinds: null | unique nonempty strings[]
rendererDependencies: null | RendererDependency[]
fallbackTreatmentIds: unique existing treatment IDs[]
```

`RendererDependency` is a closed object:

```text
rendererId: nonempty string
manifestHash: SHA-256 string
```

Migration values:

- `status`: the boolean mapping in Decisions.
- `statusReason`: `"LEGACY_ENABLED_UNQUALIFIED"` or `"LEGACY_DISABLED"` respectively.
- `object-3d.statusReason`: `"W258_VISUAL_REVIEW_HOLD"`.
- `qualificationRefs: []`, `requiredDataKinds: null`, `rendererDependencies: null`, `fallbackTreatmentIds: []`.

These nulls deliberately record the inventory’s missing dependency detail; W276 must not invent renderer IDs or required-data catalogs.

**`build/tools/lib/capability_registry.mjs` — create or extend.**

Add these named exports; preserve any existing exports and their signatures:

```js
export const CAPABILITY_STATUSES;
// Object.freeze(["enabled", "qualified", "blocked", "deprecated"])

export function validateTreatmentRegistry(registry);
// -> void; throws on invalid input

export function computeRegistryHash(registry);
// -> lowercase 64-character SHA-256

export function validateTreatmentQualification(
  qualification,
  { treatmentId, registryHash, engineCommit, resolveArtifact }
);
// -> void; throws on invalid, stale, failed, or unresolved evidence

export function buildCapabilitySnapshot({
  registry,
  engineCommit,
  rendererManifests,
  resolveArtifact
});
// -> CapabilitySnapshotV1

export function validateCapabilitySnapshot(snapshot, context);
// -> void; rebuilds from context and requires deep equality

export function assertTreatmentAvailable(snapshot, treatmentId, context);
// -> snapshot treatment entry; validates snapshot first;
// throws unless entry.status === "qualified" && entry.executable === true
```

Explicit input and implementation contracts:

- `registry` is the parsed registry file. Its `treatments` member may be an existing array of records with `id`, or an existing object keyed by treatment ID. Support both deterministically; reject other layouts. For a keyed object, any explicit `id` must equal its key. Do not silently restructure the file.
- `rendererManifests` is a plain object mapping renderer IDs to `{manifestHash, available:boolean}`; both fields required.
- `resolveArtifact(hash)` is a synchronous caller-supplied function returning `Uint8Array` bytes from a trusted local artifact store, or `null` when absent. It performs no network requests. Exceptions mean unavailable evidence.
- `context` contains exactly the four inputs accepted by `buildCapabilitySnapshot`.
- All artifact references hash **raw bytes**. Hash bytes before parsing qualification JSON.
- `engineCommit` must match `^(?:[0-9a-f]{40}|[0-9a-f]{64})$`; never run Git inside these functions.
- Canonical JSON recursively sorts object keys lexically, preserves array order, uses JSON primitive encoding and no whitespace; reject non-JSON values and nonfinite numbers. Use Node `crypto` SHA-256 over UTF-8.
- Registry hash projection is a deep copy of the complete registry with only root `registryHash` and treatment-level `status`, `statusReason`, `enabled`, and `qualificationRefs` removed. If a root `registryHash` exists, require equality to the computed hash.
- Snapshot hash uses the same canonical encoding with only root `snapshotHash` removed.
- Treat required-data, qualification-reference, and renderer lists as sets: reject duplicates; sort copies in snapshot output. Preserve fallback order because it expresses preference.
- Reject unknown fallback IDs, self-fallbacks, and directed fallback cycles. A blocked fallback may remain listed; listing never makes it executable.
- A declared qualified record requires nonempty `qualificationRefs`, non-null dependency declarations, and at least one renderer dependency.
- Every referenced qualification must pass validation; there is no “any passing receipt wins” rule.
- No global caches, input mutation, filesystem writes, clock reads, subprocesses, or environment reads.

Throw `Error` objects with deterministic `code` and `path` properties:

| Condition | `code` |
|---|---|
| Missing required field | `MISSING_FIELD` |
| Invalid type, enum, duplicate, contradiction, graph, or hash | `SCHEMA_MISMATCH` |
| Registry/commit mismatch against current context | `STALE_CHECKPOINT` |
| Failed, absent, unreadable evidence or unavailable treatment/renderer | `CAPABILITY_UNAVAILABLE` |

Validate shape before semantic checks; inspect treatment IDs lexically and array items in order.

**`build/schemas/CapabilitySnapshotV1.schema.json` — create or extend.**

Use JSON Schema draft 2020-12. All objects below are closed; every listed field is required.

```text
schemaVersion: const "CapabilitySnapshotV1"
registryHash: Hash
snapshotHash: Hash
engineCommit: Commit
treatments: TreatmentEntry[]  // unique treatmentId; lexical order
```

`TreatmentEntry`:

```text
treatmentId: nonempty string
registryStatus: Status
status: Status
statusReason: nonempty string
enabled: boolean
executable: boolean
qualificationRefs: unique Hash[]
requiredDataKinds: null | unique nonempty strings[]
rendererDependencies: null | RendererDependency[]
fallbackTreatmentIds: unique nonempty strings[]
blockReasons: unique BlockReason[]
```

Definitions:

```text
Hash = string matching ^[0-9a-f]{64}$
Commit = string matching ^(?:[0-9a-f]{40}|[0-9a-f]{64})$
Status = enabled | qualified | blocked | deprecated

BlockReason =
  REGISTRY_BLOCKED
  REGISTRY_DEPRECATED
  QUALIFICATION_REQUIRED
  DEPENDENCY_DECLARATION_UNKNOWN
  QUALIFICATION_UNAVAILABLE
  QUALIFICATION_INVALID
  QUALIFICATION_FAILED
  QUALIFICATION_STALE
  RENDERER_UNAVAILABLE
  RENDERER_MANIFEST_MISMATCH
```

Snapshot semantics:

- `enabled` copies the registry boolean and reflects configuration, including when an effective qualification becomes blocked.
- Declared `enabled`: effective `enabled`, `executable:false`, reason `QUALIFICATION_REQUIRED`; also add `DEPENDENCY_DECLARATION_UNKNOWN` when either declaration is null.
- Declared `blocked|deprecated`: preserve status, `executable:false`, corresponding registry reason.
- Declared `qualified`: effective `qualified` and `executable:true` only when every receipt and renderer dependency passes; otherwise effective `blocked`.
- `statusReason` copies the registry explanation; `blockReasons` contains computed reasons in the enum order above.
- Missing resolver result or resolver exception → `QUALIFICATION_UNAVAILABLE`; malformed bytes/schema/hash → `QUALIFICATION_INVALID`; failing verdict/check → `QUALIFICATION_FAILED`; identity mismatch → `QUALIFICATION_STALE`.
- Missing renderer or `available:false` → `RENDERER_UNAVAILABLE`; available renderer with a different manifest hash → `RENDERER_MANIFEST_MISMATCH`.
- Evaluate all qualification and renderer references and deduplicate reasons.

**`build/schemas/TreatmentQualificationV1.schema.json` — create or extend.**

Use the same schema dialect and hash definitions. All listed fields required; all objects closed.

```text
schemaVersion: const "TreatmentQualificationV1"
treatmentId: nonempty string
registryHash: Hash
engineCommit: Commit
fixtureId: nonempty string
inputManifestHash: Hash
renderHash: Hash
outputProbe: OutputProbe
timingChecks: Check
dataFidelityChecks: Check
visualReview: Check
performanceMetrics: PerformanceMetrics
knownLimitations: string[]
verdict: "PASS" | "FAIL"
qualifiedAt: UTC RFC3339 timestamp string
```

Nested types:

```text
Check {
  passed: boolean,
  evidenceRefs: unique Hash[]  // minItems: 1
}

OutputProbe {
  passed: boolean,
  evidenceRefs: unique Hash[], // minItems: 1
  deliveryProfileHash: Hash,
  width: integer >= 1,
  height: integer >= 1,
  durationMs: number > 0,
  frameRate: number > 0,
  videoCodec: nonempty string,
  pixelFormat: nonempty string
}

PerformanceMetrics {
  renderWallTimeMs: number >= 0,
  peakMemoryBytes: integer >= 0,
  evidenceRefs: unique Hash[] // minItems: 1
}
```

Require a real calendar timestamp with `Z` suffix, optional fractional seconds, and no leap-second value. Runtime validation must enforce schema constraints, not just document them.

Acceptance of a qualification requires:

- Matching treatment ID, registry hash, and engine commit.
- `verdict:"PASS"` and all four `passed` flags true.
- Successful byte-hash resolution of input manifest, render, delivery profile, and every nested evidence reference.
- No inference from filenames, model downloads, or the presence of a receipt.

W276 verifies receipt integrity and declared outcomes; later qualification work owns measuring thresholds, rendering, and authoring trusted visual-review receipts.

**Tests to create:**

- `build/tools/test_capability_registry.mjs`
- `build/tools/test_treatment_status_validation.mjs`
- `build/tools/test_p00_capability_snapshot.mjs`
- `build/tools/test_capability_profile_validation.mjs`

Use direct Node entry points and `node:assert/strict`. Test evidence consists of in-memory byte buffers and receipts, never production qualification records.

## 3. Steps

1. Confirm W272 is integrated; record its commit in the lane report. If missing, implementation may proceed, but readiness remains `no`.
2. Read the actual registry and existing module. Apply the specified array/object adapter; report an unsupported layout as a blocker rather than inventing a third representation.
3. Add the two schemas and implement runtime structural validation with matching constraints.
4. Implement canonical hashing, registry validation, qualification validation, snapshot construction, snapshot revalidation, and availability assertion in that order.
5. Apply the exact migration to every existing treatment; preserve all IDs and legacy booleans.
6. Implement the four tests below using injected artifact resolution and renderer manifests.
7. Run lane commands; record results and any integration checks still pending. Never convert sandbox `EPERM` into a pass.
8. Director runs integration suites against the merged W272/W276 tree and updates the final readiness line.

## 4. Tests

**`build/tools/test_capability_registry.mjs` — lane.**

- Test array and keyed-object registries: identical record semantics produce identical snapshot entries; mismatched key/ID and duplicate IDs throw `SCHEMA_MISMATCH`.
- Assert actual registry treatment count, IDs, order, and legacy booleans are preserved by migration; every true record is `enabled`, every false record is `blocked`, and none is `qualified`.
- Assert `object-3d` is blocked, false, has empty references, and has reason `W258_VISUAL_REVIEW_HOLD`.
- Reorder object keys: hash unchanged. Change required data, renderer manifest, fallback order, or other definition metadata: hash changed.
- Change only lifecycle fields: registry hash unchanged; snapshot hash changed.
- Repeated builds with deeply frozen inputs produce deep-equal snapshots and no mutations.
- Missing/unknown/self/cyclic fallbacks and duplicate renderer IDs throw the specified structural error.
- Assert enabled, blocked, and deprecated entries are never executable; available qualified fixtures are executable.
- For each renderer absence, unavailable flag, and hash mismatch, assert effective `blocked` and the exact corresponding reason.

**`build/tools/test_treatment_status_validation.mjs` — lane.**

- Table-test all eight status/boolean combinations; only the four specified combinations pass.
- Delete each required field, use unknown status, add unexpected receipt/snapshot properties, and provide malformed hashes/commits: assert rejection and exact error code.
- Qualified records with empty references, null declarations, or no renderer dependency throw `SCHEMA_MISMATCH`.
- Valid synthetic receipt passes; independently change treatment ID, registry hash, or engine commit and assert rejection.
- Independently fail verdict and each check: assert `CAPABILITY_UNAVAILABLE`.
- For every reference location, test missing bytes and tampered bytes: assert unavailable and hash-mismatch rejection respectively.
- Include one passing and one failed receipt: snapshot is blocked with `QUALIFICATION_FAILED`.
- Invalid calendar timestamp, zero dimensions/frame rate/duration, negative metrics, or empty evidence list is rejected.
- Loading schemas and exercising the corresponding runtime validators must cover every schema constraint above.

**Director integration suites:**

- **`build/tools/test_p00_capability_snapshot.mjs`:** serialize/reload a snapshot; validation succeeds unchanged; registry definition, lifecycle, commit, renderer manifest, or receipt changes invalidate the old snapshot. Stale qualified evidence produces a blocked entry and `assertTreatmentAvailable` throws.
- **`build/tools/test_capability_profile_validation.mjs`:** use a minimal essential-treatment ID list and the public availability assertion; qualified IDs pass, enabled/blocked/deprecated/missing IDs fail. A qualified listed fallback does not automatically satisfy an unqualified primary. Explicitly selecting that qualified fallback passes. `object-3d` fails.
- These are explicitly new integration contract tests; they do not approve a channel profile.
- Director additionally runs every existing P00 capability-snapshot and profile-validation suite discovered in the merged tree. Their exact existing filenames are absent from the supplied inventory and must be recorded in the report.
- Any child-process suites run only under the director; lane `spawn EPERM` results remain pending integration.

## 5. Acceptance

Lane commands must exit zero:

```sh
node --check build/tools/lib/capability_registry.mjs
node build/tools/test_capability_registry.mjs
node build/tools/test_treatment_status_validation.mjs
git diff --check
```

Director commands must exit zero:

```sh
node build/tools/test_p00_capability_snapshot.mjs
node build/tools/test_capability_profile_validation.mjs
```

The director must also record passing existing P00/profile suites, W272 integration, unchanged production routing, and preservation of the `object-3d` hold. No rendering, live-provider, or model probe is required for W276.

Use `yes` only after all required lane and director checks pass; missing dependency evidence, pending integration, or a failed suite means `no`. This specification is not execution evidence.

`W276-READY-TO-SHIP: no`

## 6. Out of scope

Rendering fixtures; qualification harness execution; visual-review authorship; qualification or activation of any real treatment; changing `object-3d` to qualified; channel-profile schemas, approval, or migration; production allocation/P00 orchestration rewiring; automatic fallback selection; data-kind producer catalogs; provider probes; routing changes; unrelated W261 work.


## Amendment 1

1. **Migrate `enabledByDefault` into the new compatibility field.** The current `build/config/treatment_registry.json` has 62 records, none with `enabled`; 12 records have `enabledByDefault: true` and 50 have `enabledByDefault: false`. Therefore, “preserve the existing `enabled` boolean” means preserve the boolean value created by this deterministic migration:

   - `enabledByDefault: true` → `enabled: true`, `status: "enabled"`, `statusReason: "LEGACY_ENABLED_UNQUALIFIED"`.
   - `enabledByDefault: false` → `enabled: false`, `status: "blocked"`, `statusReason: "LEGACY_DISABLED"`.

   Add `enabled` to every record and retain the existing `enabledByDefault` field unchanged as an unrelated legacy field. Do not infer any `qualified` or `deprecated` record. The resulting registry must contain exactly 12 `enabled: true` / `status: "enabled"` records and 50 `enabled: false` / `status: "blocked"` records.

2. **Apply the migration in `build/config/treatment_registry.json` without restructuring the registry.** Preserve the existing container layout, record IDs, record order, and unrelated fields. Add these fields to every record:

   ```text
   enabled
   status
   statusReason
   qualificationRefs: []
   requiredDataKinds: null
   rendererDependencies: null
   fallbackTreatmentIds: []
   ```

   `enabled` is the migrated boolean defined above. Do not add fabricated capability metadata.

3. **Preserve the explicit `object-3d` hold.** In `build/config/treatment_registry.json`, `object-3d` must have:

   ```text
   enabled: false
   status: "blocked"
   statusReason: "W258_VISUAL_REVIEW_HOLD"
   qualificationRefs: []
   requiredDataKinds: null
   rendererDependencies: null
   fallbackTreatmentIds: []
   ```

   Do not replace this reason with `"LEGACY_DISABLED"` and do not qualify or enable `object-3d`.

4. **Use the migrated `enabled` field as the compatibility boolean in all runtime contracts.** In `build/tools/lib/capability_registry.mjs` and `build/schemas/CapabilitySnapshotV1.schema.json`:

   - `enabled` is required and must be boolean.
   - `status: "enabled"` and `status: "qualified"` require `enabled: true`.
   - `status: "blocked"` and `status: "deprecated"` require `enabled: false`.
   - Snapshot `enabled` copies the registry `enabled` value, including when a declared qualified record becomes effectively blocked because its evidence is stale or unavailable.

5. **Do not recreate or substitute W272.** The reported absence of W272 files is an integration dependency, not a reason to invent W272 behavior. W276 must not create or modify W272’s baseline config, implementation module, freeze CLI, retained-artifact manifest, or readiness report. Implement only the W276 files named in `W276-DESIGN.astra.md`:

   - `build/config/treatment_registry.json`
   - `build/tools/lib/capability_registry.mjs`
   - `build/schemas/CapabilitySnapshotV1.schema.json`
   - `build/schemas/TreatmentQualificationV1.schema.json`
   - `build/tools/test_capability_registry.mjs`
   - `build/tools/test_treatment_status_validation.mjs`
   - `build/tools/test_p00_capability_snapshot.mjs`
   - `build/tools/test_capability_profile_validation.mjs`

6. **Proceed with W276 implementation while W272 is absent, but keep readiness blocked.** Record the missing W272 baseline config, implementation module, freeze CLI, retained-artifact manifest, and readiness report in the W276 lane report as an integration blocker. Do not claim W276 readiness or fabricate a W272 commit. The final readiness remains:

   ```text
   W276-READY-TO-SHIP: no
   ```

   until the director verifies W272 integration and runs the director-time suites against the merged tree.

7. **Run the W276 lane checks after applying the amendment.** Luna must implement the migration, create the W276 runtime and schema validation, and run:

   ```sh
   node --check build/tools/lib/capability_registry.mjs
   node build/tools/test_capability_registry.mjs
   node build/tools/test_treatment_status_validation.mjs
   git diff --check
   ```

   The two P00/profile suites remain director-time checks because W272 and the integration tree are absent:

   ```sh
   node build/tools/test_p00_capability_snapshot.mjs
   node build/tools/test_capability_profile_validation.mjs
   ```

   A missing W272 dependency keeps readiness at `no`; it does not permit skipping the W276 lane checks.


## Amendment 2

1. **Resolve the `enabled`/`blocked` contradiction by separating registry status from effective snapshot status.**

   In `build/config/treatment_registry.json`, the invariant applies to the registry record and therefore to the snapshot field `registryStatus`:

   - `registryStatus: "enabled"` or `"qualified"` requires `enabled: true`.
   - `registryStatus: "blocked"` or `"deprecated"` requires `enabled: false`.

   In `build/schemas/CapabilitySnapshotV1.schema.json` and `build/tools/lib/capability_registry.mjs`, `status` is the effective runtime status and may differ from `registryStatus` only as follows:

   | `registryStatus` | Qualification result | Snapshot `status` | `enabled` | `executable` |
   |---|---|---|---:|---:|
   | `enabled` | not applicable | `enabled` | `true` | `false` |
   | `blocked` | not applicable | `blocked` | `false` | `false` |
   | `deprecated` | not applicable | `deprecated` | `false` | `false` |
   | `qualified` | every receipt and renderer passes | `qualified` | `true` | `true` |
   | `qualified` | any receipt or renderer is stale, unavailable, invalid, or failed | `blocked` | `true` | `false` |

   Therefore, `registryStatus: "qualified"`, `status: "blocked"`, and `enabled: true` is an explicitly valid effective snapshot entry. This is the only valid `status: "blocked"` / `enabled: true` combination.

2. **Define the exact snapshot transition rules.**

   In `build/tools/lib/capability_registry.mjs`, `buildCapabilitySnapshot()` must copy:

   - `registryStatus` from the registry record’s `status`.
   - `enabled` from the registry record’s `enabled`.
   - `statusReason` from the registry record’s `statusReason`.
   - All sorted capability and dependency fields from the registry record.

   It must then apply these exact transitions:

   - Registry `enabled` remains effective `status: "enabled"` with `blockReasons: ["QUALIFICATION_REQUIRED"]`, plus `DEPENDENCY_DECLARATION_UNKNOWN` when `requiredDataKinds` or `rendererDependencies` is `null`.
   - Registry `blocked` remains effective `status: "blocked"` with `blockReasons: ["REGISTRY_BLOCKED"]`.
   - Registry `deprecated` remains effective `status: "deprecated"` with `blockReasons: ["REGISTRY_DEPRECATED"]`.
   - Registry `qualified` becomes effective `status: "qualified"` and `executable: true` only when every qualification reference and renderer dependency passes.
   - Registry `qualified` becomes effective `status: "blocked"` and `executable: false` when any required check fails. Keep `registryStatus: "qualified"`, `enabled: true`, and the registry `statusReason`; add the applicable computed reasons in the specified enum order.

   `assertTreatmentAvailable()` must require both `entry.status === "qualified"` and `entry.executable === true`. A qualified registry entry whose effective snapshot is blocked must throw.

3. **Encode the exception in the snapshot schema and runtime validation.**

   In `build/schemas/CapabilitySnapshotV1.schema.json`, retain both required fields `registryStatus` and `status`. Apply the boolean consistency rule to `registryStatus` and `enabled`, not blindly to effective `status`.

   Add these runtime-valid transition constraints in `build/tools/lib/capability_registry.mjs`:

   - `registryStatus: "enabled"` permits only `status: "enabled"`, `enabled: true`, `executable: false`.
   - `registryStatus: "blocked"` permits only `status: "blocked"`, `enabled: false`, `executable: false`.
   - `registryStatus: "deprecated"` permits only `status: "deprecated"`, `enabled: false`, `executable: false`.
   - `registryStatus: "qualified"` permits either:
     - `status: "qualified"`, `enabled: true`, `executable: true`; or
     - `status: "blocked"`, `enabled: true`, `executable: false`.

   `validateCapabilitySnapshot()` must rebuild the snapshot from context and accept the qualified-to-effective-blocked case only when the rebuilt result has exactly those values.

4. **Update the status tests to distinguish registry validation from snapshot validation.**

   In `build/tools/test_treatment_status_validation.mjs`, the eight status/boolean combinations apply to registry records and `registryStatus`; exactly these four pass:

   - `enabled` / `true`
   - `qualified` / `true`
   - `blocked` / `false`
   - `deprecated` / `false`

   Add a separate test for a `qualified` registry record whose evidence is stale or unavailable. It must produce:

   ```text
   registryStatus: "qualified"
   status: "blocked"
   enabled: true
   executable: false
   ```

   `validateCapabilitySnapshot()` must accept that result, and `assertTreatmentAvailable()` must reject it.

5. **Proceed without W272 and classify its absence only as an integration blocker.**

   The absence reported by Luna applies to these W272 dependencies:

   - W272 baseline config
   - W272 implementation module
   - W272 freeze CLI
   - W272 retained-artifact manifest
   - W272 readiness report

   Their absence does not permit stopping W276 implementation and does not permit inventing substitutes. Luna must modify or create only these W276 files named in `W276-DESIGN.astra.md` and Amendment 1:

   - `build/config/treatment_registry.json`
   - `build/tools/lib/capability_registry.mjs`
   - `build/schemas/CapabilitySnapshotV1.schema.json`
   - `build/schemas/TreatmentQualificationV1.schema.json`
   - `build/tools/test_capability_registry.mjs`
   - `build/tools/test_treatment_status_validation.mjs`
   - `build/tools/test_p00_capability_snapshot.mjs`
   - `build/tools/test_capability_profile_validation.mjs`

   Do not create or modify any W272 baseline, module, CLI, manifest, or readiness artifact, and do not fabricate a W272 commit.

6. **Record the W272 blocker and keep readiness at `no`.**

   The W276 lane report containing `W276-READY-TO-SHIP` must record that all five W272 dependencies listed above are absent from the checkout. The final line remains:

   ```text
   W276-READY-TO-SHIP: no
   ```

   This remains `no` until the director verifies W272 integration, existing P00/profile suites, unchanged production routing, and preservation of the `object-3d` hold.

7. **Run the available W276 checks despite the missing W272 files.**

   After implementation, Luna must run:

   ```sh
   node --check build/tools/lib/capability_registry.mjs
   node build/tools/test_capability_registry.mjs
   node build/tools/test_treatment_status_validation.mjs
   git diff --check
   ```

   Luna must create the two director-time test files but must not treat the missing W272 integration tree as a reason to claim those checks passed. The director runs:

   ```sh
   node build/tools/test_p00_capability_snapshot.mjs
   node build/tools/test_capability_profile_validation.mjs
   ```

   Any sandbox `spawn EPERM` remains pending integration and cannot be converted into a passing result.
