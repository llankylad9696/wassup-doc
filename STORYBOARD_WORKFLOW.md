# Media-first storyboard workflow

Claude and Codex follow this same file sequence. Chat memory is not evidence, and no stage may infer that an earlier stage probably happened.

## 1. Discover before drafting

Create `build/media_plan.json` from the semantic beats. Every visual allocation has one `allocationId`, a named fallback ladder, consecutive `rung` numbers, and one of two outcomes:

- `selected`: this rung produced the independently reviewed final media asset.
- `documented-miss`: the relevant provider suite was searched and the strongest current candidates were materially reviewed and rejected before the next rung was attempted.

Run the complete provider search, write the batch-bound shortlist, create strips/previews/waveforms, and inspect them. Video review records the visible action interval. Audio review requires listening to the review file and records the audible interval. Images/documents/maps require a real visual preview. Then write `selections.json` for selected rungs and `misses.json` for failed rungs.

`misses.json` cannot be a sentence saying nothing was found. It binds the current candidate batch, identifies the independent critic, covers the current top five candidates when five exist, records what was actually seen/heard, and identifies the failed acceptance dimensions. A genuine all-provider zero result uses `verifiedZeroResult: true` only after every provider/query attempt completed successfully.

Apply selections, then run `npm run media:census`. The census blocks on any missing provider/query attempt, unavailable relevant provider, stale batch, missing review artifact, missing selection, unverified miss, wrong media type, changed file, or malformed fallback chain.

## 2. Fallback endings

A chain normally ends in exactly one `selected` rung. If all real-media rungs miss, the final miss may declare `fallbackTerminal: "generated"` or `"designed"`.

- Generated terminal: the storyboard uses `allocationMode: "generated-fallback"`; every primary asset is a registered, independently reviewed GPT Image 2 reconstruction with the full-beat `Recreated with AI` disclosure.
- Designed terminal: the storyboard uses `allocationMode: "designed-fallback"`; every primary asset is a materialized HyperFrames design specification.
- Planned branded takeovers, explainers, and other intentional broadcast moments use `allocationMode: "designed-first"`. They require a substantive rationale and a real design specification; they are not a loophole for missing b-roll.

## 3. Three real storyboard passes

Start only from a `ready` census.

1. Write a draft input from `production/storyboard/REVISION_INPUT.example.json`, then run `npm run storyboard:cycle -- --submit-revision <file>`.
2. A separate critic run reviews every scene using `REVIEW_INPUT.example.json`, then runs `npm run storyboard:cycle -- --submit-review <file>`.
3. Revise the actual scene graph, resolve every finding ID, and submit again.
4. Repeat until at least three distinct scene-graph hashes and three bound reviews exist. The final review must be a clean PASS with every scene covered exactly once and zero findings.
5. Run `npm run storyboard:cycle -- --lock`. This validates and locks `build/storyboard/final.json` (the real beats[] artifact — the legacy `production/SCENES.json` scenes[] subsystem was deleted 2026-07-27, see PIPELINE_STATE.md P2f), writes an immutable hash chain, and runs `npm run storyboard -- lock` + `storyboard:compile`. A failed validation rolls the lock and compiled file back.

Changing only summaries, timestamps, author IDs, or review prose does not count as a revision. The scene graph itself must change.

## 4. What the final validator proves

- continuous scene and primary-visual timelines with no uncovered frames;
- adaptive shot lengths based on narrative function and information density;
- source edits stay inside decoded duration and independently verified usable intervals;
- no loops and no asset reuse except a separated, justified callback (maximum twice);
- no excessive consecutive or runtime share for one visual type;
- sourced media exactly matches the current applied manifest and candidate batch;
- generated and designed fallbacks match the completed census route;
- still-image treatment inputs are real, and no static still is used as a motion treatment;
- cold open, early payoff, turning point, ending resolution, hero moments, pattern interrupts, and runtime-scaled broadcast-design floors/ceilings are satisfied;
- every transition has a narrative reason, not merely an effect name.

After lock, music/SFX planning and HyperFrames composition use these exact timings. They may not silently replace a selected asset, shorten a verified interval beyond usability, introduce a loop, or substitute a different treatment.
