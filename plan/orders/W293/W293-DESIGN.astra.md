## 1. Decisions

- `ScriptPackageV2` becomes the canonical S06 output; legacy S06 files remain compatibility inputs/outputs until downstream migration is complete.
- Retained prose in `scripts/EP001/script.md` is byte-for-byte preserved; the converter stores it as `scriptText` and verifies `scriptHash`.
- Chapters and beats are ordered by their explicit source order; the converter never reorders or invents them.
- Every beat must reference claims, entities, aliases, dates, places, actions, source refs, pronunciations, and at least one negative-context record; missing context fails closed.
- Claims, entities, dates, places, actions, aliases, and negative context must come from existing S06/research evidence; conflicting values produce `CONTEXT_CONFLICT`.
- Every factual claim requires at least one source reference; missing or unresolved references produce `MISSING_FIELD` or `BROKEN_REFERENCE`.
- IDs are preserved from input; missing IDs are generated only from the canonical field value using deterministic `sha256` truncation, and records without a canonical identity fail.
- `standardsStatus` is `PASS`, `FAIL`, or `BLOCKED`; absent or unknown standards evidence maps to `BLOCKED`, never `PASS`.
- A keyword-only record such as `{ "keyword": "workers" }` is invalid; contextual fields must include entity, date/era, place, action, source span, claim/source reference, and negative context.
- S06 conversion is deterministic and makes no model or provider calls; no Astra, Sol, Opus, Luna, or other production route is added.
- `build/contracts/s06_script_package.schema.json` becomes a compatibility reference to the new schema; `build/schemas/ScriptPackageV2.schema.json` is authoritative.
- No prior draft diff is present in the supplied context; no unreviewed draft change is adopted.
- Phoneme alignment, candidate selection, provider qualification, treatment selection, and prose rewriting remain outside this order, consistent with `STAGE_PLAN.astra.md` P01/P02 and the order’s stated scope.

## 2. Files

- `scripts/EP001/script.md` — read and fingerprint only; do not change prose, headings, whitespace, or beat text. The converter must verify the input text hash before producing the package. This preserves the retained S06 source identified in `SYSTEM_INVENTORY.md`.

- `build/schemas/ScriptPackageV2.schema.json` — create the authoritative JSON Schema draft 2020-12 with `additionalProperties: false`. Required top-level fields:

  ```json
  {
    "schemaVersion": "ScriptPackageV2",
    "episodeId": "EP001",
    "scriptHash": "64 lowercase hex characters",
    "scriptText": "retained script text",
    "chapters": [],
    "beats": [],
    "claims": [],
    "entities": [],
    "aliases": [],
    "dates": [],
    "places": [],
    "actions": [],
    "sourceRefs": [],
    "pronunciations": [],
    "negativeContext": [],
    "standardsStatus": {}
  }
  ```

  Required object fields:

  ```text
  ChapterV2:
    chapterId:string, order:integer>=0, title:string, sourceSpan:{startChar,endChar},
    prose:string, beatIds:string[]

  BeatV2:
    beatId:string, chapterId:string, order:integer>=0, sourceSpan:{startChar,endChar},
    prose:string, claimIds:string[], entityIds:string[], aliasIds:string[],
    dateIds:string[], placeIds:string[], actionIds:string[], sourceRefIds:string[],
    pronunciationIds:string[], negativeContextIds:string[]

  ClaimV2:
    claimId:string, text:string, evidenceRole:"fact"|"context"|"editorial",
    beatIds:string[], sourceRefIds:string[]

  EntityV2:
    entityId:string, label:string, type:string, aliasIds:string[],
    dateIds:string[], placeIds:string[], actionIds:string[], sourceRefIds:string[]

  AliasV2:
    aliasId:string, entityId:string, value:string, kind:"spoken"|"written"|"historical"|"synonym"

  DateV2:
    dateId:string, label:string, fromYear:integer, toYear:integer,
    precision:"year"|"month"|"day"|"era", sourceRefIds:string[]

  PlaceV2:
    placeId:string, name:string, country:string,
    coordinates:{latitude:number,longitude:number}|null, sourceRefIds:string[]

  ActionV2:
    actionId:string, label:string, subjectEntityIds:string[],
    objectEntityIds:string[], placeIds:string[], dateIds:string[], sourceRefIds:string[]

  SourceRefV2:
    sourceRefId:string, uri:string, title:string, publisher:string,
    locator:string|null, accessedAt:string|null, supportsClaimIds:string[]

  PronunciationV2:
    pronunciationId:string, text:string, ipa:string|null,
    respelling:string|null, sourceRefIds:string[]

  NegativeContextV2:
    negativeContextId:string, beatIds:string[], entityIds:string[],
    mustAvoid:string[], reason:string, sourceRefIds:string[]

  StandardsStatusV2:
    status:"PASS"|"FAIL"|"BLOCKED", standardIds:string[],
    violations:{code:string,message:string,sourceRefIds:string[]}[]
  ```

  Schema constraints must require nonempty IDs/text arrays where stated, `toYear >= fromYear`, at least one of `ipa` or `respelling`, and at least one `mustAvoid` value per negative-context record.

