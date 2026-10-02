## 1. Decisions

- **Use `NarrationAlignmentV1` as the only timing input:** downstream timing gates must consume the retained alignment artifact, never raw S05 transcript segments; this prevents silent timing divergence.
- **Implement word alignment only:** no phoneme fields, aligner, phoneme gate, or retranscription; phonemes remain the separate plan blocker.
- **Retain the existing S05 audio/transcript:** compute a fresh SHA-256 audio hash and validate retained word records; do not call AssemblyAI or any other provider.
- **Generate deterministic IDs:** assign words `w-000001`, `w-000002`, etc. in source order; do not guess or preserve unreliable provider IDs.
- **Require chapter boundaries:** missing, overlapping, out-of-range, or word-unreferenced boundaries fail closed as `MISSING_FIELD` or `SCHEMA_MISMATCH`.
- **Require exact audio metadata:** duration in milliseconds and sample rate in hertz come from ffprobe; unavailable metadata blocks retention.
- **Use strict validation:** reject empty words, invalid confidence, reversed/overlapping timing, duplicate IDs, audio-hash mismatch, and unknown schema fields.
- **Use the fixed retained artifact path:** `videos/EP###/build/transcript/narration_alignment.v1.json`.
- **Use schema version `1.0.0`:** the artifact type is `NarrationAlignmentV1`; no unversioned compatibility shape is accepted.
- **Keep production routing unchanged:** this mechanical lane adds no model/provider route, no Astra/Sol route, no Luna decision route, no provider key, and no `xhigh`/`max` effort setting.
- **No prior draft diff was supplied:** retain no earlier draft changes; implement only the decisions above.

## 2. Files

- **Create `build/tools/lib/narration_alignment.mjs`**
  - Export:
    ```js
    export const NARRATION_ALIGNMENT_SCHEMA_VERSION = "1.0.0";

    export function validateNarrationAlignment(
      alignment,
      { expectedAudioHash = null } = {}
    ) -> { ok: true, value: object } | {
      ok: false,
      errors: Array<{ code: string, path: string, message: string }>
    };

    export function adaptRetainedS05({
      transcript,
      audio: { hash, durationMs, sampleRateHz },
      chapters,
      provenance: {
        sourceArtifactPath,
        sourceArtifactHash,
        engineCommit,
        inputFingerprint
      }
    }) -> object;

    export async function readRetainedS05({
      audioPath,
      transcriptPath,
      chapters,
      episodeId,
      engineCommit,
      probeAudio = probeAudioFile
    }) -> object;

    export async function writeNarrationAlignmentArtifact({
      artifactPath,
      alignment
    }) -> void;

    export function assertNarrationTimingSource(
      alignment,
      expectedAudioHash
    ) -> object;
    ```
  - `adaptRetainedS05` accepts S05 word fields `text`, `start` or `startMs`, `end` or `endMs`, and `confidence`; if both aliases exist they must be numerically identical, otherwise validation fails.
  - Output fields:
    ```json
    {
      "artifactType": "NarrationAlignmentV1",
      "schemaVersion": "1.0.0",
      "audio": {
        "sha256": "64 lowercase hex characters",
        "durationMs": "integer >= 1",
        "sampleRateHz": "integer >= 1"
      },
      "words": [
        {
          "wordId": "w-000001",
          "text": "non-empty trimmed string",
          "startMs": "integer >= 0",
          "endMs": "integer > startMs",
          "confidence": "number in [0,1]"
        }
      ],
      "chapters": [
        {
          "chapterId": "non-empty string",
          "startMs": "integer >= 0",
          "endMs": "integer > startMs",
          "startWordId": "existing wordId",
          "endWordId": "existing wordId"
        }
      ],
      "provenance": {
        "source": "retained-s05",
        "retained": true,
        "sourceArtifactPath": "repo-relative string",
        "sourceArtifactHash": "sha256:64-hex",
        "adapter": "build/tools/lib/narration_alignment.mjs",
        "adapterVersion": "1.0.0",
        "engineCommit": "non-empty string",
        "inputFingerprint": "sha256:64-hex"
      }
    }
    ```
  - The validator must enforce ordering, non-overlap, chapter containment, exact word references, duration bounds, SHA-256 format, and `additionalProperties: false` semantics.

