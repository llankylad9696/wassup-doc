## 1. Decisions

- Freeze `HEAD`, not the working-tree state; record the 40-character commit from `git rev-parse HEAD` as `engineCommit`.
- Use SHA-256 over exact file bytes; reject missing, non-regular, or symlinked retained artifacts rather than guessing.
- Retain S01–S08 evidence in place; record paths, byte counts, stage IDs, and hashes without rerunning any stage.
- Define `narrationHash` as `assets/TH_Converted.mp3`; define `scriptHash` as `scripts/EP001/script.md`; define `transcriptHash` as `videos/EP001/build/transcript/audio.json`.
- Hash the report canonically by replacing its stored `baselineReportHash` value with 64 zeroes before hashing, avoiding a self-referential hash.
- Keep the baseline manifest outside its own artifact list; otherwise the manifest hash would be circular.
- Do not modify provider, model, treatment, or production-routing configuration; this order has no production route and makes no provider calls.
- Preserve the current retained evidence even if later qualification reveals phoneme, provider, or 3D blockers; this freeze is an identity baseline, not a production-readiness approval.
- No prior draft diff was supplied; retain no draft changes.

## 2. Files

- **Create `build/config/w260_baseline.json`**
  - JSON schema fields:
    ```json
    {
      "schemaVersion": "W260-BaselineConfigV1",
      "orderId": "W260",
      "episodeId": "EP001",
      "hashAlgorithm": "sha256",
      "followSymlinks": false,
      "reportPath": "plan/orders/W260/W260.report.md",
      "manifestPath": "plan/orders/W260/W260.retained_artifacts.json",
      "scriptPath": "scripts/EP001/script.md",
      "narrationPath": "assets/TH_Converted.mp3",
      "transcriptPath": "videos/EP001/build/transcript/audio.json",
      "artifactPaths": [
        {"stageIds":["S01"],"path":"PIPELINE_STATE.md","kind":"stage-evidence"},
        {"stageIds":["S01"],"path":"build/STAGE_STATUS.md","kind":"stage-evidence"},
        {"stageIds":["S02","S03"],"path":"build/production_mode.json","kind":"stage-evidence"},
        {"stageIds":["S02"],"path":"production/SUPERVISOR_POLICY.json","kind":"stage-evidence"},
        {"stageIds":["S03"],"path":"build/preflight_result.json","kind":"stage-evidence"},
        {"stageIds":["S03"],"path":"build/preflight_pass.json","kind":"stage-evidence"},
        {"stageIds":["S04"],"path":"build/intake/EP001.json","kind":"stage-evidence"},
        {"stageIds":["S04"],"path":"build/intake/current_input_binding.json","kind":"stage-evidence"},
        {"stageIds":["S05"],"path":"assets/TH_Converted.mp3","kind":"narration"},
        {"stageIds":["S05"],"path":"videos/EP001/build/transcript/audio.json","kind":"transcript"},
        {"stageIds":["S06"],"path":"scripts/EP001/script.md","kind":"script"},
        {"stageIds":["S06"],"path":"scripts/EP001/narration.txt","kind":"narration-text"},
        {"stageIds":["S06"],"path":"scripts/EP001/beats.json","kind":"stage-evidence"},
        {"stageIds":["S06"],"path":"scripts/EP001/sources.json","kind":"stage-evidence"},
        {"stageIds":["S06"],"path":"scripts/EP001/pronunciations.json","kind":"stage-evidence"},
        {"stageIds":["S06"],"path":"scripts/EP001/authoring_manifest.json","kind":"stage-evidence"},
        {"stageIds":["S06"],"path":"metadata/EP001/youtube.md","kind":"stage-evidence"},
        {"stageIds":["S06"],"path":"scripts/EP001/standards_preflight.json","kind":"stage-evidence"},
        {"stageIds":["S06"],"path":"research/EP001/evidence_queries.json","kind":"stage-evidence"},
        {"stageIds":["S06"],"path":"research/EP001/candidate_ledger_delta.json","kind":"stage-evidence"},
        {"stageIds":["S06"],"path":"research/EP001/evidence_research.json","kind":"stage-evidence"},
        {"stageIds":["S07"],"path":"build/briefing_ack.json","kind":"stage-evidence"},
        {"stageIds":["S08"],"path":"build/media_preflight_pass.json","kind":"stage-evidence"}
      ]
    }
    ```

