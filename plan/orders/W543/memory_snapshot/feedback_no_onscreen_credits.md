---
name: feedback-source-credits
description: "HARD RULE (2026-09-30, final) - every third-party excerpt gets a lower-left \"CREDIT: <source>\" label, source audio always stripped, and all sources credited in the video metadata (description); plus a credits document"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-30T19:38:06.117Z
---

User 2026-09-30 first said to remove on-screen credits, then reversed: "I take back that no credit rule make sure lower-left CREDIT: label, and all source audio is stripped. is the type of thing we always do it will help when fighting copyright claims but also make sure to credit sources in our metadata aswell always".

**Why:** credits and stripped audio strengthen fair-use / copyright-claim disputes; mirrors top competitor MegaBuilds.

**How to apply:** every third-party excerpt (YouTube, news, corporate, archive) renders a small, non-distracting, semi-transparent lower-left `CREDIT: <source>` label (about 18-20 px at 1080p, about 60-65% opacity, no box); source audio is always muted (narration/music/SFX only); S30 metadata description always includes a sources/credits section; also emit a credits document (timestamps, URLs, source in/out) for the user. Enforced in code + rule registry + tests. Stock searches: short provider-friendly terms, judged on script context not words; subject/era-specific footage from YouTube/archives cut to fit. Related: [[feedback-visual-fill-priority]], [[feedback-rules-must-be-enforced]].
