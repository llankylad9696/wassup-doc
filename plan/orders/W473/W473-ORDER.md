# W473 unit-level reuse for P04/P06/P07/P11/P12: replace global invalidation keys with dependency projections (director, 2026-10-10)

Kind: architecture

START FROM: plan/orders/W472/W472_contract_reuse_audit.md ("Reuse" table + "unresolved owners" paragraph) and
plan/orders/W472/evidence/. W472 fixed P01 reuse (D1-D3, chapter-scoped, proven 8->0->1 calls). W465
(.worktrees/W465/plan/orders/W465/W465_forward_audit.md) fixed contract defects only. Do not redo either. W195/W454 identity
helpers stay the single source (lib reuse identity helpers); never weaken a binding, never accept synthetic receipts.

User requirement: nothing long reruns without a change; a changed unit reruns only itself and its true dependents, merged
with retained units, at every stage.

Defects to fix at the root (each with a mutation proof):
1. P04: lib/p_media_adapters.mjs computes the shared page identity over ALL requirements -> one changed requirement
   invalidates every provider page. Key each page by its own requirement/query/cursor/filters + adapter/contract identity.
2. P06: per-gap recovery checkpoints bind global/exact P05 receipt hash -> unrelated upstream changes reopen every gap.
   Bind each gap to the projection of P05 rows it actually consumes (lib/p_gap_recovery.mjs, lib/provider_frontier.mjs).
3. P07: only global base/overlay checkpoints persist; changed same-run hash throws stale. Persist per-part (chapter /
   <=16-unit) checkpoints keyed by their own inputs; variety coupling: later parts may depend on earlier choices, so
   recompute from the first changed part onward and retain earlier parts (p07_base_allocation.mjs, p07_overlay_resolution.mjs,
   p07_allocate.mjs).
4. P11: renderChunkIdentity includes the global graph and all P10 child digests -> any allocation change rerenders every
   chapter. Bind each chunk to its chapter's input closure only (lib/render_fingerprint.mjs, lib/p_chapter_inputs.mjs,
   p11_render_chapters.mjs). GPU renders are the most expensive step: highest priority.
5. P12: chapter QA requests hash the entire media census. Bind per-chapter QA to that chapter's census slice; whole-final
   checks stay whole (delivery adapters / p12 files you identify).
For each: a focused test that (a) runs the stage on a boundary fixture, (b) reruns unchanged => zero model/provider/render
calls, (c) mutates ONE unit => only that unit (+ true dependents) reruns, retained outputs byte-identical.
Files: build/tools/lib/p_media_adapters.mjs, build/tools/lib/provider_frontier.mjs, build/tools/lib/p_gap_recovery.mjs,
build/tools/p07_base_allocation.mjs, build/tools/p07_overlay_resolution.mjs, build/tools/p07_allocate.mjs,
build/tools/lib/render_fingerprint.mjs, build/tools/lib/p_chapter_inputs.mjs, build/tools/p11_render_chapters.mjs,
P12 delivery/QA adapter files (name them in the report), existing tests of those files, build/tools/test_w473_unit_reuse.mjs (new,
hermetic: no channel copy, no git subprocess, no network).
Acceptance:
- node build/tools/test_w473_unit_reuse.mjs
- the existing tests of every file you change (list them; if they need git and hit EPERM, say so - the director runs them on host)
- node build/tools/test_undefined_identifiers.mjs
No commits. Work only in .worktrees/W473; never touch the live channel, main checkout or .worktrees/ENG-rel.