- **Modify `build/tools/lib/stage_input_fingerprint.mjs`**
  - Preserve all existing exports and behavior.
  - Add:
    - `sha256File(filePath: string | URL): Promise<string>`
    - `sha256Text(text: string): string`
    - `canonicalizeBaselineReport(reportText: string): string`
    - `computeCanonicalReportHash(reportText: string): string`
  - `canonicalizeBaselineReport` must replace the value following `baselineReportHash` with 64 zeroes and leave all other bytes unchanged.

- **Create `build/tools/lib/w260_baseline.mjs`**
  - Add:
    - `hashRetainedArtifact({ repoRoot: string | URL, relativePath: string }): Promise<{path: string, bytes: number, sha256: string}>`
    - `createRetainedEvidenceManifest({ repoRoot: string | URL, config: object, engineCommit: string, reportText: string }): Promise<object>`
    - `validateRetainedEvidenceManifest({ repoRoot: string | URL, config: object, manifest: object, reportText: string, expectedEngineCommit?: string }): Promise<{ok: boolean, errors: string[]}>`
  - Manifest schema fields:
    ```json
    {
      "schemaVersion": "W260-RetainedEvidenceV1",
      "orderId": "W260",
      "episodeId": "EP001",
      "hashAlgorithm": "sha256",
      "engineCommit": "<40 hex>",
      "scriptHash": "<64 hex>",
      "narrationHash": "<64 hex>",
      "transcriptHash": "<64 hex>",
      "baselineReportHash": "<64 hex>",
      "reportPath": "plan/orders/W260/W260.report.md",
      "artifacts": [
        {
          "stageIds": ["S01"],
          "path": "relative/repo/path",
          "kind": "stage-evidence",
          "bytes": 123,
          "sha256": "<64 hex>"
        }
      ]
    }
    ```
  - Validation must fail on missing fields, duplicate paths, missing files, changed byte counts, changed hashes, wrong stage IDs, wrong engine commit, wrong report hash, or any path outside the repository root.

- **Create `build/tools/freeze_w260_baseline.mjs`**
  - Direct CLI with exactly:
    - `node build/tools/freeze_w260_baseline.mjs --write`
    - `node build/tools/freeze_w260_baseline.mjs --check`
  - `--write` reads `W260_ENGINE_COMMIT`, writes `plan/orders/W260/W260.retained_artifacts.json`, and updates the fixed report fields.
  - Refuse `--write` unless `W260_ENGINE_COMMIT` matches `/^[0-9a-f]{40}$/`.
  - `--check` exits `0` only when the manifest, report, and all configured artifacts validate; otherwise exits `1`.
  - It must not read provider keys or call a provider/model.

- **Create `plan/orders/W260/W260.retained_artifacts.json`**
  - Write the exact `W260-RetainedEvidenceV1` manifest produced from the configuration above.
  - Do not include the manifest itself in `artifacts`.

- **Modify `plan/orders/W260/W260.report.md`**
  - Include exact fields: `engineCommit`, `scriptHash`, `narrationHash`, `transcriptHash`, `baselineReportHash`, `manifestPath`, and the complete retained-artifact table.
  - State that S01–S08 were retained and not rerun.
  - The final line must be exactly:
    `W272-READY-TO-SHIP: yes` when all acceptance commands pass; otherwise `W272-READY-TO-SHIP: no`.

- **Create `build/tools/test_stage_input_fingerprint.mjs`**
  - Direct Node test file; no `node:test` aggregator and no child-process dependency.

- **Create `build/tools/test_hoover_retained_hashes.mjs`**
  - Direct Node test file; no provider/model access.