- **Create `build/schemas/NarrationAlignmentV1.schema.json`**
  - JSON Schema draft 2020-12.
  - Required top-level fields: `artifactType`, `schemaVersion`, `audio`, `words`, `chapters`, `provenance`.
  - `artifactType.const`: `NarrationAlignmentV1`.
  - `schemaVersion.const`: `1.0.0`.
  - `audio.required`: `sha256`, `durationMs`, `sampleRateHz`.
  - `words.minItems`: `1`; required fields: `wordId`, `text`, `startMs`, `endMs`, `confidence`.
  - `wordId.pattern`: `^w-[0-9]{6}$`.
  - `chapters.minItems`: `1`; required fields: `chapterId`, `startMs`, `endMs`, `startWordId`, `endWordId`.
  - `provenance.required`: `source`, `retained`, `sourceArtifactPath`, `sourceArtifactHash`, `adapter`, `adapterVersion`, `engineCommit`, `inputFingerprint`.
  - Semantic ordering and cross-record checks remain in `validateNarrationAlignment`.

- **Modify `build/tools/transcribe_aai.mjs`**
  - Add/export:
    ```js
    export async function retainS05NarrationAlignment({
      audioPath,
      transcriptPath,
      chapters,
      episodeId,
      engineCommit,
      episodeDir
    }) -> Promise<{
      artifactPath: string,
      alignment: object
    }>;
    ```
  - Read the retained S05 transcript and audio, probe audio metadata, call `readRetainedS05`, validate it, and atomically write:
    `path.join(episodeDir, "build/transcript/narration_alignment.v1.json")`.
  - Preserve existing `audio.json`; it is provenance input only and is not a pacing source.
  - Do not add retranscription or provider calls.

- **Modify `build/tools/lib/stage_input_fingerprint.mjs`**
  - Add/export:
    ```js
    export function buildNarrationAlignmentInputFingerprint({
      episodeId,
      audioHash,
      transcriptHash,
      chapters,
      engineCommit
    }) -> string;
    ```
  - Return a SHA-256 hash of canonical JSON containing exactly those five inputs plus `schemaVersion: "1.0.0"`.
  - The S05 retained adapter must store this result in `provenance.inputFingerprint`.

- **Modify `production/EXECUTION_MAP.json`**
  - Add `videos/EP###/build/transcript/narration_alignment.v1.json` to S05 evidence.
  - Set the S05 alignment validator identifier to `narration-alignment-v1`.
  - Do not change unrelated stage ordering or provider/model routes.

- **Create `build/tools/test_narration_alignment.mjs`**
  - Direct, child-process-free unit test for the adapter and validator.

- **Create `build/test/narration_alignment.test.mjs`**
  - Compatibility entry point that directly imports and runs `build/tools/test_narration_alignment.mjs`, satisfying the order’s named acceptance path.

- **Create `build/tools/test_narration_alignment_fingerprint.mjs`**
  - Direct test for deterministic and input-sensitive fingerprinting.

- **Create `build/tools/test_s05_retained_artifact_validation.mjs`**
  - Integration-time retained S05 validation using real retained-artifact fixtures and ffprobe.

- **Create `build/tools/test_alignment_gate.mjs`**
  - Integration-time gate test proving timing consumers accept only a valid, audio-matching `NarrationAlignmentV1`.

## 3. Steps

1. Add `build/schemas/NarrationAlignmentV1.schema.json` with the exact fields and constraints above.
2. Add the pure validator, deterministic adapter, ffprobe-backed reader, timing-source assertion, and atomic writer to `build/tools/lib/narration_alignment.mjs`.
3. Add `buildNarrationAlignmentInputFingerprint` to `build/tools/lib/stage_input_fingerprint.mjs`; use canonical JSON and SHA-256.
4. Update `build/tools/transcribe_aai.mjs` to invoke the retained adapter after the existing S05 transcript/audio binding.
5. Require `chapters` from the S05 caller; fail rather than infer chapter boundaries.
6. Write the fixed artifact path and preserve `audio.json` unchanged as the retained source record.
7. Add the new artifact and validator name to the S05 evidence entry in `production/EXECUTION_MAP.json`.
8. Add direct unit tests for valid records, alias normalization, deterministic IDs, audio metadata, provenance, and every rejection condition.
9. Add fingerprint tests proving identical inputs produce identical hashes and each changed input changes the hash.
10. Add integration fixtures for retained S05 validation and alignment-gate rejection of missing, stale, malformed, and audio-mismatched artifacts.
11. Run the direct lane tests without child processes.
12. Have the director run the ffprobe/S05 retained-artifact and alignment-gate suites at integration; lanes must not attempt provider or model probes.

