# Work order W70-TOOLGAPS — use the provider capabilities we pay for or depend on but don't use yet

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W70-TOOLGAPS" in .codex/control-packet.json; standing user amendment; user 2026-09-25: "make sure all fixes and considerations are done as you recommend … just improve everything as we go along"). Network: read-only official API docs and minimal live contract probes within published rate limits (NARA, LoC incl. IIIF/OCR via Labs/tile hosts and the host rate limiter, NASA SVS, USGS 3DEP/TNM, Freesound, AssemblyAI docs, yt-dlp); never bypass a challenge; no paid calls beyond what an existing free quota covers (AssemblyAI: mocks only — no new transcription spend); no uploads; no git commits (the director commits); do not edit the control packet; never print secrets. Tests are fixture/mocked. Concurrent: W65, W66, W67, W69 — don't edit their files; provider adapters and their tests are yours.

## Inputs
plan/orders/W63/tools_capability_gaps.md (audit), build/tools/lib/providers/*, build/tools/lib/source_query_contract.mjs, build/config/provider_specs/*, build/tools/transcribe_aai.mjs, build/tools/lib/sot_*.mjs, docs/ARCHIVE_API_NOTES.md, docs/PROVIDER_API_NOTES.md, research/channels/engineering-megaprojects/ (standards inputs).

## Task (each: adapter/contract change + provider spec + tests + docs)
1. **NARA:** fielded/range filters (date, series, type), facets, digital-object metadata, OCR text where available; keep ARC ids and rights fields.
2. **Library of Congress:** IIIF image API derivatives (region/size crops for exact framing) and OCR/full-text + word coordinates for document search; honor LoC rate limits/cooldown.
3. **NASA SVS:** new adapter for Scientific Visualization Studio search + item detail (credits, resolution, frame sequences, dates) — Earth-science visualizations are prime evidence for our channels.
4. **USGS 3DEP / The National Map:** elevation profile along a path + DEM tiles for accurate terrain cross-sections (feeds the object-3d / diagram / cross-section treatments); record vertical datum/resolution.
5. **Freesound:** acoustic descriptor filters (duration, brightness, pitch, BPM where relevant) and similar-sound search for SFX/ambience candidates; license per file.
6. **AssemblyAI:** opt-in speaker labels, entity detection, key phrases on source/interview audio (not on narration) as navigation metadata for SOT review.
7. **yt-dlp:** subtitle/auto-caption download for locating windows + `--download-sections` chapter/section selection wired into the SOT/credited-excerpt locate step (respect 429 backoff).
8. **vidIQ/NexLev snapshot → standards:** a dated, sample-counted competitor snapshot format that channel_standards learning proposals can consume (no automatic standards change; proposals only).
9. Register everything (gate_integrity tiers, provider contracts/specs, source_query_contract), run the provider contract suite + --critical/--all (per-test if the runner refuses the dirty tree). List protected files changed.

## Final message (<280 words)
Per item: what's now usable and where the pipeline uses it; tests; live probe results (names/status only); protected files changed.