- **Create `build/tools/test_w260_integration.mjs`**
  - Director-only integration suite; it may spawn the CLI and must not be run inside a lane sandbox.

## 3. Steps

1. Check out the W260 lane base and capture:
   ```sh
   export W260_ENGINE_COMMIT="$(git rev-parse HEAD)"
   ```
2. Add `build/config/w260_baseline.json` exactly as specified; do not add provider or model keys.
3. Add the hashing and canonical-report exports to `stage_input_fingerprint.mjs` without changing existing fingerprint output.
4. Add `w260_baseline.mjs` with regular-file, path-containment, SHA-256, schema, and report-hash validation.
5. Add `freeze_w260_baseline.mjs`.
6. Create the report’s fixed headings and placeholder `baselineReportHash` value; include the exact artifact list and retained-evidence statement.
7. Run:
   ```sh
   W260_ENGINE_COMMIT="$W260_ENGINE_COMMIT" node build/tools/freeze_w260_baseline.mjs --write
   ```
8. Confirm the generated manifest contains all S01–S08 paths, exact byte counts, hashes, `engineCommit`, script/narration/transcript hashes, and canonical report hash.
9. Add the two direct tests and the Director-only integration suite.
10. Do not rerun S01–S08, AssemblyAI, any provider, any model, or any render stage.
11. Run the direct tests and `--check`; only then write `W272-READY-TO-SHIP: yes`.

## 4. Tests

- **`build/tools/test_stage_input_fingerprint.mjs`** — run directly with `node`.
  - Hashing:
    - Assert `sha256Text("abc") === "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"`.
    - Assert `sha256File` returns the same digest for a fixture containing `abc`.
    - Assert the returned byte count equals the fixture byte length.
  - Canonical report hashing:
    - Assert two reports differing only in the stored `baselineReportHash` produce the same `computeCanonicalReportHash`.
    - Assert changing any other report byte changes the canonical hash.
  - Fingerprint compatibility:
    - Assert the existing stage fingerprint export remains callable.
    - Assert changing `engineCommit` changes the fingerprint.
    - Assert changing an input artifact hash changes the fingerprint.

- **`build/tools/test_hoover_retained_hashes.mjs`** — run directly with `node`.
  - Configuration:
    - Assert `schemaVersion === "W260-BaselineConfigV1"`.
    - Assert `orderId === "W260"` and `episodeId === "EP001"`.
    - Assert `hashAlgorithm === "sha256"` and `followSymlinks === false`.
    - Assert the configured stage IDs are exactly `S01` through `S08`.
  - Manifest:
    - Assert `schemaVersion === "W260-RetainedEvidenceV1"`.
    - Assert `engineCommit`, `scriptHash`, `narrationHash`, `transcriptHash`, and `baselineReportHash` match their required formats.
    - Assert every configured path occurs exactly once in the manifest.
    - Assert every configured path exists, is regular, and has the recorded byte count and SHA-256 hash.
    - Assert `scriptHash` equals the hash of `scripts/EP001/script.md`.
    - Assert `narrationHash` equals the hash of `assets/TH_Converted.mp3`.
    - Assert `transcriptHash` equals the hash of `videos/EP001/build/transcript/audio.json`.
    - Assert the manifest’s `baselineReportHash` equals the canonical hash of `plan/orders/W260/W260.report.md`.
    - Assert no artifact path contains `..`, is absolute, or resolves outside the repository.
  - Retention:
    - Assert the manifest contains evidence for every stage S01–S08.
    - Assert no provider/model route or credential field exists in the manifest or W260 config.

- **`build/tools/test_w260_integration.mjs`** — Director runs this at integration because it spawns a child process.
  - Invoke `node build/tools/freeze_w260_baseline.mjs --check`; assert exit status `0`.
  - Invoke the two direct tests; assert both exit status `0`.
  - Assert the report contains exactly one final line matching `^W272-READY-TO-SHIP: (yes|no)$`.
  - Assert the line is `W272-READY-TO-SHIP: yes` only when all validation commands pass.
  - Run any repository `node --test` aggregator and child-process orchestration suite only in the Director environment; do not run those suites in the lane.

