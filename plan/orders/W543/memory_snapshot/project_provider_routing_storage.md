---
name: provider-routing-storage-decisions
description: "User's binding 2026-09-23 provider routes (scripts Opus+Astra, Gemini per-key free pools, Qwen/DeepSeek deprecated), Suno ambience, zero local media retention, daily auto-updates"
metadata:
  node_type: memory
  type: project
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-23T19:08:42.391Z
---

User decisions 2026-09-23 for the Wassup Doc engine (implemented by W22/W23 lanes):
- Scripts: local Claude Opus 5.5 (Claude Code CLI, subscription) + Codex ASTRA (gpt-6-astra via Agent.Space Responses API or Codex sub) co-write; Opus drafts/revises, Astra critiques.
- Storyboard drafts + reviews: local Opus 5.5. YouTube metadata/editorial: Claude.
- Transcription: AssemblyAI. Media triage: Gemma only. Media review + frame QA: Gemini free tier; each of the 19 GEMINI_API_KEY(_N) keys is an independent project pool; limits from AI Studio (e.g. Gemma 4 31B 30 RPM/16K TPM/14.4K RPD; 3.5 & 3.1 Flash Lite 15/250K/500; 3.x Flash 5/250K/20) used at 80% safety.
- Generated images: approved MODELS only = gpt-image-2.5-flare, gpt-image-2 (user 2026-09-24). Ordered accounts: Agent.Space (flare → gpt-image-2) then Codex subscription (gpt-image-2) as automatic fallback — user will not always have Agent.Space but always has Codex + Claude subscriptions. AI33 image + Pollinations disabled. Claude cannot generate images.
- Qwen/Alibaba and DeepSeek: DEPRECATED.
- Ambience beds: generate fresh per episode with Suno via AI33 (instrumental, copyright-free: no artist/song/brand references, no lyrics), not stock ambience libraries; SFX hits/whooshes still from kit/HyperFrames library/Freesound/Openverse.
- Storage: never keep media locally after use; only the final upload-ready video + small JSON evidence. No persistent SFX/visual caches.
- Wants automatic daily updates of models/API routing (maintenance_daily, autopilot watch loop after 04:00); OmniRoute (localhost:20128) has many free + paid routes; Gemini stays direct per-key (quota ownership verifiable), OmniRoute free lanes only as qualified overflow.
- Wants every tool/provider used at its latest Sept-2026 capability.
- User said (2026-09-23): don't stop, you are the architect, no need to ask — they follow recommendations.

**Why:** laptop storage is tight; cost control via free Gemini pools; editorial quality via Opus+Astra.
**How to apply:** route new work accordingly; never add a local media cache; never reintroduce Qwen/DeepSeek. See [[luna-workers-opus-director]], [[agent-space-fallback]], [[product-vision]].