- `build/contracts/s06_script_package.schema.json` — modify to contain only a compatibility `$ref` to `../schemas/ScriptPackageV2.schema.json`; remove competing field definitions.

- `build/tools/lib/script_package.mjs` — modify/add these named exports:

  ```js
  export function parseRetainedScript(scriptText)
    // -> { chapters, beats }

  export function convertS06ToScriptPackageV2({
    episodeId,
    scriptText,
    chapters,
    beats,
    claims,
    entities,
    aliases,
    dates,
    places,
    actions,
    sourceRefs,
    pronunciations,
    negativeContext,
    standardsStatus
  })
    // -> ScriptPackageV2

  export function validateScriptPackageV2(packageValue, {
    sourceText = undefined,
    requireContext = true
  } = {})
    // -> { valid:boolean, errors:Array<{code,path,message}> }

  export function assertScriptPackageV2(packageValue, options = {})
    // -> ScriptPackageV2; throws ScriptPackageValidationError on failure

  export function writeScriptPackageV2(outputPath, packageValue)
    // -> { outputPath, scriptHash, bytes }; atomic write
  ```

  `parseRetainedScript` may parse only explicit chapter/beat markers and prose spans. It must not infer entities, dates, places, actions, claims, or exclusions from keywords. `convertS06ToScriptPackageV2` must preserve input IDs, reject conflicts, validate all foreign keys, reject keyword-only beats with `KEYWORD_ONLY_CONTEXT`, and verify `sha256(scriptText) === scriptHash`.

- `scripts/EP001/script_package_v2.json` — generated runtime artifact written atomically by `writeScriptPackageV2`; do not hand-edit or commit a generated episode result.

- `build/tools/fixtures/script_package_v2_valid.json` — create a complete valid fixture containing at least two ordered chapters, three beats, the Hoover workers context, one claim, one entity with alias, 1930s date range, Hoover Dam place, construction action, source reference, pronunciation, negative context excluding office workers/modern equipment/unrelated dams, and `standardsStatus.status: "PASS"`.

- `build/tools/fixtures/script_package_v2_keyword_only.json` — create the invalid fixture `{ "keyword": "workers" }`; it must fail with `KEYWORD_ONLY_CONTEXT`.

- `build/tools/test_script_package_v2.mjs` — create a direct Node test file; import only the named exports from `build/tools/lib/script_package.mjs`. Do not create or use `build/test/script_package.test.mjs`, because the repository convention requires direct `build/tools/test_*.mjs` tests.

- `build/config/llm_routing.json` and `build/config/worker_orchestration.json` — do not modify in this lane. This implementation has no model route; the separate production-routing gate must reject any Astra/Sol production entry and allow only Opus 5.5 and Luna (Codex A/B), with medium/high effort and no `xhigh`/`max`.

## 3. Steps