## 5. Acceptance

Direct lane commands:

```sh
node --check build/tools/lib/stage_input_fingerprint.mjs
node --check build/tools/lib/w260_baseline.mjs
node --check build/tools/freeze_w260_baseline.mjs
node build/tools/test_stage_input_fingerprint.mjs
node build/tools/test_hoover_retained_hashes.mjs
node build/tools/freeze_w260_baseline.mjs --check
git diff --check
grep -Fx 'W272-READY-TO-SHIP: yes' plan/orders/W260/W260.report.md
```

Director integration commands:

```sh
W260_EXPECTED_ENGINE_COMMIT="$(git rev-parse HEAD)" \
  node build/tools/test_w260_integration.mjs
```

The Director must additionally run the repository’s child-process orchestration and `node --test` aggregators outside the lane sandbox. No provider/model probe is part of this order.

Required report line:

```text
W272-READY-TO-SHIP: yes
```

## 6. Out of scope

- Rerunning S01–S08 or changing retained script, narration, transcript, or stage evidence.
- Phoneme alignment, transcript augmentation, or any P00–P13 migration work.
- Provider contracts, provider live probes, candidate discovery, rights review, or media downloads.
- Astra, Sol, Opus, Luna, Gemini, AssemblyAI, or any other provider/model call.
- Production routing changes in `build/config/llm_routing.json` or `build/config/worker_orchestration.json`.
- 3D, treatment, render, alignment, storyboard, music, SFX, or delivery changes.
- Replacing or deleting historical evidence because current readiness evidence is incomplete.
- Treating `W272-READY-TO-SHIP` as approval to restart Hoover; it only reports completion of this baseline-freeze lane.


## Amendment 1

1. **Resolve `sha256File` as a digest-only API.** In `build/tools/lib/stage_input_fingerprint.mjs`, implement and export exactly:

   ```js
   sha256File(filePath: string | URL): Promise<string>
   ```

   It must resolve to one lowercase 64-character SHA-256 hex string. It must not return an object, tuple, or `.bytes` property. Preserve all existing exports and fingerprint behavior.

2. **Move byte-count reporting to the retained-artifact API.** In `build/tools/lib/w260_baseline.mjs`, `hashRetainedArtifact({ repoRoot, relativePath })` must return exactly:

   ```js
   {
     path: relativePath,
     bytes: <number>,
     sha256: <64 lowercase hex string>
   }
   ```

   `bytes` must be calculated from the same file bytes used to produce `sha256`, after rejecting missing, non-regular, symlinked, or out-of-root paths. The manifest must store this `bytes` value; `sha256File` remains responsible only for the digest.

3. **Correct the direct fingerprint test requirement.** In `build/tools/test_stage_input_fingerprint.mjs`, change the fixture assertion to:

   ```js
   assert.equal(await sha256File(fixturePath), SHA256_ABC);
   ```

   Do not inspect a byte count on the `sha256File` return value. Verify byte length separately with the fixture file’s byte length, or verify the `{ bytes, sha256 }` result through `hashRetainedArtifact` in `build/tools/test_hoover_retained_hashes.mjs`.

4. **Keep all manifest fields unchanged.** `scriptHash`, `narrationHash`, `transcriptHash`, and every artifact `sha256` field remain strings containing lowercase 64-character SHA-256 digests. Artifact byte counts belong only in each manifest artifact’s `bytes` field.

5. **Acceptance update.** The acceptance command for `build/tools/test_stage_input_fingerprint.mjs` passes when `sha256File` returns the expected digest and the retained-artifact test verifies byte counts through `hashRetainedArtifact`. No caller may expect `sha256File` to include byte-count data.


## Amendment 2