## 4. Tests

- **`build/tools/test_narration_alignment.mjs`**
  - Valid artifact: assert `ok === true`, `artifactType`, `schemaVersion`, audio metadata, three generated IDs, preserved text, and chapter references.
  - `start`/`end` input aliases: assert output uses `startMs`/`endMs`.
  - Both aliases disagree: assert `ok === false` and error code `SCHEMA_MISMATCH`.
  - Empty words: assert `ok === false` and `MISSING_FIELD`.
  - Duplicate/nonsequential source IDs: assert output IDs are exactly `w-000001`, `w-000002`, etc.
  - Reversed timing: assert `SCHEMA_MISMATCH`.
  - Overlapping words: assert `SCHEMA_MISMATCH`.
  - Confidence below `0` or above `1`: assert `SCHEMA_MISMATCH`.
  - Chapter outside audio duration: assert `SCHEMA_MISMATCH`.
  - Chapter references unknown word: assert `MISSING_FIELD`.
  - Missing provenance or `retained !== true`: assert `MISSING_FIELD`.
  - Expected audio hash mismatch: assert `assertNarrationTimingSource` throws/rejects with `SCHEMA_MISMATCH`.
  - Unknown top-level field: assert validation fails.

- **`build/tools/test_narration_alignment_fingerprint.mjs`**
  - Same inputs twice: assert fingerprints are identical 64-character lowercase hex strings.
  - Change audio hash, transcript hash, chapter list, episode ID, or engine commit one at a time: assert each fingerprint changes.
  - Assert schema version is included by changing the implementation constant in the test input fixture and verifying a different fingerprint.

- **`build/test/narration_alignment.test.mjs`**
  - Assert the canonical direct test module completes successfully; no subprocess spawning.

- **`build/tools/test_s05_retained_artifact_validation.mjs` — director integration**
  - Valid retained S05 audio/transcript/chapters: assert artifact exists at the fixed path, parses, validates, and its audio hash equals the retained audio hash.
  - Missing transcript word: assert typed `MISSING_FIELD`.
  - Missing sample rate/duration from ffprobe: assert typed `MISSING_FIELD`.
  - Corrupted or stale artifact: assert `narration-alignment-v1` fails.
  - Confirm no AssemblyAI/provider request is made.

- **`build/tools/test_alignment_gate.mjs` — director integration**
  - Valid alignment matching bound audio: assert gate passes.
  - Missing alignment artifact: assert gate blocks with `MISSING_FIELD`.
  - Wrong audio hash: assert gate blocks with `SCHEMA_MISMATCH`.
  - Invalid word timing: assert gate blocks with `SCHEMA_MISMATCH`.
  - Raw `audio.json` without `NarrationAlignmentV1`: assert gate does not pass.
  - Phoneme absence: assert no failure is attributed to this lane; no phoneme requirement is introduced.

## 5. Acceptance

The following commands must pass in the lane:

```bash
node --check build/tools/lib/narration_alignment.mjs
node --check build/tools/transcribe_aai.mjs
node --check build/tools/lib/stage_input_fingerprint.mjs
node build/tools/test_narration_alignment.mjs
node build/test/narration_alignment.test.mjs
node build/tools/test_narration_alignment_fingerprint.mjs
```

The director must additionally run at integration, outside the lane sandbox:

```bash
node build/tools/test_s05_retained_artifact_validation.mjs
node build/tools/test_alignment_gate.mjs
```

Acceptance also requires:

- `production/EXECUTION_MAP.json` parses and S05 declares the new retained artifact.
- No changed production route names `gpt-6-astra`, `Astra`, or `Sol`.
- No provider key or provider value is written by the lane.
- The retained artifact validates against `build/schemas/NarrationAlignmentV1.schema.json`.
- The report line is exactly:

```text
W294-READY-TO-SHIP: yes
```

## 6. Out of scope

- Phoneme records, phoneme alignment, phoneme aligner, phoneme gate, and retranscription.
- Changes to provider contracts, provider probes, media discovery, inventory, storyboard allocation, treatments, rendering, or delivery.
- New model/provider routes, Astra/Sol production use, Luna decision logic, or live provider requests.
- Changes to retained S05 transcript content beyond deterministic adaptation and validation.
- Replacing or deleting the existing `audio.json`; it remains input provenance, not pacing truth.


## Amendment 1

1. **Decision: W294 remains blocked; do not implement guessed integration.** The supplied context contains `W294-DESIGN.astra.md`, `W294-LUNA.md`, and Luna’s report—not the repository source. Exact chapter producers, timing consumers, and validator-dispatch fields cannot be established from this material. Keep `W294-READY-TO-SHIP: no`; do not claim tests passed.

2. **Chapter source: withdraw the instruction to require `chapters` from the existing S05 caller until its producer is identified.** Luna reports that S05 currently receives only audio, language, and output directory. The design’s proposed `chapters` parameter is not evidence of an existing upstream chapter source. Do not synthesize a single whole-audio chapter, infer chapters from transcript segments, invent a sidecar contract, or call a provider to obtain boundaries. Preserve the required `NarrationAlignmentV1.chapters` fields: `chapterId`, `startMs`, `endMs`, `startWordId`, and `endWordId`. Missing chapters must still block retention with `MISSING_FIELD`.

3. **Timing consumers: retain the sole-source requirement, but block production cutover until the actual consumers are enumerated.** Merely exporting `assertNarrationTimingSource` or adding S05 evidence does not wire a gate. Every existing consumer of `audio.json` timing must be identified before assigning migration edits. No consumer may silently fall back to raw transcript timing after cutover. Do not delete or replace `audio.json`; it remains retained provenance. An adapter-only implementation must not be reported as satisfying production gate integration.

4. **Required source evidence before implementation resumes:** provide:
   - `build/tools/transcribe_aai.mjs` and its actual S05 callers.
   - The existing chapter-producing code and a representative chapter artifact, if any.
   - Every module reading `audio.json` for timing, including indirect shared readers.
   - `production/EXECUTION_MAP.json` and the code that dispatches its validators.
   - `build/tools/lib/stage_input_fingerprint.mjs`.

   The next amendment must name the chapter producer, its availability before retention, the exact caller argument mapping, every timing-consumer file/function, and the actual registration point for `narration-alignment-v1`. If no upstream chapter producer exists, explicitly approve and specify one rather than assigning that design decision to Luna.

5. **Acceptance remains fail-closed.** Preserve the schema and validation requirements in `W294-DESIGN.astra.md`. Do not mark `build/tools/test_alignment_gate.mjs` complete based solely on direct tests of `assertNarrationTimingSource`; it must exercise the real consumer integration. Director integration must demonstrate that missing, malformed, stale, and audio-mismatched alignment artifacts block those consumers before timing is used. These requirements prevent an apparently valid retained artifact from masking continued production dependence on `audio.json`.


## Amendment 2

1. **Chapter producer: approve an authored-chapter producer; do not infer chapters from S05 segments.**
   - Create `build/tools/lib/narration_chapters.mjs` exporting:
     ```js
     export function produceNarrationChapters({
       episodeId,
       scriptPath = `scripts/${episodeId}/script.md`,
       beatsPath = `scripts/${episodeId}/beats.json`,
       transcript
     }) -> Array
     ```
   - Its authoritative chapter declarations are the existing S06 authored boundaries: beats where `sectionStart === true` or `chapterStart === true`. This matches `bindDirectorStructure()` and the existing `checkRetention({ chapters: beatsList.filter(...) })` call in `build/tools/validate_script_package.mjs`.
   - `script.md` headings and `beats.json` narration are used to bind each chapter’s authored beat range to the retained S05 words in source order. The producer must not use `audio.json.segments` as chapter boundaries, create a whole-audio fallback, or call a provider.
   - Emit one chapter per authored start beat:
     - `chapterId`: that beat’s existing non-empty `id`;
     - `startWordId`: deterministic `w-######` ID of the first word in the chapter;
     - `endWordId`: deterministic `w-######` ID of the last word before the next chapter, or the final retained word;
     - `startMs`/`endMs`: the referenced word timings.
   - If `script.md`, `beats.json`, authored chapter starts, or a word binding is missing or contradictory, throw/return typed `MISSING_FIELD` or `SCHEMA_MISMATCH`. Never synthesize chapters.
   - `chapters` are therefore available before retention: the S05 caller must load `scripts/${episodeId}/script.md` and `scripts/${episodeId}/beats.json`, call `produceNarrationChapters()`, and pass its result to `retainS05NarrationAlignment()`.