1. Read `scripts/EP001/script.md` as UTF-8, retain its exact bytes/text, and calculate its SHA-256 hash.
2. Read the existing S06 inputs listed in `SYSTEM_INVENTORY.md`: beats, evidence claims, entities, sources, pronunciations, standards, and research evidence.
3. Parse only explicit chapter and beat boundaries; preserve their source order and prose spans.
4. Normalize each structured record into the V2 field names and preserve existing IDs.
5. Generate a missing ID only from a stable canonical value; fail when no canonical value exists.
6. Merge duplicate records only when their normalized content is identical; otherwise emit `CONTEXT_CONFLICT`.
7. Resolve every beat, claim, entity, alias, date, place, action, source, pronunciation, and negative-context reference.
8. Reject any beat containing only a keyword or free-text search term; require the contextual arrays and source span.
9. Map missing or unknown standards evidence to `BLOCKED`.
10. Validate the result against `build/schemas/ScriptPackageV2.schema.json` and the cross-reference rules in `validateScriptPackageV2`.
11. Write `scripts/EP001/script_package_v2.json` atomically and retain the legacy S06 artifacts for compatibility.
12. Run the direct unit test; leave child-process and retained evidence suites for the director’s integration environment.

## 4. Tests

- `build/tools/test_script_package_v2.mjs`

  Cases and exact assertions:

  - Valid fixture conversion: `assert.equal(result.schemaVersion, "ScriptPackageV2")`.
  - Prose retention: `assert.equal(result.scriptText, fixture.scriptText)` and `assert.equal(result.scriptHash, sha256(fixture.scriptText))`.
  - Ordering: `assert.deepEqual(result.chapters.map(x => x.order), [0, 1])` and each chapter’s `beatIds` must match `result.beats.filter(b => b.chapterId === chapter.chapterId).map(b => b.beatId)`.
  - Context presence: every beat must have nonempty `claimIds`, `entityIds`, `dateIds`, `placeIds`, `actionIds`, `sourceRefIds`, and `negativeContextIds`.
  - Hoover context: assert the entity label is `"construction workers"`, date range is `1931–1936`, place is `"Hoover Dam construction site"`, action labels include `"excavate"` or `"pour concrete"`, and `mustAvoid` includes `"office workers"` and `"modern construction equipment"`.
  - Source integrity: every claim `sourceRefId` and every beat `sourceRefId` must resolve to an item in `sourceRefs`; unresolved references must make `valid === false`.
  - Pronunciation integrity: every pronunciation must have `ipa` or `respelling`, and every pronunciation reference must resolve.
  - Standards mapping: missing standards input must produce `standardsStatus.status === "BLOCKED"`, never `"PASS"`.
  - Keyword-only rejection: validating `script_package_v2_keyword_only.json` must return `valid === false` and include an error with `code === "KEYWORD_ONLY_CONTEXT"`.
  - Conflict rejection: two records with the same ID and different normalized content must return `CONTEXT_CONFLICT`.
  - Schema rejection: remove `negativeContextIds` from one beat and assert failure with `MISSING_FIELD`.
  - Atomic output: write to a temporary path, assert the file parses as JSON, and assert its `scriptHash` matches the input text.

Director integration suites, because child-process suites can fail with `spawn EPERM` inside lanes:

- `npm run script:validate`
- `npm run research:evidence`
- `npm run research:evidence:merge`
- `npm run script:bind`
- The retained S06 conversion and evidence-validation suite associated with the current `build/contracts/s06_script_package.schema.json` consumer.

## 5. Acceptance

The lane must pass:

```sh
node --check build/tools/lib/script_package.mjs
node build/tools/test_script_package_v2.mjs
```

The director must additionally run the integration suites from section 4 with the required provider/model credentials and confirm:

- `scripts/EP001/script.md` is unchanged.
- The generated package validates against `build/schemas/ScriptPackageV2.schema.json`.
- No beat is keyword-only.
- Every factual claim has source provenance.
- No unknown standards state is accepted as `PASS`.
- No Astra/Sol production route is introduced by this lane.
- Retained S06 conversion and evidence validation pass in the director environment.

The required report line is:

```text
W293-READY-TO-SHIP: yes
```

Use `no` if any direct test, integration suite, schema check, prose-hash check, unresolved reference check, or production-route check fails.

## 6. Out of scope

- Rewriting or editing retained prose in `scripts/EP001/script.md`.
- Producing phoneme timing or changing S05/S02 alignment behavior.
- Deriving `VisualRequirementV1` or treatment opportunities in P03.
- Candidate discovery, provider queries, rights checks, technical media validation, or inventory selection.
- Storyboard allocation, overlays, tracking, 3D treatment qualification, rendering, or delivery QA.
- Provider live probes or provider-key handling.
- Changes to `build/config/llm_routing.json`, `build/config/worker_orchestration.json`, Astra/Sol cleanup, or production model orchestration.
- Adding any production route other than the separately governed Opus 5.5 and Luna routes.
- Candidate selection, phoneme alignment, or phoneme alignment artifacts, as explicitly excluded by the order.