1. **Freeze the available evidence and explicitly record absence.** This amendment supersedes every requirement in the original design and Amendment 1 that requires all configured files to exist or every artifact hash to be a string. Luna reports that `build/production_mode.json`, `build/preflight_result.json`, `build/intake/EP001.json`, `videos/EP001/build/transcript/audio.json`, and `build/media_preflight_pass.json` are absent. Their absence must be recorded without blocking implementation. Do not rerun stages, restore files from another checkout, manufacture placeholders, or reconstruct artifacts from the attached JSON excerpts. A complete manifest means every configured path is accounted for, including missing paths.

2. **Keep the configured inventory unchanged; version the revised contract.** In `build/config/w260_baseline.json`:
   - Set `schemaVersion` to `"W260-BaselineConfigV2"`.
   - Add `"missingArtifactPolicy": "record"`.
   - Preserve all 23 `artifactPaths` entries, their order, `stageIds`, and `kind`.
   - Preserve every other configuration field, including the EP001 paths, `hashAlgorithm: "sha256"`, and `followSymlinks: false`.

   Do not remove missing paths from the inventory or substitute EP002 paths.

3. **Represent availability explicitly in `plan/orders/W260/W260.retained_artifacts.json`.** In `build/tools/lib/w260_baseline.mjs`, make `createRetainedEvidenceManifest` produce `"schemaVersion": "W260-RetainedEvidenceV2"`. Add top-level `artifactAvailability`, set to `"complete"` when all configured paths are retained and `"incomplete"` when at least one is missing. This field describes file availability only. Each configured path must appear exactly once, in configuration order, using one of these shapes:

   ```json
   {
     "stageIds": ["S03"],
     "path": "build/preflight_result.json",
     "kind": "stage-evidence",
     "status": "retained",
     "bytes": 123,
     "sha256": "<64 lowercase hex>"
   }
   ```

   ```json
   {
     "stageIds": ["S03"],
     "path": "build/preflight_result.json",
     "kind": "stage-evidence",
     "status": "missing",
     "bytes": null,
     "sha256": null
   }
   ```

   The first shape is illustrative, not an assertion that this file exists. Compute actual status from the checkout. Preserve all other manifest fields and continue excluding the manifest itself from `artifacts`.

4. **Preserve strict hashing; handle absence in the inventory layer.** Keep the Amendment 1 APIs unchanged:
   - `sha256File` returns only a lowercase SHA-256 digest.
   - `hashRetainedArtifact` returns exactly `{path, bytes, sha256}` for a valid regular file and continues rejecting missing files.
   - `createRetainedEvidenceManifest` records `"missing"` only when a safely resolved configured path is absent, including an absent parent directory.

   In `build/tools/lib/w260_baseline.mjs`, reject absolute paths, `..` path segments, paths escaping `repoRoot`, and symlinks in any existing component below the resolved repository root. A dangling symlink is an error, not a missing artifact. Permission errors, non-directory parents, directories at artifact paths, other non-regular files, and read failures remain errors. Never convert arbitrary filesystem exceptions into missing records. Calculate each retained artifact’s byte count and digest from the same bytes.

5. **Use nullable identity hashes without inventing content.** In the manifest and report:
   - `scriptHash` equals the retained entry’s `sha256` for `scripts/EP001/script.md`, or `null` when that entry is missing.
   - `narrationHash` equals the retained entry’s `sha256` for `assets/TH_Converted.mp3`, or `null` when missing.
   - `transcriptHash` equals the retained entry’s `sha256` for `videos/EP001/build/transcript/audio.json`, or `null` when missing.

   Render null report values as the literal `null`. All three fields remain mandatory. `engineCommit` remains a lowercase 40-character commit, and `baselineReportHash` remains a lowercase 64-character digest. Do not use zero digests, empty strings, or hashes of attached excerpts to represent missing artifacts. The 64-zero substitution remains exclusively the report-hash canonicalization operation.

6. **Do not treat the supplied EP002 records as EP001 qualification evidence.** The attached `production_mode.json` and `preflight_result.json` explicitly contain `"episode": "EP002"`; `media_preflight_pass.json` contains EP002 both at the top level and in `coverage.episode`. Their `"codex-only"` and `"PASS"` values do not establish EP001 readiness. Do not copy these excerpts into missing `build/` files. If any such file actually exists at its configured path, hash its exact bytes as historical evidence and state its EP002 scope in the report. Keep its configured `stageIds` unchanged: those IDs label inventory associations and do not certify stage completion. Do not change routing to match provider names embedded in historical evidence.

