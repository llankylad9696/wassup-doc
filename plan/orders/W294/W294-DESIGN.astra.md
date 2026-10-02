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