## Amendment 1

1. **Preserve the existing S06 contract unchanged.**  
   Do not modify `build/contracts/s06_script_package.schema.json` and do not replace it with a `$ref`. Its current schema remains authoritative for the separate legacy S06 documents (`beats.json`, `sources.json`, `pronunciations.json`, and the other existing S06 artifacts) because the retained S06 conversion and evidence-validation consumers still validate those documents against that file. Existing S06 files remain readable and writable until downstream migration is complete.

   `build/schemas/ScriptPackageV2.schema.json` is authoritative only for the new aggregate `ScriptPackageV2` document. `convertS06ToScriptPackageV2` in `build/tools/lib/script_package.mjs` reads the legacy S06 records, validates their existing contract first, and produces `scripts/EP001/script_package_v2.json` separately. No legacy artifact is rewritten to the V2 shape.

2. **Remove all Hoover-specific fixture requirements.**  
   The retained source `scripts/EP001/script.md` concerns bread brands, so `build/tools/fixtures/script_package_v2_valid.json` and `build/tools/test_script_package_v2.mjs` must contain no Hoover, Hoover Dam, construction-worker, 1930s, excavation, concrete, or dam-specific values or assertions.

   The valid fixture must use the exact retained `scriptText`, chapter/beat prose, source spans, and source-backed contextual records from `scripts/EP001/script.md` and the existing S06/research evidence identified by `SYSTEM_INVENTORY.md`. Populate `entity.label`, `date.*`, `place.*`, `action.*`, `claim.*`, `sourceRefs.*`, `pronunciations.*`, and `negativeContext.*` only from those records. Preserve their existing IDs. Do not invent missing contextual evidence.

3. **Make the valid-fixture shape follow the retained script.**  
   Remove the artificial requirement that the fixture contain “at least two chapters” and “three beats.” `parseRetainedScript` must emit only the explicit chapter and beat boundaries present in `scripts/EP001/script.md`, in source order, with their actual prose spans. The test must assert that the emitted `order` values are monotonically source-ordered and that every `chapter.beatIds` list exactly matches the beats assigned to that chapter.

   If the retained script has fewer chapters or beats, the fixture and test use that actual count. Every emitted beat still requires nonempty `claimIds`, `entityIds`, `dateIds`, `placeIds`, `actionIds`, `sourceRefIds`, `pronunciationIds` where applicable, and `negativeContextIds`; conversion fails closed when existing evidence cannot supply a required field.

4. **Keep the keyword-only rejection fixture and make its error classification explicit.**  
   `build/tools/fixtures/script_package_v2_keyword_only.json` remains exactly:

   ```json
   { "keyword": "workers" }
   ```

   `validateScriptPackageV2` must detect this legacy keyword-only shape before ordinary V2 schema validation and return `valid: false` with an error whose exact `code` is `KEYWORD_ONLY_CONTEXT`. Missing V2 top-level fields or `additionalProperties` errors do not replace that required classification.

5. **Use the repository’s direct-test location.**  
   Create and run only `build/tools/test_script_package_v2.mjs`. Do not create or use `build/test/script_package.test.mjs`; `W293-LUNA.md` identifies that path as the original order wording, while the applicable repository convention in the Director notes is `build/tools/test_*.mjs`.

6. **Keep legacy integration validation in scope.**  
   The direct test must validate the new aggregate against `build/schemas/ScriptPackageV2.schema.json`. The director’s retained S06 conversion and evidence-validation suite must continue validating the unchanged `build/contracts/s06_script_package.schema.json` and its separate legacy documents. W293 is ready to ship only when both validation paths pass, along with the retained-script hash check and the direct acceptance commands.


## Amendment 2

1. **Proceed with implementation; do not invent the missing evidence.**  
   This amendment supersedes the full-context and retained-fixture requirements that prevent implementation. The supplied evidence is Luna’s report: `scripts/EP001/script.md` is unmarked prose, the 16 legacy beats lack structured contextual records, and `research/EP001` does not exist. No implementation source was attached that establishes additional evidence. Do not create research records, infer historical facts from narration, or treat visual anchors/query families as factual provenance.