2. **S05 caller mapping: make the chapter argument explicit in `build/tools/transcribe_aai.mjs`.**
   - At the existing retained S05 audio/transcript binding, pass:
     ```js
     {
       audioPath,                                  // existing S05 bound audio path
       transcriptPath,                             // videos/EP###/build/transcript/audio.json
       chapters: produceNarrationChapters({
         episodeId,
         scriptPath: `scripts/${episodeId}/script.md`,
         beatsPath: `scripts/${episodeId}/beats.json`,
         transcript
       }),
       episodeId,                                  // existing EP### value
       engineCommit,                              // current engine commit
       episodeDir                                 // existing videos/EP### directory
     }
     ```
   - `retainS05NarrationAlignment()` must reject an omitted or empty `chapters` argument before writing anything.
   - `sourceArtifactPath` is exactly `videos/${episodeId}/build/transcript/audio.json`; `sourceArtifactHash` and the fingerprint’s `transcriptHash` are the SHA-256 of that file’s bytes. `audio.sha256` is the SHA-256 of `audioPath`.
   - Preserve `audio.json` unchanged. It remains S05 provenance/evidence only.

3. **S05 artifact and validator registration: use one literal identifier and two explicit registration points.**
   - In `build/tools/lib/narration_alignment.mjs`, add/export:
     ```js
     export const NARRATION_ALIGNMENT_VALIDATOR_ID =
       "narration-alignment-v1";
     ```
   - Runtime registration is the validation immediately before the atomic write in `retainS05NarrationAlignment()` in `build/tools/transcribe_aai.mjs`: call `validateNarrationAlignment()` and `assertNarrationTimingSource()`; do not write an invalid or audio-mismatched artifact.
   - Declarative registration is the S05 object in `production/EXECUTION_MAP.json`:
     - add `videos/EP###/build/transcript/narration_alignment.v1.json` to its existing `evidence` array;
     - add the exact literal `"narration-alignment-v1"` to its `validators` array.
   - The map-dispatch path must dispatch that literal to `validateNarrationAlignment` from `build/tools/lib/narration_alignment.mjs`. Do not create an alias, use `audio.json` as the validator target, or register a second alignment validator name.

4. **Timing-consumer inventory and migration: the following existing consumers must stop using raw transcript timing.**
   - `build/tools/validate_script_package.mjs`, function `validateScriptPackage()`:
     - remove the timing use of `readJson(videos/${episode}/build/transcript/audio.json)`;
     - load `videos/${episode}/build/transcript/narration_alignment.v1.json`;
     - validate it and pass the resulting `NarrationAlignmentV1` object to `evaluateScriptStandards()`;
     - retain `audio.json` in `BASE_AUTHORING_INPUTS` only as provenance/identity input, not as a timing object.
   - `build/tools/lib/channel_standards.mjs`, function `evaluateScriptStandards()`:
     - change its timing input contract from the raw `transcript` object to `alignment`;
     - derive duration, word timing, and chapter timing only from `alignment.audio`, `alignment.words`, and `alignment.chapters`;
     - remove all reads of `segments`, `audio.json`, or raw S05 transcript timing.
   - `build/tools/validate_sfx_plan.mjs`, function `validateSfxPlan()`:
     - replace `transcript.segments` duration calculation with `alignment.audio.durationMs / 1000`;
     - load and validate `videos/${episode}/build/transcript/narration_alignment.v1.json`;
     - fail with `MISSING_FIELD` when the artifact is absent and `SCHEMA_MISMATCH` for malformed/stale/audio-mismatched data;
     - the CLI may read `audio.json` only to obtain the already-bound audio hash, never `segments` or transcript timing.
   - These are the complete W294 timing consumers evidenced by the checkout: `validate_script_package.mjs` passes the raw transcript into `evaluateScriptStandards()`, and `validate_sfx_plan.mjs` directly reads `transcript.segments`. Any additional `audio.json` reader found during implementation must be classified as provenance-only or migrated before acceptance; no consumer may silently fall back to raw timing.

