---
name: feedback-astra-for-decisions
description: From 2026-10-02 route decisions and reviews to Agent.Space gpt-6-astra (flagship) via plan/tools/ask_astra.mjs to conserve Opus until the Wednesday reset
metadata:
  type: feedback
---

User 2026-10-02: "agent space astra has reset that is a flagship model even more intelligent than opus so you can use that for any other decisions you see fit for it for the rest of this project so you conserve opus so we reach wednesday with opus credit also as you know if codex reaches that 5hr limit you can switch the luna6 lanes to agent space aswell".

**Why:** Opus weekly quota must last to the reset (2026-10-07); Astra is the stronger flagship and has fresh quota.

**How to apply:**
- Judgement calls (ship timing, design trade-offs, reviewing lane reports and diffs, root-cause hypotheses) go to `node plan/tools/ask_astra.mjs <question.md> --context <file>... --out <answer.md>` (about 25 s). Keep the question short; pass only the relevant files. Never pass secrets.
- Opus does only orchestration: reading results, running commands, integrating, and acting on Astra's answer.
- Lanes: Codex Luna first; `plan/tools/lane.sh` already falls back to Agent.Space when Codex is exhausted (`.tmp/codex_quota_exhausted_until`). Agent.Space Astra lanes on the standard tier have failed with 422 before; if so, use Agent.Space Luna.

Related: [[conserve-opus-quota]], [[agent-space-fallback]], [[opus-quota-budget]].

2026-10-02 evening (user): Agent.Space reset today and is already at 59% left. Conserve it.
- Astra gets one code-reading session that writes complete schematics: W307, plan/orders/W270/SCHEMATICS/{INDEX,WAVES,WNNN}.astra.md.
- Correction (user): keep Luna lanes split between Agent.Space and Codex B. The cost driver was many concurrent Astra lanes, not Luna on Agent.Space.
- No per-lane Astra review loops: use each schematic's review checklist plus director-run suites.
- Specs written without reading the code wasted rounds; Astra must read the code before writing specs.
- Agent.Space has no quota or usage API: /v1/usage, /v1/me and similar return 400. Responses only expose a per-minute limit (x-ratelimit-limit-requests 60). The remaining % appears only on the user's dashboard, so ask the user for it.

2026-10-03 (user): "diagnosis can go to astra and fixes go to luna. until credits/quota runs out surely that is a better approach".
- Every failure (suite regressions, render or qualification defects, blocked lanes): an Astra diagnosis lane (Kind: diagnosis, Agent.Space, medium or high effort) reads the code and writes the fix schematic. A Luna lane_build implements it.
- Opus does not diagnose. Opus only routes the work and runs the director-side suites.
- Fall back to Opus diagnosis only when Agent.Space is out of quota.

2026-10-03 later (user): Agent.Space is down to 16%. Use Astra only for very specific, necessary calls. Route all Luna work to Codex A and B, sharing the load.
- lane.sh now round-robins the Codex accounts (`.tmp/codex_rr`). wave_run and lane_build use the `codex` route.
- A stale "A exhausted until Oct 6" marker was cleared after a live probe showed A working.
- Diagnosis: run plan/tools/diagnose_fix.sh (Astra) only for hard, multi-cause failures. For simple regressions, write a short schematic directly and send it to Luna via lane_build.
- Do not stop Astra work that is already running.

2026-10-04 (user): "if astra runs out on agent space you can also call for it on the codex lanes if needed that is only IF it runs out on agent space."
- Astra on Codex is a fallback ONLY after Agent.Space Astra fails for quota. Keep Agent.Space as the default route.
- The same day the user said "We need to get episode 1 moving very soon you are almost out of quota" (Opus weekly limit at 90%). Minimise Opus turns.
