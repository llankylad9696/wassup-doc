## 1. Decisions

- Implement a deterministic, proposal-only channel builder; it must not activate `ChannelProfileV2`, select episode assets, or import competitor media.
- Use only typed competitor/outlier observations with provenance; reject unsupported evidence, downloaded-media references, local media paths, asset hashes, and competitor media URLs.
- Use `ChannelEvidenceV1` as the sole input evidence package and require every proposal rule to reference one or more observation IDs.
- Classify a positive signal as **essential** when it has at least 2 distinct source references, median confidence `>=0.70`, and median support `>=0.60`; classify other supported positive signals with median confidence `>=0.50` as **optional**.
- Classify a signal as **forbidden** only when it is negative, has at least 2 distinct source references, and median confidence `>=0.70`; otherwise retain it as evidence but do not create a forbidden rule.
- Require every essential rule to have at least one registered, enabled, qualified candidate treatment and at least one registered, enabled, qualified fallback treatment; otherwise reject with `CAPABILITY_UNAVAILABLE`.
- Preserve `object-3d` as disabled; the proposal builder must reject an essential 3D rule rather than enabling or silently substituting it.
- Derive spacing, duration, cooldown group, trigger, treatment family, required data kinds, and fallback IDs only from typed evidence or explicit registry policy defaults; never infer them from free-text statements.
- Use `PROPOSED` status only; do not write `ChannelProfileV2`, approval state, activation state, or production routing.
- Add no model route; this lane is deterministic. Any future production route remains limited to Opus 5.5 (`claude-local`) and Luna Codex A/B, with effort `medium` or `high`; never add Astra, Sol, `xhigh`, or `max`.
- Keep the repository test convention `build/tools/test_*.mjs`; the order’s indicative `build/test/channel_profile_proposal.test.mjs` path is not used.
- No prior draft diff was supplied in the context; no draft changes are retained.

## 2. Files

- **Create `build/schemas/ChannelEvidenceV1.schema.json`**
  - JSON Schema draft 2020-12; `additionalProperties: false`.
  - Required root fields: `schemaVersion` (`"ChannelEvidenceV1"`), `evidencePackageId`, `channelId`, `collectorVersion`, `collectedAt`, `sourceRefs`, `observations`, `mediaPolicy`.
  - `sourceRefs[]`: `sourceRefId`, `kind` (`public-page|transcript|metadata|manual-note`), `uri` (`https://` or `urn:channel-note:` only), `title`, `publisher`, `accessedAt`.
  - `observations[]`: `observationId`, `sourceType` (`competitor|outlier`), `sourceRefIds[]`, `observationType` (`treatment|pacing|density|overlay|composition|audio|color|typography`), `statement`, `confidence` (`0..1`), `signal`.
  - `signal`: `polarity` (`positive|negative`), `treatmentFamily`, `treatmentIds[]`, `fallbackTreatmentIds[]`, `trigger`, `requiredDataKinds[]`, `supportScore` (`0..1`), `observedCount` (`>=1`), `minDurationMs` (`>=0`), `medianSpacingMs` (`>=0|null`), `cooldownGroup`.
  - `trigger`: `event` (`place_change|mechanism_explanation|scale_comparison|numeric_claim|named_entity|phase_change|chapter_open|chapter_close`), `requiredFields[]`.
  - `requiredDataKinds` enum: `coordinates`, `entity`, `numeric-series`, `paired-states`, `media-candidate`, `model3d`, `source-claim`, `chapter-boundary`.
  - `mediaPolicy` must contain `competitorMediaImported: false`; no media, asset, path, byte, download, or content-hash fields are permitted anywhere.

- **Create `build/schemas/ChannelProfileProposalV1.schema.json`**
  - JSON Schema draft 2020-12; `additionalProperties: false`.
  - Required root fields: `schemaVersion` (`"ChannelProfileProposalV1"`), `proposalId`, `channelId`, `status` (`"PROPOSED"`), `builderVersion`, `generatedAt`, `registrySnapshotHash`, `evidencePackageId`, `evidenceRefs`, `visualSignature`, `fallbackPolicy`, `blockedSignals`.
  - `visualSignature` required fields: `essentialRules`, `optionalRules`, `forbiddenRules`, `globalLimits`.
  - Essential/optional rule fields: `ruleId`, `scope` (`channel|episode|chapter|trigger`), `trigger`, `treatmentFamily`, `candidateTreatmentIds[]`, `fallbackTreatmentIds[]`, `minCount`, `maxCount`, `minSpacingMs`, `maxSpacingMs` (`integer|null`), `minDurationMs`, `cooldownGroup`, `requiredDataKinds[]`, `evidenceRefs[]`, `mustBeMeaningful`, `qualificationRequired`.
  - Forbidden rule fields: `ruleId`, `scope`, `trigger`, `treatmentFamily`, `treatmentIds[]`, `evidenceRefs[]`, `reason`; counts and fallback IDs are not allowed.
  - `globalLimits`: `maxSimultaneousTreatments` is the fixed conservative value `1`; `maxOverlayCountPerMinute` and `defaultMinSpacingMs` come from the registry proposal policy.
  - `fallbackPolicy`: `maxDepth: 2`, `allowCrossFamily: false`, `terminalAction: "BLOCKED"`.
  - `blockedSignals[]`: `signalKey`, `evidenceRefs[]`, `reason` (`CAPABILITY_UNAVAILABLE|NO_COVERAGE`), `treatmentIds[]`.