2. **Separate structural validity from contextual readiness.**  
   In `build/schemas/ScriptPackageV2.schema.json`, add the required top-level field:
   ```text
   contextStatus: "READY" | "BLOCKED"
   ```
   Keep all previously specified top-level arrays required, but permit empty arrays. Keep every beat reference-array field required, but permit empty arrays. An empty array means “no supported records available,” not “not applicable” or “verified absent.”

   `validateScriptPackageV2(packageValue, { requireContext: false })` validates schema, IDs, populated references, conflicts, hashes, and spans without demanding unavailable context. It must never waive malformed records, unresolved populated references, or factual claims without sources.

   Keep `requireContext: true` as the default. In that mode, additionally require, for every beat:
   - Nonempty `claimIds`, `entityIds`, `dateIds`, `placeIds`, `actionIds`, `sourceRefIds`, and `negativeContextIds`.
   - A non-null `chapterId` and `sourceSpan`.
   - A resolvable reference for every populated ID.

   `aliasIds` and `pronunciationIds` may be empty in either mode; do not invent aliases or pronunciations merely to populate them. Existing pronunciation records must still contain `ipa` or `respelling`.

   Compute `contextStatus` as `READY` exactly when those strict context requirements pass; otherwise use `BLOCKED`. Reject an incorrectly declared status with `CONTEXT_STATUS_MISMATCH`. Standards readiness remains separate.

3. **Represent the unmarked retained script without fabricated chapters or boundaries.**  
   `parseRetainedScript(scriptText)` in `build/tools/lib/script_package.mjs` must return:
   ```js
   { chapters: [], beats: [] }
   ```
   for the reported unmarked `scripts/EP001/script.md`. Do not synthesize a chapter, title, or script-derived beat. This parser result does not discard the independently supplied legacy beats.

   Amend `BeatV2`:
   ```text
   chapterId: string | null
   sourceSpan: {startChar: integer>=0, endChar: integer>=0} | null
   legacyRecord: object | null
   ```
   All three fields are required. `legacyRecord` is the untouched legacy beat object, validated against the existing legacy contract; its keys are not renamed. This explicit compatibility payload is the exception to closed V2 object definitions.

   For EP001, emit the 16 legacy beats in their existing array order. Preserve each existing beat ID, set `order` to its zero-based array index, set `prose` to its existing narration verbatim, and set `chapterId` and `sourceSpan` to `null`. Store the complete original beat in `legacyRecord`, preserving timing, visual anchors, query families, and source IDs. Do not assert that legacy narration is an exact substring of retained prose.

   Chapters remain `[]`. A null span is structurally valid but blocks strict context validation. For non-null spans, use zero-based, end-exclusive JavaScript string offsets; require in-bounds spans and exact equality between `prose` and the corresponding `scriptText` slice.

4. **Normalize only records supported by actual inputs.**  
   `convertS06ToScriptPackageV2` must validate present legacy inputs against the unchanged `build/contracts/s06_script_package.schema.json` before normalization. Missing optional context inputs normalize to empty arrays; a nonexistent `research/EP001` is not an implementation error. Present but invalid inputs remain errors.

   For each context record, emit a V2 record only when supplied evidence supports every required V2 value. Do not fill unknown values with invented labels, placeholder sources, fabricated URLs, zero years, or generic exclusions. Existing documented IDs remain unchanged.

   For a legacy beat, populate a V2 reference array only with IDs of successfully normalized, actually related records. Original source IDs whose source records are absent or incomplete remain in `legacyRecord`; do not copy them into `sourceRefIds` as dangling V2 references. Explicitly supplied V2 references that do not resolve must still fail with `BROKEN_REFERENCE`.

   Existing duplicate-ID conflicts remain `CONTEXT_CONFLICT`. Every emitted factual claim must have at least one resolving `sourceRefId`; absence remains `MISSING_FIELD`. Missing structured claims, dates, places, actions, or negative context must leave their arrays empty and make `contextStatus` `BLOCKED`.

