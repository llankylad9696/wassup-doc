---
name: feedback-gemini-review-routing
description: "Route media review by the user's Gemini per-key quotas - Gemma for strip/image review, Flash Lite for video understanding, 20-RPD Flash only as last resort, consider unlimited Live models"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-29T08:41:30.374Z
---

2026-09-29 user: review was rate-limiting because routes ignored their quotas. Per key (free tier): Gemma 4 31B/26B 30 RPM, 16K TPM, 14.4K RPD; Gemini 3.5/3.1 Flash Lite 15 RPM, 250K TPM, 500 RPD; Gemini 3.x Flash 5 RPM, 20 RPD; Live API (3.8 Live, 3.8 Live Extended Thinking, 3 Flash Live) unlimited RPM/RPD, 65K TPM.

**Why:** with multiple keys and correct routing, review should essentially never hit rate limits; bulk on low-RPD models wasted hours.

**How to apply:** strip/image review -> Gemma across all keys (pace by TPM); video understanding -> Flash Lite 3.5/3.1 across keys (or qualified Live models); never put 20-RPD Flash in bulk chains; verify key-pool rotation. Work order W165. Related: [[project-provider-routing-storage]].
