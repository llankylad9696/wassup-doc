# Storyboard workflow — compatibility pointer

This file is retained only because older tooling/docs may link to it. It is **not** a second storyboard doctrine.

Authoritative current contracts:

1. `production/EXECUTION_MAP.json` — machine authority for S18-S24 ownership, scripts, evidence, transitions and recovery.
2. `PRODUCTION_EXECUTION_BLUEPRINT.md` — human summary of that map.
3. `build/config/storyboard_intelligence.json` and the current storyboard schemas/gates — detailed validation policy.

## Current production sequence

Storyboarding begins only after S18 has a current gap-free media census and S19/S20 have completed their required audio work.

### S21 — bounded creative convergence

- Prepare the deterministic storyboard/editorial scaffold.
- The outer supervisor authors the remaining creative decisions in a revision envelope without inventing sources or changing locked media/timing bindings.
- Submit the revision through the canonical `storyboard:cycle` route.
- A separate independent reviewer produces the current review evidence.
- If the review is clean, **lock immediately**.
- If it fails, submit a finding-resolving changed revision and re-review.
- The current contract allows **1-3 reviewed revisions maximum**; it does not require three failed/revised passes merely to satisfy a count.
- A revision that changes only prose metadata/author IDs without resolving the actual findings is not convergence.

S21 owns the cycle-finalization lock only. It does not hand-author canonical render input or `build/data.mjs`.

### S22 — deterministic aggregate bridge

After a clean S21 lock, the canonical aggregate bridge performs:

`storyboard lock -> compile -> media geometry -> render_input.json -> compatibility data.mjs -> compile/timestamp verification`

The bridge is deterministic. It must not invent missing editorial copy, sources, treatment strategy, or scene placement. Fix the owning storyboard/transcript/media input when it fails; never hand-edit `build/data.mjs`.

### S23-S24

S23 generates the composition/render plan from the verified S22 package. S24 slices and runs the full structural/sequence/text/layout/media audit. Renderer/audit code executes already-resolved creative decisions; it does not create a parallel creative policy.

## Media/fallback boundary

Media selection and fallback eligibility are owned upstream by S15-S18, not by storyboard convenience:

- a real sourced pick must be independently reviewed and applied before census;
- a documented miss must be backed by current provider/review evidence;
- generation is residual-only after explicit terminal eligibility and the S17 registration/independent-review chain;
- factual/product/named/action evidence may not be replaced by invented media merely because a storyboard needs coverage;
- planned designed scenes are valid only when the current media/scene contracts classify them as designed work rather than counterfeit evidence.

For all current details, follow the machine map. If this pointer ever disagrees with it, update or delete this pointer rather than changing production to match stale prose.