5. **Expected-audio binding is mandatory at every timing gate.**
   - Each migrated consumer must call:
     ```js
     assertNarrationTimingSource(alignment, expectedAudioHash)
     ```
   - `expectedAudioHash` must come from the S05-bound audio input, not from the alignment artifact itself. If the bound hash is unavailable, the consumer fails with `MISSING_FIELD`; it must not pass `null` or trust `alignment.audio.sha256`.
   - A valid `audio.json` without a valid `NarrationAlignmentV1` artifact is never sufficient to pass a timing gate.

6. **Alignment-gate test must exercise the real consumers, not only the helper.**
   - Update `build/tools/test_alignment_gate.mjs` to invoke the migrated `validateScriptPackage()` and `validateSfxPlan()` paths against fixtures.
   - Cover valid alignment, missing artifact, malformed artifact, stale artifact, wrong audio hash, invalid word timing, and raw `audio.json` without alignment.
   - `assertNarrationTimingSource()` unit coverage remains required, but does not count as consumer integration coverage.
   - Phoneme absence remains out of scope and must not fail this gate.

7. **Evidence and acceptance remain fail-closed.**
   - `production/EXECUTION_MAP.json` must retain `audio.json` as S05 provenance evidence and additionally declare:
     ```json
     "videos/EP###/build/transcript/narration_alignment.v1.json"
     ```
     plus validator ID:
     ```json
     "narration-alignment-v1"
     ```
   - The fixed artifact path remains:
     `videos/EP###/build/transcript/narration_alignment.v1.json`.
   - No AssemblyAI call, retranscription, provider route, Astra/Sol route, `xhigh`, or `max` setting may be added.
   - Luna may report `W294-READY-TO-SHIP: yes` only after the direct tests, the director’s ffprobe/S05 retained-artifact suite, the real-consumer alignment-gate suite, and the map/validator registration checks all pass.


## Amendment 1

1. **Decision: resume implementation; this amendment supersedes the contradictory consumer inventory and validator-registration instructions.** Luna’s findings are correct:
   - `build/tools/lib/sfx_autlace.mjs` is **not** the filename; modify **`build/tools/lib/sfx_autoplace.mjs`**. Its `readTranscript()`, `wordRows()`, `intervalsFor()`, and `autoPlaceSfx()` currently consume raw transcript timing.
   - `build/tools/author_sfx_autoplace.mjs`, `authorSfxAutoplace()`, supplies that timing through `transcriptFrom()`.
   - `build/tools/lib/recovery_resolver.mjs`, `validateDeclared()`, dispatches `validators[stage.recoveryValidator]`; an S05 `validators` array would not register anything.
   - Keep the existing schema, retained chapter producer, and other consumer migrations except where explicitly amended below. Do not claim tests have run.