5. **Permit a blocked conversion artifact, not unattended downstream use.**  
   `convertS06ToScriptPackageV2` must construct the package, compute `contextStatus`, and call `assertScriptPackageV2(result, { sourceText: scriptText, requireContext: false })`. It must not fail solely because evidence is missing.

   `writeScriptPackageV2` must also validate with `requireContext: false` before its atomic write. It may write a structurally valid blocked package to `scripts/EP001/script_package_v2.json`; that generated episode artifact must not be committed.

   The known EP001 missing-context case must produce `contextStatus: "BLOCKED"`. Any consumer requiring contextual readiness must use the default strict validator and refuse this package. V2 is therefore an additive migration artifact in W293, not a replacement production input. Do not migrate downstream consumers in this lane. This prevents structural success from silently authorizing context-free video production.

6. **Keep standards evidence independent and conservative.**  
   Missing or unknown standards input must produce exactly:
   ```json
   {
     "status": "BLOCKED",
     "standardIds": [],
     "violations": []
   }
   ```
   Explicit supported standards evidence may produce `PASS` or `FAIL`; absence of violations alone is not evidence of `PASS`. Neither `contextStatus: "READY"` nor successful schema validation overrides a blocked or failed standards status.

7. **Correct the hash requirement to match the converter’s inputs.**  
   In `build/tools/lib/script_package.mjs`, extend the converter argument object with optional `expectedScriptHash`. Compute `scriptHash` as SHA-256 of `Buffer.from(scriptText, "utf8")`. If `expectedScriptHash` is supplied and differs, throw `ScriptPackageValidationError` with code `SCRIPT_HASH_MISMATCH`.

   For retained conversion, read `scripts/EP001/script.md` as bytes, calculate `expectedScriptHash` from those bytes, decode UTF-8 without normalization, and verify that re-encoding reproduces the original bytes. Reject a non-round-trippable input; never repair it. Pass the expected hash to the converter.

   Validation must always verify the package’s internal text/hash pair. When `sourceText` is supplied, also require exact text equality. Leave `scripts/EP001/script.md` byte-for-byte unchanged.

8. **Make the retained fixture valid structurally and explicitly blocked.**  
   `build/tools/fixtures/script_package_v2_valid.json` now means “structurally valid,” not “ready for contextual production.” Build it from the actual retained script and legacy inputs using the conversion rules above. It must contain:
   - Exact retained `scriptText` and its computed hash.
   - `chapters: []`.
   - The 16 ordered legacy beats, with preserved IDs, narration, and `legacyRecord`.
   - Only supported normalized contextual records.
   - `contextStatus: "BLOCKED"`.
   - Evidence-derived standards status, or the exact blocked default in decision 6.

   Generate this fixture through the converter and commit the fixture, not the runtime episode output. Do not add Hoover-related material or artificial chapter/context records to this retained fixture.

   For positive strict-validation tests, explicitly permit **synthetic, in-memory test data** in `build/tools/test_script_package_v2.mjs`. Use a separate `episodeId: "TEST_SYNTHETIC"` and clearly fictional text, sources, and context. Never merge that data into EP001 or represent it as retained research evidence.

9. **Update the direct tests to exercise both validation modes.**  
   Create and run only `build/tools/test_script_package_v2.mjs`. Tests must assert:
   - Unmarked retained prose parses to empty chapter/beat arrays.
   - Legacy conversion retains all 16 beats, original IDs, array order, narration, and complete legacy records.
   - Missing research/context inputs do not prevent structural conversion.
   - The retained fixture passes the authoritative V2 schema and validation with `requireContext: false`.
   - The same fixture fails default strict validation with `MISSING_FIELD` errors for missing required context; `contextStatus` is `BLOCKED`.
   - Synthetic complete data passes strict validation; removing a required contextual reference makes it fail.
   - Missing a required reference-array **field** fails in both modes, even though an empty array is structurally permitted.
   - Broken populated references, unsupported factual claims, ID conflicts, incorrect context status, and hash mismatches fail in both modes.
   - Missing standards evidence produces `BLOCKED`, never `PASS`.
   - Atomic writing succeeds for the structurally valid blocked fixture.
   - Conversion is deterministic and retained script bytes remain unchanged.

   Keep `build/tools/fixtures/script_package_v2_keyword_only.json` exactly `{ "keyword": "workers" }`. Both validation modes must report `KEYWORD_ONLY_CONTEXT` before ordinary schema errors. Full legacy narration accompanied by its original structured legacy record is not keyword-only merely because contextual evidence is absent.

