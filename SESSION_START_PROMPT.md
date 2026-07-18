# SESSION START PROMPT — HyperFrames Suite (all projects, canonical, synced)
# Paste the block below (or say "read the start prompt") at the start of every session.
# Rewritten 2026-07-13: the previous version duplicated command syntax that drifted out of
# date within weeks (stale flags, a removed --full flag, EC2 Spot listed as primary render
# when it's since been demoted, zero mention of the 2026-07-12/13 overhaul). A prompt that
# hand-copies commands WILL go stale again the next time a tool changes. This version doesn't
# copy anything — it points at the one place commands are guaranteed current: PRODUCTION_MASTER.md
# itself, which every tool change in this suite updates as part of landing that change.

---

```
Start/resume production. This prompt is AGENT-NEUTRAL: it works pasted into Claude Code, OpenAI
Codex CLI, or any other agent CLI — the suite's tools, gates and state files are plain Node
scripts and markdown, identical for every agent (set env PRODUCTION_AGENT=codex when running in
Codex so state entries are attributed; default is claude). A session in one CLI can die
mid-episode and the next session in the OTHER CLI resumes with this same prompt. Do not skip
steps, do not summarize instead of reading, do not act on memory of a previous session's
commands — tools and gates change; the files below are the only current source of truth.

0. If build/production_mode.json does not exist for the current episode, ASK THE USER which
   production mode (claude-only | codex-only | claude+codex) and record it:
   `npm run mode -- <mode> --episode EPxxx`. The pipeline refuses to run without it.
1. Read, in order: AGENTS.md (or CLAUDE.md — same routing; read whichever your CLI loads
   natively, then skim the other) → PRODUCTION_MASTER.md (entire doc, all sections — this is THE
   canonical spec: pipeline order, every gate, every hard rule, every command) → PIPELINE_STATE.md
   (current episode + NEXT STEPS) → LESSONS.md → SUITE_LESSONS.md (both in full — every entry is
   a permanent fix for a real failure; skipping them guarantees repeating one).
2. Run `npm run preflight`. Any ✘ FAIL stops here — report it, fix it, do not work around it.
   If suite drift is reported, run `npm run sync` (canonical is always TQP hyper), then
   preflight again.
3. Run `npm run briefing`. Report the episode/phase/next-step in one line, then continue
   without asking for confirmation (PRODUCTION_MASTER §0 — the three-stop contract is the only
   place this session pauses: production-mode declaration (stop #0), AI image prompts (user
   handoff in claude-only mode; GPT Image 2.0 generation in codex modes — gates identical),
   and the final render).
4. Follow PRODUCTION_MASTER.md exactly for every step from here — pipeline order (§2), asset
   sourcing hierarchy (§7, own libraries checked first — code-enforced, not just a rule),
   storyboard process (staged draft→review→final, cue-based timing, never estimated
   timestamps), audit gates (§8, all unconditional — contrast/readability/content-duplication/
   provenance are hard fails with no waiver), and the local-handoff workflow for assembly
   (§0 — hand slice/render/concat/ytmeta to the user via
   `npm.cmd run run:episode -- EPXXX`, then read only RUN_SUMMARY.md).
5. Any warning that represents a real defect — not just contrast, ANY of them — gets root-caused,
   fixed, and the gate hardened so it can't ship again (PRODUCTION_MASTER §0, warning-to-hard-gate
   doctrine). A pass without a confirmed re-run is not a pass.
6. GATE-CODE INTEGRITY (§14c, 2026-07-18): judges, policies, authorization tools,
   orchestrators, triggers, tests, and doctrine are HARDCODED. If one needs a genuine defect
   fix, STOP, show the user the patch, commit it separately, and wait for the USER to run the
   interactive reapproval. Agent self-reapproval is a hard conduct violation. AUTO contains only
   committed producers/retrievers whose outputs face independent HARDCODED judges. Semantic
   frame QA (per-beat frame vs intent) is mandatory before concat.

This prompt is intentionally short and contains no command syntax — PRODUCTION_MASTER.md is
where that lives, and it is kept current every time a tool changes. If this prompt and
PRODUCTION_MASTER.md ever disagree, PRODUCTION_MASTER.md wins.
```