- **Modify `build/config/treatment_registry.json`**
  - Preserve all existing treatment records and their current enablement; specifically preserve `object-3d.enabled: false`.
  - Add root key `channelProfileProposalPolicy`:
    ```json
    {
      "schemaVersion": 1,
      "essentialMinDistinctSources": 2,
      "essentialMinConfidence": 0.70,
      "essentialMinSupport": 0.60,
      "optionalMinConfidence": 0.50,
      "forbiddenMinDistinctSources": 2,
      "forbiddenMinConfidence": 0.70,
      "defaultMinSpacingMs": 18000,
      "defaultMaxOverlayCountPerMinute": 12,
      "maxFallbackDepth": 2,
      "requireQualifiedEssential": true,
      "qualificationStatusField": "qualificationStatus",
      "qualifiedValue": "QUALIFIED",
      "proposalStatus": "PROPOSED",
      "competitorMediaImported": false
    }
    ```
  - Do not add `ChannelProfileV2` activation keys or model/provider routing keys.

- **Create `build/tools/lib/channel_evidence_collector.mjs`**
  - Export:
    ```js
    export function collectChannelEvidence(input) -> ChannelEvidenceV1;
    export function validateChannelEvidence(value) -> {
      ok: true, value
    } | {
      ok: false, errors: Array<{ path, code, message }>
    };
    export class ChannelEvidenceError extends Error {
      constructor(code, message, details = {});
    }
    ```
  - `collectChannelEvidence` must canonicalize array ordering, validate source references, reject unsupported evidence, force `mediaPolicy.competitorMediaImported` to `false`, and never fetch or download media.

- **Create `build/tools/lib/channel_profile_builder.mjs`**
  - Export:
    ```js
    export function buildChannelProfileProposal({
      evidence,
      channelId,
      registry,
      registrySnapshotHash,
      generatedAt,
      builderVersion
    }) -> ChannelProfileProposalV1;

    export function validateChannelProfileProposal(
      proposal,
      { evidence, registry }
    ) -> {
      ok: true, value
    } | {
      ok: false, errors: Array<{ path, code, message }>
    };

    export class ChannelProfileProposalError extends Error {
      constructor(code, message, details = {});
    }
    ```
  - Group signals by `treatmentFamily`, trigger event, sorted candidate IDs, and required data kinds.
  - Union IDs and data kinds in lexical order; preserve evidence references in lexical order.
  - Use policy thresholds from `channelProfileProposalPolicy`; use `defaultMinSpacingMs` only when `medianSpacingMs` is `null`.
  - Reject unknown treatment IDs and unsupported evidence.
  - Essential candidate and fallback IDs must have `enabled: true` and `qualificationStatus: "QUALIFIED"`; optional unsupported signals become `blockedSignals`; essential unsupported signals fail closed.
  - Emit no network calls, media paths, media hashes, provider IDs, Astra/Sol routes, or production model configuration.

- **Create `build/tools/test_channel_profile_proposal.mjs`**
  - Direct Node test file covering schema validation, deterministic construction, unsupported evidence, disabled/unqualified treatment rejection, fallback handling, and forbidden-rule generation.

- **Create `build/tools/test_competitor_evidence_collector.mjs`**
  - Direct Node integration fixture suite for evidence collection and media-import rejection; director runs it at integration because the real collector may use child-process/network probes.

- **Create `build/tools/test_channel_profile_review.mjs`**
  - Direct Node integration fixture suite for proposal review against the real treatment registry; director runs it at integration because review orchestration may spawn subprocesses.

## 3. Steps