10. **Preserve compatibility and amend the shipping gate explicitly.**  
    Do not change `build/contracts/s06_script_package.schema.json`, existing legacy artifacts, `build/config/llm_routing.json`, or `build/config/worker_orchestration.json`. `build/schemas/ScriptPackageV2.schema.json` governs only the new aggregate. No model/provider calls or routing changes are authorized.

    Run:
    ```sh
    node --check build/tools/lib/script_package.mjs
    node build/tools/test_script_package_v2.mjs
    ```
    The director must still run the previously listed legacy integration suites and confirm schema validation, retained-byte/hash preservation, populated-reference integrity, and unchanged routing.

    `W293-READY-TO-SHIP: yes` now means the additive converter and its fail-closed readiness gate pass those checks. An **expected and tested** EP001 strict-context rejection is not an implementation failure. It does not authorize production consumption of that package. Report `no` while required checks are unrun or if any actual check fails. Filling EP001’s missing evidence and enabling strict production consumption require a separate evidence-backed order.


I’m checking the actual EP001 artifacts, legacy schema, and converter/test conventions so the amendment resolves Luna’s contradictions against the repository rather than against the prose alone.I’ll verify the exact legacy field names and the current validator behavior, then return only the replacement amendment section with explicit file, field, and acceptance decisions.## Amendment 1

1. **Treat EP001’s files as legacy component artifacts, not as a complete V2 or complete S06 package.**  
   The existing `beats.json` and `sources.json` artifacts reported in `W293-LUNA.md` must remain readable without adding V2 fields. Missing `sectionStart`, `visualIntent`, `anchors`, `claimBindings`, and `unmatchedFactualSentences` is therefore a compatibility condition, not a conversion error. The converter must not validate these component records as `ScriptPackageV2` records.

2. **Preserve the legacy S06 contract file unchanged.**  
   Do not modify `build/contracts/s06_script_package.schema.json`, and do not replace it with a `$ref`. Existing complete S06 documents and their consumers continue to use that contract. The EP001 compatibility reader in `build/tools/lib/script_package.mjs` must accept the exact observed legacy component shapes and must not return `INVALID_LEGACY_INPUT` solely because V2 fields such as `sectionStart` or `claimBindings` are absent.

3. **Add an explicit compatibility payload to `BeatV2`.**  
   In `build/schemas/ScriptPackageV2.schema.json`, define these required fields exactly:

   ```text
   chapterId: string | null
   sourceSpan: { startChar: integer, endChar: integer } | null
   legacyRecord: object | null
   ```

   `legacyRecord` must contain the complete original legacy beat object, with its original keys and values unchanged. Do not add `sectionStart`, `visualIntent`, `anchors`, or any other fabricated property to that object. `additionalProperties: false` remains in force for `BeatV2`; the unrestricted object is allowed only inside `legacyRecord`.

4. **Convert EP001’s legacy beats without inventing chapter or span data.**  
   For the unmarked `scripts/EP001/script.md`, `parseRetainedScript(scriptText)` must return exactly:

   ```js
   { chapters: [], beats: [] }
   ```

   `convertS06ToScriptPackageV2` must independently emit all 16 legacy beats in their existing array order. For each emitted beat:

   ```text
   beatId       = original legacy beat ID
   order        = zero-based legacy array index
   prose        = original legacy narration verbatim
   chapterId    = null
   sourceSpan   = null
   legacyRecord = complete untouched legacy beat object
   ```

   Do not synthesize chapters, titles, source spans, or substring relationships between legacy narration and `script.md`.

5. **Keep V2 reference fields present but permit unavailable context.**  
   Every emitted `BeatV2` must contain these fields, even when no supported evidence exists:

   ```text
   claimIds
   entityIds
   aliasIds
   dateIds
   placeIds
   actionIds
   sourceRefIds
   pronunciationIds
   negativeContextIds
   ```

   Empty arrays are valid structural values. For EP001, populate an array only with a successfully normalized, related, resolvable V2 record. Do not copy unresolved legacy source IDs into `sourceRefIds`, and do not create placeholder claims, entities, dates, places, actions, pronunciations, or negative-context records.

