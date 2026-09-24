# Work order W38-CRAFT — professional editor's craft layer (built on the W37 adaptive contract)

Director: Claude Opus 5.5 (Build-1 architect, opus-fallback). Worker: you (Codex, gpt-6-luna xhigh). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra. Dispatch AFTER W37-ADAPT integrates (every craft value below is a contract value resolved per channel/niche/audience/project with provenance).

## Authorization
Authorized (work_orders id "W38-CRAFT" in .codex/control-packet.json). Local-only: no network, no paid calls, no git writes, no real-episode state; fixture renders with `--gpu` allowed for proof. HEAD may advance; do not edit the control packet.

## User direction (2026-09-24)
"anything that a professional editor would consider when making a video for varying niches/audiences/channels the agent should be doing that as well. Taking our video production to the absolute top level performing better than our competitors on everything."

## Task
Part 1 — **gap audit** (plan/orders/W38/W38-CRAFT.audit.md): for each craft item below, state whether the engine already does it (file:function + test), partially, or not at all.
Part 2 — **implement** every missing/partial item as a planner rule + deterministic check (storyboard lock / audio QA / render QA / S27 rubric), each parameterized by the W37 contract (per niche/audience/section) with sensible per-profile defaults:

Picture editing
1. Cut on meaning: cuts land on VO word boundaries / phrase ends, never mid-word; visuals change on the stressed noun/verb the narration names (literalness level per niche: "say it, see it" strict for explainers, looser/metaphorical allowed for ambient/sleep).
2. J-cuts / L-cuts: next section's ambience/SOT/music leads the picture (J) or trails it (L) at section and SOT boundaries; lengths from the contract.
3. Rhythm variation: shot-length variance within a band (no metronome editing); escalation toward climax, release after reveals.
4. Breathing room: deliberate holds/silence after big reveals, stats and emotional lines (length per audience/niche).
5. Shot-scale variety: alternate wide / medium / close (from media metadata or a cheap classifier); avoid two near-identical framings back-to-back (jump-cut check via perceptual hash + framing similarity); 30-degree-rule analogue for consecutive clips of the same subject.
6. Screen direction + eye-trace: keep the subject's screen position/motion direction coherent across adjacent cuts; Ken Burns direction follows the subject/reading direction; zoom never past the source's resolution (upscale or reject).
7. Source consistency: shot-matching grade across mixed sources (per-channel LUT/look + per-clip exposure/white-balance normalization); archival grain/texture consistency; frame-rate conform (no judder), aspect conform, broadcast-legal levels.
8. Repetition control: never reuse the same clip/still within N minutes (contract), and no near-duplicate shots (perceptual hash).
9. Visual hierarchy: text/labels in title-safe areas, never over faces or key evidence; mobile legibility (min px at 1080p from contract); on-screen text synced to the VO word that names it.

Sound editing
10. Loudness delivery: integrated −14 LUFS (YouTube), true peak ≤ −1 dBTP, dialogue-gated measurement; consistent VO loudness across the episode.
11. Music editing: edits on bar lines/downbeats, back-timed endings so music resolves on the final hit/chapter card, no mid-phrase chops; swells aligned to reveals; silence used intentionally (contract).
12. Dynamic range: sections breathe (quiet vs intense), not uniformly loud; room tone/ambience continuity across cuts (no dead-air gaps).
13. Dialogue clarity: de-ess, presence EQ, breath control on VO (audience-aware strength), SOT matched to VO loudness.

Storytelling / YouTube packaging
14. Open loops and payoffs: every tease in the hook paid off (tracked), mid-video re-hooks at pattern-interrupt intervals.
15. Mid-roll placement: suggest ad-break markers at natural pauses/chapter turns (never mid-sentence or mid-reveal), spacing per YouTube guidance and episode length; exported with metadata.
16. Chapters: timestamps on real section turns with retention-aware titles; end-screen space (last 5–20 s) kept clear of critical visuals.
17. Content sensitivity: warnings/cards where the niche requires (true crime), blur policy for graphic material, no misleading reconstruction without disclosure.

Part 3 — **S27 craft rubric**: add the checkable craft items to the frame/audio QA rubric so an independent review scores them per section.
Tests for every rule (synthetic timelines/audio/frames); a fixture render proving J/L cuts, music back-timing, loudness targets and shot-scale variety in pixels/audio measurements. Run related tests + test_architecture_regressions, test_execution_blueprint, plan/tools/regress.sh. List protected files changed for director re-pin.

## Allowed writes
Decided at dispatch from the Part-1 audit (director will confirm file ownership against concurrent lanes); Part 1 writes only plan/orders/W38/W38-CRAFT.audit.md.

## Final message (<450 words)
Audit summary (done / partial / missing counts), what was implemented per item with its check, evidence paths, test results, protected files changed.

## W38-AUDIT additions (owner W38-CRAFT rows in plan/orders/W38/W38-AUDIT.json)
S27 must review the edit over time and its sound, not one midpoint frame per beat: sampled clips/frame sequences around cuts, audio segments, and sequence-level craft checks (adjacent shot scale, screen direction/eye-trace, still-motion direction vs subject, J/L overlap timing, music edit points + final resolution) — each with typed, hash-bound evidence like the current frame pipeline.