1. Read the existing shape of `build/config/treatment_registry.json`; preserve all existing keys and records.
2. Add exactly the `channelProfileProposalPolicy` object specified above; do not enable or qualify any treatment.
3. Add both versioned schemas with `additionalProperties: false`, stable enums, required fields, and the forbidden-media boundary.
4. Implement `validateChannelEvidence` using the new schema and explicit checks for unsupported source kinds, observation types, treatment IDs, and media-like fields.
5. Implement `collectChannelEvidence` as an offline normalizer; sort IDs and arrays, retain source URLs only as provenance, and reject any competitor media import.
6. Implement registry lookup by treatment ID and qualification lookup using `qualificationStatus`.
7. Implement deterministic signal grouping and threshold classification in `channel_profile_builder.mjs`.
8. Implement essential capability validation, including qualified fallback validation and the unchanged disabled `object-3d` rejection.
9. Emit `ChannelProfileProposalV1` with `status: "PROPOSED"` and validate it before returning.
10. Add the three direct Node test files with fixed timestamps, registry snapshots, and fixture evidence so output hashes are deterministic.
11. Run the local unit test and syntax/schema checks.
12. Have the director run the two integration suites with live/probe credentials if required; the lane must print provider key labels only and never provider key values.

## 4. Tests

- **`build/tools/test_channel_profile_proposal.mjs`** — lane/unit suite:
  - **Valid proposal:** assert `validateChannelEvidence(...).ok === true`; assert proposal status is `"PROPOSED"`, `channelId` matches input, `evidencePackageId` matches, and every rule’s `evidenceRefs` resolves to an observation.
  - **Essential classification:** provide two distinct source references with confidence `0.8` and support `0.7`; assert exactly one essential rule, `minCount === 1`, `maxCount === 3`, `qualificationRequired === true`, and configured fallback IDs are present.
  - **Optional classification:** provide one positive source with confidence `0.6`; assert exactly one optional rule and no essential rule for that signal.
  - **Forbidden classification:** provide two negative source references with confidence `0.8`; assert exactly one forbidden rule, `treatmentIds.length > 0`, and no fallback IDs.
  - **Unsupported evidence rejection:** use `sourceType: "screen-recording"` and a `mediaRefs` property; assert collection throws `ChannelEvidenceError` with code `UNSUPPORTED_EVIDENCE`.
  - **Disabled 3D rejection:** make `object-3d` essential while registry says `enabled: false`; assert `ChannelProfileProposalError.code === "CAPABILITY_UNAVAILABLE"` and no proposal is returned.
  - **Unqualified essential rejection:** make an essential candidate’s `qualificationStatus !== "QUALIFIED"`; assert `CAPABILITY_UNAVAILABLE`.
  - **Spacing/defaults:** set `medianSpacingMs: null`; assert the rule uses `18000`; set `medianSpacingMs: 24000`; assert the rule uses `24000`.
  - **Determinism:** build twice with identical fixed inputs; assert `deepStrictEqual(first, second)`.
  - **No activation:** assert proposal status is `"PROPOSED"` and the builder does not write or return `ChannelProfileV2`.

- **`build/tools/test_competitor_evidence_collector.mjs`** — director integration suite:
  - Assert competitor and outlier source manifests collect successfully.
  - Assert source URLs and observation statements are retained without media downloads.
  - Assert unsupported source kinds, unsupported observation types, local paths, media URLs, and media hashes fail with `UNSUPPORTED_EVIDENCE`.
  - Assert the emitted package validates against `ChannelEvidenceV1.schema.json`.

- **`build/tools/test_channel_profile_review.mjs`** — director integration suite:
  - Assert every essential rule resolves to enabled and qualified candidate/fallback treatments.
  - Assert disabled `object-3d` cannot be essential.
  - Assert all rule evidence references resolve to the supplied package.
  - Assert forbidden rules contain no fallback IDs.
  - Assert registry snapshot mismatch fails validation.
  - Assert no proposal changes `treatment_registry.json` or creates an activation artifact.

The lane runs only `build/tools/test_channel_profile_proposal.mjs`; the director runs `build/tools/test_competitor_evidence_collector.mjs` and `build/tools/test_channel_profile_review.mjs` at integration. Any child-process suite is director-only because lane sandbox subprocesses fail with `spawn EPERM`.

## 5. Acceptance

The following commands must pass:

```bash
node --check build/tools/lib/channel_evidence_collector.mjs
node --check build/tools/lib/channel_profile_builder.mjs
node -e "JSON.parse(require('fs').readFileSync('build/schemas/ChannelEvidenceV1.schema.json','utf8')); JSON.parse(require('fs').readFileSync('build/schemas/ChannelProfileProposalV1.schema.json','utf8')); JSON.parse(require('fs').readFileSync('build/config/treatment_registry.json','utf8'));"
node build/tools/test_channel_profile_proposal.mjs
```

