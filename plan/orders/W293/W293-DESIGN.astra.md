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
