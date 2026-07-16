# LESSONS — Wassup Doc

This file is append-only for recurring production defects and verified fixes.

## Seeded architecture lessons

- Treat provider unavailability as a preflight failure, not as zero search results.
- Retrieval success means candidates were returned and audited; a successful HTTP response alone is not sourcing success.
- A selected video requires an observed action window, not a promising thumbnail.
- A generated still must use GPT Image 2 high-quality 4K, be full-frame, resolution-verified, provenance-recorded, historically constrained, artifact-reviewed, and visibly labeled `Recreated with AI` throughout its beat.
- The run summary must classify the failing stage and point to the responsible artifact so either agent can diagnose without reading an enormous raw log first.
- Fix the source of a failing gate once, then preserve the diagnosis and regression check here or in the relevant tool.
- Diagnostic preflight is informational and must always return non-production status; only a real gate-integrity and network preflight may authorize sourcing or generation.
- A generated-image label is not approval. Storyboard lock must match a registered GPT Image 2 asset, declared route, real prompt packet, full-beat disclosure, and independent PASS review file.
- Adaptive score is storyboard data, not a generic mood prompt. Timing gaps, unplanned silence, single-candidate auto-selection, missing motif continuity, and narration-unsafe mixes fail before application.
- Project portability requires one ignored `.env` inside `Wassup Doc`; parent-project or machine-global credential dependencies are prohibited.
