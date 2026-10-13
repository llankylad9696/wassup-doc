---
name: thumbnails-auto-codex
description: Wassup Doc thumbnails are auto-generated (3 A/B variants) from measured competitor outlier/high-CTR patterns via the Codex in-house GPT image route; never NanoBanana prompts or user hand-off
metadata:
  type: feedback
---

User 2026-10-08: "thumbnails aren't supposed to be prompts that is definetly outdated and we had already determined that in previous sessions ... Thumbnails are supposed to be A determined from competitor outlier high performing high CTR thumbnails and you simply create the thumbnails using the latest gpt image offering from codex automatically. Giving us 3 options to A/B test."

**Why:** a Sol design lane regressed to the old NanoBanana prompt hand-off; the user had already replaced it.

**How to apply:** in this project, P12 thumbnails = three variants, each citing a measured outlier pattern, generated via build/tools/generate_image_codex.mjs (build/config/codex_image_routing.json). The global CLAUDE.md NanoBanana prompt rule does NOT apply to Wassup Doc thumbnails. Check every design/schematic for regressions to superseded decisions before freezing it. See [[packaging-proven-winners]], [[one-shot-build-mandate]].