6. **Accept the observed `sources.json` shape without adding legacy fields.**  
   `sources.json` must continue to contain its existing `sources` data only. Do not add `claimBindings` or `unmatchedFactualSentences`, and do not require them during EP001 conversion. Normalize an item into `sourceRefs` only when it supplies every required `SourceRefV2` value and can support a valid V2 reference. Unsupported or incomplete source items remain in the unchanged legacy artifact and are omitted from `sourceRefs`; the resulting package is context-blocked.

7. **Separate structural validation from contextual readiness.**  
   Add this required top-level field to `build/schemas/ScriptPackageV2.schema.json`:

   ```text
   contextStatus: "READY" | "BLOCKED"
   ```

   `validateScriptPackageV2(packageValue, { requireContext: false })` must validate schema shape, hashes, IDs, spans, conflicts, and every populated reference without requiring contextual arrays to be nonempty. The default `requireContext: true` must additionally require each beat to have nonempty `claimIds`, `entityIds`, `dateIds`, `placeIds`, `actionIds`, `sourceRefIds`, and `negativeContextIds`, plus non-null `chapterId` and `sourceSpan`.

   EP001 must produce `contextStatus: "BLOCKED"`. A package is `READY` only when those strict requirements pass. An incorrect declared value must return `CONTEXT_STATUS_MISMATCH`.

8. **Allow a structurally valid blocked EP001 package.**  
   `convertS06ToScriptPackageV2` and `writeScriptPackageV2` must validate EP001 with `requireContext: false`, so missing legacy context does not abort conversion or atomic writing. The generated `scripts/EP001/script_package_v2.json` may be written for validation but must not be committed or consumed by downstream production stages. Strict consumers must call the default validator and reject its `contextStatus: "BLOCKED"` result.

9. **Keep the retained source byte-exact.**  
   Read `scripts/EP001/script.md` as UTF-8 bytes, compute `sha256(Buffer.from(scriptText, "utf8"))`, and preserve the exact text in `scriptText`. Validate the internal `scriptHash` always; when `sourceText` is provided, require exact text equality. Do not alter `scripts/EP001/script.md`, normalize line endings, or derive legacy beat prose from it.

10. **Update the authoritative V2 schema and implementation only in the V2 files.**  
    `build/schemas/ScriptPackageV2.schema.json` is authoritative for the aggregate package. `build/tools/lib/script_package.mjs` must implement the compatibility behavior above. `build/contracts/s06_script_package.schema.json`, the existing EP001 legacy artifacts, `build/config/llm_routing.json`, and `build/config/worker_orchestration.json` must remain unchanged.

11. **Make the direct tests assert the compatibility result.**  
    `build/tools/test_script_package_v2.mjs` must verify that:

    - `parseRetainedScript` returns empty `chapters` and `beats` for the unmarked retained script.
    - Conversion retains all 16 legacy beats, original IDs, order, narration, and complete `legacyRecord` objects.
    - Missing `sectionStart`, `visualIntent`, `anchors`, `claimBindings`, and `unmatchedFactualSentences` do not produce `INVALID_LEGACY_INPUT`.
    - The EP001 fixture passes structural validation with `requireContext: false`.
    - The same fixture fails strict validation with `MISSING_FIELD` errors and remains `contextStatus: "BLOCKED"`.
    - Unresolved populated references, malformed V2 records, ID conflicts, hash mismatches, and incorrect `contextStatus` fail in both modes.
    - The exact fixture `{ "keyword": "workers" }` returns `KEYWORD_ONLY_CONTEXT` before ordinary schema errors in both modes.
    - Synthetic in-memory data may be used only to prove that a complete strict-context package can reach `contextStatus: "READY"`.

12. **Change the shipping interpretation.**  
    `W293-READY-TO-SHIP: yes` is allowed when the additive converter, structural V2 validation, byte/hash preservation, compatibility tests, and unchanged legacy-contract checks pass. EP001’s expected strict-context failure is a passing fail-closed readiness result. No EP001 package may be treated as production-ready until a separate evidence-backed change supplies the missing contextual records.