2. **Decision: provide one synchronous retained-artifact loader for production consumers and recovery validation.** In `build/tools/lib/narration_alignment.mjs`, add:
   ```js
   export function loadNarrationTimingSource({
     root = process.cwd(),
     episodeId
   }) -> { alignment: object, expectedAudioHash: string };
   ```
   Implement it as follows:
   - Require `episodeId` in `EP###` form.
   - Read `build/intake/current_input_binding.json` beneath `root`; validate it with `validateCurrentInputBinding()` from `episode_intake.mjs`, and require `binding.episode === episodeId`.
   - Resolve `binding.audio.path` beneath `root`, reject repository escape, freshly SHA-256 hash the audio bytes, and require equality with `binding.audio.sha256`. These fields are evidenced by `intakeStartupValidator()` in `recovery_resolver.mjs`.
   - Read only the fixed alignment artifact `videos/${episodeId}/build/transcript/narration_alignment.v1.json`; call `assertNarrationTimingSource(alignment, expectedAudioHash)`.
   - Read the bytes of `videos/${episodeId}/build/transcript/audio.json` for provenance verification. Require the exact `provenance.sourceArtifactPath` and matching `sha256:`-prefixed `sourceArtifactHash`.
   - Recompute authored chapters with `produceNarrationChapters()`, passing absolute `scriptPath` and `beatsPath` beneath `root` and the retained transcript. Require exact canonical equality with `alignment.chapters`.
   - Recompute `buildNarrationAlignmentInputFingerprint()` using `episodeId`, the fresh audio hash, fresh transcript hash, recomputed chapters, and `alignment.provenance.engineCommit`. Compare against `provenance.inputFingerprint`, represented as `sha256:${fingerprint}`. The producer commit is provenance; a subsequent checkout commit alone does not invalidate retention.
   - Throw errors with `.code = "MISSING_FIELD"` for absent required files/fields and `.code = "SCHEMA_MISMATCH"` for malformed JSON, invalid records, contradictory bindings, or stale hashes/chapters.
   - Do not probe audio, write artifacts, adapt raw words into a replacement timing source, or call providers here. Reading raw words to verify authored chapter bindings is permitted; using them for downstream cue timing is not.

3. **Decision: migrate the SFX timing library without a raw-transcript compatibility fallback.** In `build/tools/lib/sfx_autoplace.mjs`:
   - Replace the `autoPlaceSfx()` parameters `transcript` and `narration` with required `alignment` and `expectedAudioHash`. Keep its exported aliases `buildSfxCuePlan`, `autoplaceSfx`, and `placeSfxCues` pointing to the migrated function.
   - Call `assertNarrationTimingSource(alignment, expectedAudioHash)` before any timing calculation, including before the existing disabled-SFX early return. Missing alignment or expected hash must fail; an empty palette is not a gate bypass.
   - Delete `readTranscript()`. Replace `wordRows()` with projection from validated `alignment.words` only:
     ```js
     { start: word.startMs / 1000, end: word.endMs / 1000, text: word.text }
     ```
     Preserve validated source order. Do not sort invalid timing into validity, concatenate segment words, accept timing aliases, or silently return empty intervals.
   - Change the public helper to:
     ```js
     export function shiftFromNarration(
       atSec,
       alignment,
       { expectedAudioHash, ...policyOptions } = {}
     )
     ```
     It must assert the timing source before constructing intervals. Move the existing interval-based shifting algorithm into a private `shiftFromIntervals()` helper; `autoPlaceSfx()` may use that helper after its single entry validation. Externally supplied interval objects must no longer bypass validation.
   - Reject supplied legacy `transcript` or `narration` options with `SCHEMA_MISMATCH`; update all repository callers and tests rather than silently ignoring those options.
   - Preserve locked beat/reveal/SOT composition timing and the existing `durationOf()` composition-duration calculation. Alignment is the sole **narration** timing source, not a replacement for final visual or SOT timing. Convert narration milliseconds to seconds exactly once; no inferred offsets or rescaling.

4. **Decision: the production SFX author loads alignment itself and cannot accept timing overrides.** In `build/tools/author_sfx_autoplace.mjs`:
   - Delete `transcriptFrom()` and remove the `transcript` argument from `authorSfxAutoplace()`.
   - Immediately after resolving and validating `resolvedEpisode`, call:
     ```js
     const { alignment, expectedAudioHash } =
       loadNarrationTimingSource({ root, episodeId: resolvedEpisode });
     ```
   - Pass those exact values to `autoPlaceSfx()`. Place them **after** `...options` so options cannot replace them. Reject `options.alignment`, `options.expectedAudioHash`, `options.transcript`, and `options.narration` with `SCHEMA_MISMATCH`.
   - Reject an explicitly supplied legacy top-level `transcript` argument with `SCHEMA_MISMATCH`. Remove CLI forwarding of `--transcript`; explicitly reject that flag with a message naming the fixed alignment path. Do not introduce an arbitrary `--alignment` path.
   - Do not read `input.transcriptFile` or `input.transcript` for timing; their presence in an older render-input document need not invalidate that document.
   - Missing or invalid alignment must throw before the output directory/temp file is created; an existing plan must remain unchanged.
   - Leave materialization, library selection, provider acquisition policy, and plan schema versions unchanged.

