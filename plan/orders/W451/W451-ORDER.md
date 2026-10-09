# W451 W446 follow-up: static-treatment freeze exemption + automatic AI33 per-paragraph re-read (director, 2026-10-09)

User decision 2026-10-09 (plan/ONE_SHOT_BUILD/DECISIONS.md row "Render QA (W446)") not covered by merged W446 (36f1134):

1. Freeze exemption: P11/P12 render oracle (build/tools/lib/render_oracle.mjs, RENDER_ORACLE_FREEZE) keeps black >0.05 s
   and freeze >1 s limits, but freeze runs that fall inside a span whose storyboard/treatment is DECLARED intentionally
   static are exempt. The declaration must come from the existing treatment/catalog contract (find where treatments are
   defined; no hand list, no episode literal); exempt spans are recorded in the oracle report, never silently skipped.
   Fail closed if the span mapping cannot be evaluated.
2. Automatic re-read: when P02 narration alignment (build/tools/p02_narration_alignment.mjs) reports mismatches,
   re-synthesise only the affected paragraph(s) through the existing AI33 route (build/tools/tts_ai33.mjs) with the
   user's chosen voice id only (never pick a voice), splice, and re-verify with the independent transcript diff
   (AssemblyAI). Bounded attempts; after the bound, block with the NarrationQaReportV1 as today. Supplied (non-TTS)
   narration MP3s cannot be re-read: keep the block for those.
Write the schematic to plan/orders/W270/SCHEMATICS/W451.astra.md in the house format (Files:, Acceptance:, disjoint
from W450A/W450B Files:). Split A/B if the two parts touch disjoint files and that is faster.
