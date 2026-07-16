# Run failure playbook — Claude and Codex

Read `build/RUN_SUMMARY.md` first. Do not retry a failed assembly unchanged and do not inspect
the raw run log unless the summary is insufficient. Gates stay fail-closed; fix the producing
artifact or generator, never the gate.

## VISUALQA reports 10/10 chapters but semantic QA is missing

1. Confirm chapter renders exist.
2. Put the bundled binary on PATH for this shell on Windows:
   `$env:PATH=(Resolve-Path 'node_modules/ffmpeg-static').Path+';'+$env:PATH`.
3. Run `node build/tools/audit_semantic_frames.mjs EPxxx`.
4. If beat windows are unresolved, fix real transcript cues and ensure `build/data.mjs` exposes
   parseable item timing records (`n`, `announce`, `end`). Re-review and re-lock the storyboard.
5. Review every extracted frame against `review_sheet.json`. Never stamp a repeated, irrelevant,
   or contradictory visual. Write substantive verdicts, then run `--verify`.

## Many semantic frames show the same unrelated item

Audit `build/gen.mjs` media binding before rendering again:

- Every item must consume its own locked storyboard media.
- Reviewed stock in `beat.media` must enter that item's b-roll chain.
- Never use an episode-wide generic designed-image pool for every item.
- Finite unique item visuals should cover the semantic checkpoint; return to talking head for
  uncovered time rather than looping or substituting unrelated media.

## Storyboard lock rejects sourced-media action windows

The separate stock manifest flow is retired. The current chain is
`assets/history/_review/candidates.json` -> current strips/previews/waveforms ->
`selections.json`/`misses.json`/`shortlist.json` -> separate `review_attestation.json` ->
`assets/history/history_manifest.json` -> `build/storyboard/media_census.json`. Never hand-edit
the manifest to repair a review. Fix the exact current review evidence, rerun
`npm run history:review`, and apply the attested batch. Video entries use `stripReviewed`,
`verifiedContent`, `actionVisibleFrom`, `actionVisibleUntil`, and `hasCameraMotion`; the action
window must stay within the probed clip duration.

## Re-run strategy

Run generation and the full pre-render audit after fixes. The user-owned wrapper remains the
only assembly entrypoint. Existing matching slices/renders may be reused only when the wrapper
and content hashes allow it; never add a skip or stale-pass escape hatch.

## A generated or sourced image looks static, cheap, or uses the wrong motion

1. Read the beat's locked `motionTreatment` and `motionRationale`; do not patch rendered HTML.
2. Check `build/config/image_treatment_policy.json` and the episode's style profile.
3. For `parallax-2.5d`, verify the real `foregroundFile`; for `collage-build`, verify 3–5
   distinct relevant `collageFiles`. Never fabricate or duplicate inputs to satisfy the gate.
4. Use `contextual-evidence` only for an evidence/archive/proof function. Use `layered-blur` for
   a single flattened image. Texture is optional and cannot replace motion.
5. Confirm the still meets the generated-image production floor (1600x900 landscape or 900x1600
   portrait), is clear and artifact-free, is tinted where Gate 2N requires it, and is never visually
   static for more than 3 seconds. Fix the source/prompt or storyboard choice, run a fresh
   independent critic, re-lock, compile, regenerate, and re-audit.

## API sourcing must remain first choice

Run `npm run media:preflight` before candidate sourcing. API-first means the complete configured
suite: Pexels, Pixabay, Unsplash, Wikimedia, Internet Archive, Logo.dev, Brandfetch, Freesound,
Klipy, Openverse, and NASA—not only the stock-video pair. A valid key is not enough. If DNS
resolves but provider TLS fails, record an API-network blocker and stop the sourcing stage;
do not interpret zero candidates as a legitimate media search result and do not silently make
the local library the first choice. Once connectivity is restored, run the schema-v3 plan ->
immutable candidates -> strip/preview/waveform review -> separate `history:review` attestation
-> apply -> media census flow. If candidate generation fails, inspect
`assets/history/_review/candidate_failure.json`; no usable partial batch is written.

If a full-provider run is interrupted before that terminal failure artifact exists, inspect
`assets/history/_review/candidate_progress.json`. It is deliberately stamped
`running-not-usable` or `failed-not-usable` and can never satisfy review, census, storyboard,
or render gates. Resume only after the atomic stage is no longer active. The sourcing engine
uses fixed bounded concurrency while preserving deterministic provider/query order; do not
replace it with serial requests or unbounded `Promise.all`. On a normal provider/plan failure,
the invocation ledger must retain a redacted uncaught-error summary and
`candidate_failure.json` must name every failed provider/query. A missing usable
`candidates.json` always means sourcing did not pass.
# Contextual sourcing refusal

If a media plan or review fails for placeholder queries, incomplete passes, or premature
generation, do not edit the gate and do not accept the existing miss. Re-author the allocation
with literal-subject, visible-action, and contextual-substitute passes (minimum two concrete
queries each), rerun the complete applicable provider suite, inspect current artifacts, and only
then attest a miss or selection. A contextual substitute may communicate the narration truthfully
without repeating its exact noun.

# Documentary evidence sourcing refusal

For `documentary-evidence-first`, do not descend because a literal keyword was weak. Verify the
named-entity, date/era, location, primary-source-artifact, archival-audiovisual, and contextual
passes across every enabled archival provider. A selection must preserve title, creator, date,
record URL, rights evidence, exact fact supported, source class, and story function. Stock can
bridge a sequence but cannot be represented as an archival fact. If NARA/LOC/Wikimedia/Europeana/
DPLA/Smithsonian/Internet Archive or activated Trove fails its live contract, fix that provider;
do not count the route as exhausted. Generated reconstruction remains last and disclosed.
