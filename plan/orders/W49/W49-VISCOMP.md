# Work order W49-VISCOMP — what competitors do VISUALLY and editorially (frame-level study) for Titanic Works

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (the order is bound to its work_orders entry, not to one commit; the packet identity is kept at live HEAD by the director). Modified protected gate files in the working tree belong to other integrated work awaiting the director's re-pin — they are not your concern unless your task touches them.
Authorized (work_orders id "W49-VISCOMP" in .codex/control-packet.json; standing user amendment + extension grant read-only network within published rate limits: YouTube metadata and low-resolution video/section downloads via the repo yt-dlp for analysis only, never republished; no cookies/login; back off on 429/"confirm you're not a bot"; no paid calls, no uploads). No git writes; do not edit the control packet; downloaded media stays under a gitignored cache and is deleted after analysis (zero local media retention).

## User direction (2026-09-24)
"Does our script match the competitors winning style of scripts? Matching hooks etc I don't want people to click off the video even what competitors do visually not just the script but everything and then we improve on everything."

## Inputs
research/channels/engineering-megaprojects/{competitors.md, structure_analysis.md, summary.json, transcripts/}, build/tools/study_competitor.mjs (EDIT_DNA: per-section cut rates + shot-length distributions via scene detection), build/tools/lib/adaptive_contract.mjs + docs/ADAPTIVE_CONTRACT.md (EDIT_DNA precedence).

## Task
1. Run study_competitor.mjs (do NOT edit it — W37-B owns it right now; if it needs changes, write a wrapper under plan/tools/viscomp/ and note the fix needed) on the 8–12 best-performing videos in competitors.md (240p–360p is enough): measured cuts/min and shot-length distributions per section (hook 0–30 s, build, body, final 60 s).
2. Frame sampling (1 frame / 2 s for the first 3 minutes, 1 / 10 s after) + light classification (local tools only: OpenCV in build/runtime/venv-cv; no paid vision): shot types (archival photo, archival film, stock video, AI image, map, 3D, chart, text card, talking head), motion on stills (Ken Burns), on-screen text frequency and style, captions/subtitles, lower thirds, transitions (cut/dissolve/whip), color grade, music presence (from audio loudness envelope), SFX/whoosh frequency, how the first 30 s is edited (the hook's visual rhythm).
3. Write research/channels/engineering-megaprojects/visual_analysis.md + edit_dna.json (the channel's EDIT_DNA in the format study_competitor.mjs / the adaptive contract consume), and a "beat them" list: where each competitor is weak visually (e.g. generic stock for specific claims, AI images of real events, no maps, no sources on screen) and exactly what Titanic Works should do better, mapped to engine treatments.
4. Compare with our Video 1 plan (research/channels/engineering-megaprojects/video1/script/ and video1_brief.md): gaps in hook pacing, visual variety, retention devices.

## Final message (<300 words)
Measured EDIT_DNA numbers, top visual patterns, the "beat them" list, files.

## Director resolution (2026-09-25 00:20) — relaunch
- Binding: proceed on the current HEAD (see Authorization).
- Do NOT use the stage-gated `npm run`/stage_runner route or bypass any gate. This is research, not a production stage: implement the measurement as your own analysis tooling under `plan/tools/viscomp/` (ffmpeg `select='gt(scene,T)'` / `scdet` scene-cut detection on 240p–360p downloads, OpenCV frame sampling in build/runtime/venv-cv, loudness envelope via ffmpeg `ebur128`/`astats`), reusing study_competitor.mjs's section definitions (hook_0_30s, build_30_120s, body, final_60s) and output schema by reading the file, not by executing it through the gate. Produce the same edit_dna.json shape the adaptive contract consumes.