The director must additionally run:

```bash
node build/tools/test_competitor_evidence_collector.mjs
node build/tools/test_channel_profile_review.mjs
```

Acceptance requires: both schemas validate, unsupported evidence fails closed, no competitor media is imported, essential rules cannot use disabled/unqualified treatments, `object-3d` remains disabled, no production route names Astra or Sol, no effort value is `xhigh` or `max`, and no `ChannelProfileV2` activation artifact is written.

`W284-READY-TO-SHIP: yes|no`

## 6. Out of scope

- Activating or approving a channel profile.
- Writing `ChannelProfileV2`.
- Selecting episode assets, providers, candidates, storyboard beats, music, SFX, or render treatments.
- Qualifying or enabling `object-3d` or any other treatment.
- Importing, downloading, hashing, or rendering competitor media.
- Provider contract migration or live provider discovery beyond director-run evidence probes.
- Production Opus/Luna orchestration changes.
- Adding Astra, Sol, Gemini, AI33, generated-media, or any other production route.
- Changes to S01–S30 execution ordering, P00–P13 stages, or Hoover restart gates.


## Amendment 1

1. **Use `enabledByDefault` as the sole enablement field.** In `plan/orders/W284/W284-DESIGN.astra.md`, replace every treatment-level reference to `enabled` with `enabledByDefault`, including implementation requirements and test fixtures. As reported by Luna, `build/config/treatment_registry.json` uses `enabledByDefault`; `build/tools/lib/channel_profile_builder.mjs` must require `record.enabledByDefault === true` for essential candidates and fallbacks. Missing or non-boolean values do not satisfy enablement. Do not introduce an `enabled` field or alias.

2. **Preserve every existing treatment record.** The only authorized change to `build/config/treatment_registry.json` is adding the originally specified root `channelProfileProposalPolicy` object. Preserve `object-3d.enabledByDefault: false`. Do not add qualification fields, change enablement, or modify existing treatment records. An essential `object-3d` signal must throw `ChannelProfileProposalError` with `code: "CAPABILITY_UNAVAILABLE"` and return no proposal; do not downgrade it to optional or substitute another treatment.

3. **Missing qualification means unqualified; it is not a schema contradiction.** Retain these policy values exactly: `requireQualifiedEssential: true`, `qualificationStatusField: "qualificationStatus"`, and `qualifiedValue: "QUALIFIED"`. In `build/tools/lib/channel_profile_builder.mjs`, treat a record as qualified only when its own `qualificationStatus` property equals `"QUALIFIED"`. An absent property, `null`, or any other value fails qualification. Do not infer qualification from registration, enablement, renderer availability, or passing tests. The policy names a property to read; it does not require that existing registry records acquire that property.

4. **Accept the resulting production capability restriction explicitly.** Luna reports that the current registry contains no `qualificationStatus` fields. Consequently, any evidence classified as essential against that registry must fail with `CAPABILITY_UNAVAILABLE`. Both `buildChannelProfileProposal` and `validateChannelProfileProposal` must enforce nonempty candidate and fallback arrays and require every emitted essential candidate and fallback ID to resolve to a registered, enabled, qualified record. Validation returns `{ ok: false, errors }` with `CAPABILITY_UNAVAILABLE`; construction throws the specified error. Keep `qualificationRequired: true` on essential rules. This intentionally prevents essential proposals until a separately authorized qualification change exists; do not weaken thresholds or qualification checks to obtain a successful proposal.

5. **Separate fixture success from real-registry rejection in tests.** In `build/tools/test_channel_profile_proposal.mjs`, use isolated in-memory registry fixtures with `enabledByDefault: true` and `qualificationStatus: "QUALIFIED"` for successful essential and fallback cases. This is authorized test data, not treatment qualification. Add rejection cases for missing qualification, non-`"QUALIFIED"` qualification, and disabled candidates or fallbacks. For the disabled `object-3d` case, give the fixture record `"QUALIFIED"` while retaining `enabledByDefault: false`, so the test isolates the enablement check. Never persist fixture records to the registry.

6. **Make real-registry integration expectations explicit.** In `build/tools/test_channel_profile_review.mjs`, assert that essential evidence fails with `CAPABILITY_UNAVAILABLE` against the unchanged real registry, including essential `object-3d` evidence. Use qualified fixtures for successful essential-review coverage. Verify that construction and validation leave the registry unchanged and create no activation artifact. Retain the original lane/director command split and all other acceptance requirements. `W284-READY-TO-SHIP: yes` requires those checks to pass; it does not assert that the current production registry can support essential proposals.