5. **Decision: register the S05 validator in the actual recovery dispatch, not an invented map dispatcher.**
   - In the S05 stage object in `production/EXECUTION_MAP.json`, preserve existing evidence and append:
     ```json
     "videos/EP###/build/transcript/narration_alignment.v1.json"
     ```
     Set:
     ```json
     "recoveryValidator": "narration-alignment-v1"
     ```
   - Withdraw the requirement to add this ID to `S05.validators`; remove that entry if introduced by W294. Preserve unrelated validator declarations.
   - In `build/tools/lib/recovery_resolver.mjs`, add:
     ```js
     export function narrationAlignmentRecoveryValidator(root, episode, evidence)
     ```
     Require `evidence` to include both fixed episode-relative transcript and alignment paths. Call `loadNarrationTimingSource({ root, episodeId: episode })`; return `{ ok: true, reason }` on success and `{ ok: false, code, reason }` on failure. Include the typed code in the failure reason.
   - Register this function under `"narration-alignment-v1"` in the existing frozen `validators` object. `validateDeclared()` remains the dispatcher; no second registry or generic `validators`-array dispatcher is required.
   - Do not enable `recoveryAuthoritativeCheckpoint`, change recovery safety flags, or treat artifact presence as producer completion. Existing `resolveRecovery()` semantics must continue to classify a completed stage with failed validation as `COMPLETED_STALE`.
   - Preserve the pre-write validation in `retainS05NarrationAlignment()` in `build/tools/transcribe_aai.mjs`. That is producer validation, not registry dispatch. Recovery validation must never rerun transcription or repair artifacts.

6. **Decision: expand the migration inventory and use the same production binding checks throughout.**
   - Required production entry points are now `validateScriptPackage()` in `build/tools/validate_script_package.mjs`, `validateSfxPlan()` in `build/tools/validate_sfx_plan.mjs`, and `authorSfxAutoplace()` in `build/tools/author_sfx_autoplace.mjs`.
   - All three load through `loadNarrationTimingSource()`. Retain the migration of `evaluateScriptStandards()` in `build/tools/lib/channel_standards.mjs` to validated alignment.
   - `autoPlaceSfx()` and public `shiftFromNarration()` independently enforce their explicit alignment/hash contracts.
   - Withdraw the assertion that two validators constitute a complete inventory. Classify additional raw-transcript readers as retention/provenance-only or migrate their narration timing before acceptance. No silent fallback is permitted.

7. **Decision: acceptance must prove both newly identified paths work and fail closed.**
   - Extend `build/tools/test_alignment_gate.mjs` to exercise real `authorSfxAutoplace()` output and the migrated library/public helper, alongside the two previously required validators.
   - Cover valid alignment; missing alignment/hash binding; malformed records; wrong audio hash; changed transcript bytes; changed authored chapters; legacy raw-transcript arguments; forbidden options overrides; raw `audio.json` without alignment; and disabled SFX with invalid alignment.
   - Include millisecond-to-second cue-shift assertions and verify failed authoring leaves an existing output file byte-identical.
   - Extend `build/tools/test_s05_retained_artifact_validation.mjs` to invoke `resolveRecovery()` with the actual S05 map entry and fixture journal completion: valid bound evidence passes; missing, corrupt, stale, or audio-mismatched alignment produces `COMPLETED_STALE`. Also prove valid artifacts without producer completion are not automatically accepted.
   - Add syntax checks for both SFX files and `recovery_resolver.mjs`; run affected direct SFX regression tests with alignment fixtures. Keep ffprobe/child-process integration suites with the director.
   - These checks address the concrete risks: divergent cue timing, thousand-fold unit errors, disabled-path/option bypasses, and a declared but undispatched validator. Report `W294-READY-TO-SHIP: yes` only after all original and amended acceptance checks pass; otherwise report `W294-READY-TO-SHIP: no`.
