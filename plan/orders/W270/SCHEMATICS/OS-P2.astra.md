# OS-P2 — retained script and timed requirements
max_output_tokens: 12000; reserve at least 4200 for the final plain-Markdown lane report (the dispatch header controls report format).

Files:
build/tools/p00_bind_qualify.mjs
build/tools/p01_script_evidence.mjs
build/tools/p02_narration_alignment.mjs
build/tools/p03_requirements.mjs
build/tools/lib/p_retained_adapters.mjs
build/tools/lib/script_package.mjs
build/tools/lib/narration_alignment.mjs
build/schemas/NarrationAlignmentV1.schema.json
build/tools/validate_script_package.mjs
build/tools/test_p_retained_boundary.mjs
build/tools/test_p01_chapter_projection.mjs
build/tools/test_p02_p03_roundtrip.mjs

Objective: preserve retained evidence exactly and bound every narration word to derived requirements.
Forbidden: P1 gate/runtime files; P3-P8 files; retained channel inputs; packets, releases and .env.
Preserve: ScriptPackageV2, RetainedScriptContextV1, PScriptValidationV1, NarrationAlignmentV1, P02NarrationAlignmentV1, VisualRequirementSetV1 and RequirementDerivationReceiptV1; no digits in spoken narration.
Exact behavior: export projectRetainedScriptGraph({boundary,beats,claims,sources,anchors,chapters}) in p_retained_adapters.mjs. Copy claim/source IDs, URLs, titles, negative contexts and S06 anchors byte-equivalently; model may add only bounded chapter-level fields through extractRetainedContext. Split Luna calls by chapter and responseJsonSchema, with no whole-episode re-emission. Each call has response/coverage limits and content-keyed checkpoint; at most two journaled semantic repairs, never a provider-error re-author. A missing applicable context field uses explicit NOT_APPLICABLE with reason rather than padded IDs. Validate every chapter/beat and retained binding before output.
produceP01 writes three named roles, marks mojibake as a typed finding without silent rewrite. produceP02 derives chapter count from P01, writes run-scoped alignment, records unassignedWordRanges and rejects nonzero ranges. produceP03 preserves anchor/source provenance and exact word windows. P00 binds only immutable retained inputs and the approved audioPolicyRef passed from P4, and never reads P02 output as input.
The P01 per-chapter responseJsonSchema sets additionalProperties:false, requires chapterId and the exact expected beatIds, bounds each added string and array, and excludes retained claim/source/URL/title fields entirely. Verify the returned ID set equals the requested chapter beat set before merge.
Tests: "retained graph preserves source and claim bytes"; "chapter enrichment cannot overwrite retained bindings"; "oversized chapter response repairs twice then blocks"; "mojibake is reported not rewritten"; "P02 has no unassigned transcript words"; "P03 source anchors survive derivation"; "P00 excludes P02 outputs from frozen inputs". Use real-shape EP001 fixture identity, no provider.
Stop on an unlisted schema change or need to edit P1-owned files; report schema delta for director.
Acceptance:
node --test build/tools/test_p_retained_boundary.mjs
node --test build/tools/test_p01_chapter_projection.mjs
node --test build/tools/test_p02_p03_roundtrip.mjs
node --test build/tools/test_script_package.mjs
node --test build/tools/test_p03_requirements.mjs
