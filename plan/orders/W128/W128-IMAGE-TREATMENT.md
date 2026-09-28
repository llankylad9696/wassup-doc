# Work order W128-IMAGE-TREATMENT — wire still-image treatment (cutout + depth + 2.5D parallax) into production so HyperFrames treatments can use it

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W128`. Do the work yourself; never re-dispatch it. No commits; do not edit the control packet. Offline only; mock networks.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session; the user is present and has directly ordered this work. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin.
User (verbatim, 2026-09-27): "since we now have the full hyperframes catalog at our disposal when does the system decide when to use what and what fits where ... they are very important in terms of getting that very high quality result ... in my prototype i had said images needed certain treatment but i think hyperframes also handles that".

## Findings (director)
- build/tools/lib/depth_map.mjs (Depth Anything V2 Small ONNX) is not invoked by any production stage (docs/PARALLAX_CONTRACT.md).
- build/tools/author_storyboard_draft.mjs gates parallax-2.5d on an existing cutout at assets/cutouts/<allocationId>.png, but no production stage runs cutout generation (cutout.mjs / chroma_key.mjs / remove-background), so every still falls to the push/blur family.
- build/config/image_treatment_policy.json governs eligibility.

## Task
1. Add a deterministic production step (between S16 apply / S18 census and S21 storyboard — pick the minimal correct place in the 10-phase map; prefer extending an existing step over a new stage) that, for each selected still: classifies treatment eligibility per image_treatment_policy.json (subject separability, resolution, rights allow derivatives, factual/evidence stills that must not be altered), produces a cutout (existing local tooling; no paid API) and a depth map where eligible, verifies alpha (rgba) and edge quality, and records hash-bound treatment evidence consumed by the storyboard scaffold/catalog ranking so parallax-2.5d, cutout and depth-driven HyperFrames treatments become real, verified options.
2. Respect the HARD RULE "no local media library": cutouts/depth maps are transient episode media, purged at S30 like other episode media (coordinate with W124's purge — reuse its classes; do not duplicate).
3. The storyboard author prompt/ranking must receive treatment availability per beat (compact), and the binder must verify any chosen parallax/cutout treatment has its layers.
4. Tests: fixture stills (a separable subject, an evidence document that must stay unaltered, a low-res image) → correct eligibility, rgba verified, parallax becomes selectable only with real layers; purge at close. Keep runtime bounded (GPU/ONNX local; mock heavy models in tests).
Run focused tests + `npm run test:affected -- --base HEAD` + the protected critical list.

## Final message (<150 words)
Where it runs in the pipeline, eligibility rules, what HyperFrames treatments it unlocks, tests.