7. **Validate the frozen availability state.** Update `validateRetainedEvidenceManifest` in `build/tools/lib/w260_baseline.mjs` and `--check` in `build/tools/freeze_w260_baseline.mjs` as follows:
   - Require the V2 schemas, policy, mandatory fields, exact configured inventory, and matching `stageIds` and `kind`; reject duplicates, omissions, and extra entries.
   - For `"retained"`, require a safe regular file with the recorded byte count and digest.
   - For `"missing"`, require `bytes === null`, `sha256 === null`, and continued safe absence at that path.
   - Fail if a retained file disappears or changes, or a missing file appears. Such changes require a separately authorized baseline update.
   - Validate `artifactAvailability`, nullable identity hashes, report fields and table, canonical report hash, and engine identity against these rules.

   Recorded absence is valid baseline data. `--check` exits `0` for a consistent incomplete inventory and `1` for validation errors. Preserve the `W260_ENGINE_COMMIT` format requirement and use the captured, runtime-matched HEAD identity; do not derive a replacement identity from working-tree changes.

8. **Make the report truthful and readiness specific to this order.** In `plan/orders/W260/W260.report.md`, retain all required fields, add `artifactAvailability`, and render one table row for every configured path with columns `stageIds`, `path`, `kind`, `status`, `bytes`, and `sha256`. Use literal `null` for unavailable sizes and hashes. Include these exact statements:

   ```text
   S01–S08 were not rerun. Available configured artifacts were retained in place; missing configured artifacts are recorded explicitly.
   Stage IDs identify configured inventory associations; they do not certify stage completion or EP001 applicability.
   W272 readiness certifies completion of this baseline inventory and its validation only. It does not certify complete S01–S08 evidence, production readiness, or authorization to restart Hoover.
   ```

   Remove any unconditional assertion that all S01–S08 evidence was retained. Missing entries alone must not force `W272-READY-TO-SHIP: no`.

9. **Finalize the report without invalidating its hash.** In `build/tools/freeze_w260_baseline.mjs`, `--write` must preserve the report’s existing readiness value and default it to `no` when creating the report. On subsequent writes, require the existing manifest’s artifact inventory, availability, hashes, and engine identity to remain valid; permit recalculating the report hash after report changes. Do not silently accept artifact changes during report finalization.

   Run the lane acceptance commands except the final readiness `grep` with the marker set to `no`. After they pass, set the single final line to `W272-READY-TO-SHIP: yes`, run `--write` again to hash that final report, and rerun the full lane acceptance commands. Any failure leaves the marker at `no`; refresh the canonical hash after that change when the unchanged artifact baseline still validates. `--check` must validate either readiness value so the initial validation is possible. Director integration remains a separate required integration check.

10. **Replace existence-only tests with availability tests and proceed with implementation.** In `build/tools/test_hoover_retained_hashes.mjs`, replace V1 assertions and unconditional existence/digest assertions with the V2 rules above. Require inventory coverage of S01–S08; do not require an existing file for every stage. Add temporary-fixture cases for a missing transcript yielding `transcriptHash: null`, a valid incomplete manifest, a missing file subsequently appearing, a retained file disappearing or changing, a dangling symlink, an unsafe parent path, and a non-absence filesystem error. Tests must not create missing evidence at the real configured paths.

    Preserve Amendment 1’s digest-only tests in `build/tools/test_stage_input_fingerprint.mjs`. Update `build/tools/test_w260_integration.mjs` to accept a validated incomplete inventory with readiness `yes` and to reject inconsistent availability records. Keep all existing acceptance command paths and the Director-only restriction on child-process suites. Luna must now implement the configuration, helpers, CLI, manifest, report, and tests; the reported missing files are no longer a reason to stop.
