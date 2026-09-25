# Work order W54-V1AVAIL — Video 1 availability pass: original-audio (SOT) moments + visual coverage per paragraph, before the timeline is locked

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W54-V1AVAIL" in .codex/control-packet.json; user Video 1 amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_VIDEO1_bcc376c.json grants read-only provider access for media sourcing within published limits; never bypass a challenge; LoC www may be in cooldown — use LoC Labs/tile.loc.gov and the host rate limiter). No paid calls, no git writes; do not edit the control packet. Write under research/channels/engineering-megaprojects/video1/availability/. Keep downloaded media only as long as needed to measure/verify; delete after (zero local media retention) — record URLs, hashes and timestamps instead.

## Why (user, 2026-09-25)
"How did you already determine that there would be no sections with real SOT with original audio which would make script longer? … The script needs to work in conjunction with the storyboard as well and what is available." The dossier only checked the FDR 1935 dedication recording. Public-domain newsreels were never searched.

## Inputs
research/channels/engineering-megaprojects/video1/script/{final_v5_spoken.txt, final_v4.md (visual intents), inserts.json}, research/channels/engineering-megaprojects/video1/{claims.json, media_candidates.md, sot_candidates.md}, docs/SOT_CONTRACT.md, build/config/sot_policy.json, build/tools/lib/{transcript_match.mjs, sot_extract.mjs, voice_isolation.mjs, sot_safety.mjs}, build/tools/lib/providers/archival_sources.mjs, docs/ARCHIVE_API_NOTES.md. yt-dlp 2026.08.19 at build/runtime/bin (use `--ffmpeg-location` from ffmpeg-static, `-S res:360`).

## Task
1. **SOT search (public domain first):** NARA and Internet Archive Universal Newsreels / Reclamation / Six Companies / 1930s–1940s films mentioning Boulder Dam / Hoover Dam / Lake Mead / Colorado River (dedication 1935, construction, power), Reclamation's own historical films, NASA/USGS/Reclamation modern public-domain video with narration or officials speaking about Lake Mead (2020s), and public-domain federal hearings/press briefings on the Colorado River 2022–2026. For each candidate: source URL, rights basis as stated at the source (PD federal work / PD newsreel / other), a transcript of the usable moment (captions or a local transcript of a ≤ 60 s window; no paid transcription — note if needed), exact in/out, speaker role, why it strengthens the story, which script paragraph it belongs after/before, suggested lead-in wording change (if any, numbers as words), and safety/rights decision per build/tools/lib/sot_safety.mjs. Target 2–5 strong SOT moments (≤ 12 s each).
2. **Visual coverage map:** for every spoken paragraph in final_v5_spoken.txt, list the best available visuals (PD archival film/photo, NASA/USGS imagery, stock only where appropriate, engine treatments — map-route, globe, 3D cross-section, chart, stat-callout, evidence-card) with URLs + rights; flag paragraphs with weak coverage and propose either a treatment or a script tweak.
3. **Timeline projection:** narration duration per paragraph (from .tmp/voice/ep001_narration_v5.transcript.json word timings — path relative to repo root) + proposed SOT durations + deliberate holds (reveals, chapter turns, after big numbers: 0.6–1.5 s) → projected total runtime and per-section runtime vs the brief's plan; recommend any trims/inserts.
Outputs: availability/{sot_moments.json, sot_moments.md, coverage_map.md, coverage_map.json, timeline_projection.md}.

## Final message (<300 words)
SOT moments found (with rights basis), weak-coverage paragraphs, projected runtime, recommended script tweaks.
