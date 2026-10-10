# W461 licensing easing for USGS / NOAA / DPLA / Freesound (user-approved 2026-10-10)

Kind: implementation

User decision (verbatim): "okay all easing is approved. Yes freesound lets go with option B klipy can stay how it is."
Approved easing:
1. Keyless public US-federal APIs (usgs, noaa-photo) count as cost=free without an explicit "free" sentence; record the
   official rights page (https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits,
   https://www.noaa.gov/digital-library) as the evidence in build/config/provider_docs_audit.json.
2. The deciding gate is the per-item media licence: allow public domain, CC0, CC-BY (credit required: carry creator +
   source into the existing credits/metadata path); refuse NC, ND, "In Copyright", "Undetermined"/unknown and any item
   naming a third-party rights holder. USGS/NOAA items: default public domain with "USGS"/"NOAA" credit unless the item
   metadata marks third-party/copyrighted. DPLA: decide per item from its rightsstatements.org / CC URI; DPLA API key
   use is free (metadata CC0).
3. Freesound option B: no per-episode Freesound API use. Add a one-time, idempotent SFX library fill tool that fetches
   CC0-only sounds (licence re-checked per sound) into the persistent SFX library used by sfx_autoplace/p_audio_sourcing,
   with per-sound provenance (id, licence URI, uploader, sha256). Production routes read only the local library for
   Freesound content. Do not run the fill live; leave the command in the report.
4. KLIPY unchanged (stays blocked for footage).

Fix providers, never remove them. Reuse existing licence/credit code (candidate_eligibility.mjs, archival_sources.mjs,
provider_clients.mjs, review.mjs); no parallel licence logic. Do not touch build/tools/lib/p_*.mjs, llm_client*, codex_*.
Files: build/config/provider_docs_audit.json, build/config/provider_contracts.json, build/config/provider_registry.json,
build/config/provider_capabilities.json, build/config/audio_source_classes.json, build/tools/lib/candidate_eligibility.mjs,
build/tools/lib/providers/archival_sources.mjs, build/tools/lib/provider_clients.mjs, build/tools/sfx_library_fill.mjs (new),
build/tools/test_w461_licensing_easing.mjs (new), build/tools/test_w458_provider_repairs.mjs (update expectations only).
Acceptance:
- node build/tools/test_w461_licensing_easing.mjs (fixtures: PD/CC0/CC-BY pass with credit; NC/ND/In Copyright/
  Undetermined/third-party refused; usgs+noaa cost free; freesound production route never calls the API)
- node build/tools/test_w458_provider_repairs.mjs
- node build/tools/test_provider_contracts.mjs
- node build/tools/test_architecture_regressions.mjs
- node build/tools/test_archival_sources.mjs
No commits.
