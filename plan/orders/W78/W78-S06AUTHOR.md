# Work order W78-S06AUTHOR — S06 runs its authoring workflow (beats, sources, pronunciations) for a supplied script, seeded from the channel's verified research

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh. Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W78-S06AUTHOR" in .codex/control-packet.json; next_action Video 1 production; standing user amendment + Video 1 amendment; user 2026-09-25 "just improve everything as we go along"). Local-only: no network, no paid calls, no git commits (the director commits), do not edit the control packet, do not touch the real channel job — use a copy of the channel's Video 1 inputs in os.tmpdir() as a fixture. Concurrent: W74 (fixture E2E), W77 (security; edits autopilot_supervisor, catalog, release, repair files) — keep your diff focused; if you must touch autopilot_supervisor.mjs keep the change minimal and clearly scoped.

## Relaunch note (2026-09-25 22:30)
This is ENGINE CODE work authorized by this work order and the packet next_action; it needs no episode build delegation and must not operate on any real episode. Do NOT run `npm run resume`/autopilot in the engine repo (it previously resolved retired EP002 and wrote journal entries — the stale EP002 delegation is now revoked and the journal restored). Work only in engine source + tests + fixtures in os.tmpdir().

## Evidence (Titanic Works Video 1, 2026-09-25 22:17)
S05 completed (videos/EP001/build/transcript/audio.json). The supervisor then ran S06 as `script:validate` only and failed: `SCRIPT PACKAGE FAIL: missing scripts/EP001/beats.json, sources.json, pronunciations.json`. production/EXECUTION_MAP.json S06 declares a workflow (author-evidence-queries → research:evidence → author-script-evidence → script:validate; W72 routed the author steps to the Luna implementation lane), but the path that ran (cursor "COMPLETED_STALE → next S06", recovery/resume) executed only the stage script. The job is terminal `episode-repairable` at S06.

The channel already holds verified research for this video: C:\Users\munya\Desktop\TQP hyper\channels\titanic-works\research\channels\engineering-megaprojects\video1\{claims.json (49 verified claims with sources), dossier/sources files, media_candidates.md, sot_candidates.md, availability/*, script/final_v7_engine.md} — the job's script.md is the engine-format v7 script (spoken prose + VISUAL INTENT: lines).

## Task
1. Make every path that executes S06 (fresh run, resume, recovery controller, input-change retry) run the declared S06 workflow, not just the validator, when the authored artifacts are missing or stale; validation-only when they exist and match their inputs.
2. S06 authoring for a supplied script: derive beats.json from script.md paragraphs/transcript timing (beat ids opaque; spoken narration only; VISUAL INTENT lines → visualIntent/visualAnchors/queryFamilies; anchors typed), sources.json + per-beat claims from the channel's verified research when present (declare the research input path in the channel profile or job manifest — e.g. `research.claimsFile` — and bind claims to beats by content; unmatched factual sentences get evidence queries through research:evidence), pronunciations.json (names/places/acronyms; en-GB), and metadata/EP###/youtube.md draft if the contract requires it. Everything must pass validate_script_package and the channel standards script gates (report which standards pass/fail for the Video 1 fixture — do not weaken gates; if the Video 1 script genuinely fails a hard gate, report exactly which and why).
3. Tests with a fixture copy of Video 1's inputs + a synthetic channel; register files; run the affected set. List protected files changed.

## Final message (<250 words)
Path fix, how S06 authors from supplied script + research, Video 1 fixture validation result (per standard), tests, protected files changed.
