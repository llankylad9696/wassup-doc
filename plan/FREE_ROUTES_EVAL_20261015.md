# Free model routes: inventory and bake-off (2026-10-15)

User request (verbatim): "I have free limits in my open code and other various access in omniroute with certain keys and certain
free auth routes and lanes aswell there may also be keys in my .env that could rovide models that can speed up or help with our
work. If you find something useful remember to check free limits because none of them are paid however opencode has free models
that may be useful to us but I also have things installed in omni route that could be so check all those they may even be better
suited for certain stages but we are yet to consider them for use in this build/workflow"

Nothing below is integrated. Per the standing rule (ask before integrating), the user picks.

## What is reachable today

| Source | State | Notes |
|---|---|---|
| OmniRoute (local, v3.8.x, 46 saved connections) | **Blocked** | `STORAGE_ENCRYPTION_KEY` is empty in its .env, so it cannot decrypt the saved keys/tokens; its startup test failed every connection ("Invalid API key"). Fix is the user's: restore the original key in `~/.omniroute/.env` (or the npm package .env), or re-add connections in the dashboard. Its history shows Antigravity (Gemini 3.x / Claude 4.6) at 100% success - but those are Google/Anthropic consumer OAuth logins proxied through a router; check their terms before any pipeline use. |
| opencode Zen (`OPENCODE_API_KEY`) | **Not usable for the pipeline** | 42 models listed; the `*-free` ones answer `FreeTierError: OpenCode's free tier can only be used from within OpenCode`. Paid Zen models are out (no paid routes). |
| OpenRouter (`Openrouter_API_KEY`) | Free tier, **50 free-model requests/day** | gemma-4-31b:free was rate-limited upstream; `inkling:free` is restricted to agent harnesses. Too small for a stage. |
| NVIDIA NIM (`NVIDIA_API_KEY`) | Works, capacity-limited | Nemotron-3 omni: 25 of 36 calls hit "Worker local total request limit (16/16)"; 3 false accepts in 20 pairs. Not suitable. |
| DashScope intl (`ALIBABA_DASHSCOPE_API_KEY`, free-tier-only mode) | Works per model until its free quota ends | qwen3-vl-plus quota already exhausted; qwen3.8-omni-flash works (see bake-off). |
| OrcaRouter (`ORCAROUTER_API_KEY`) | Lists 208 models incl. 6 `*-free` (deepseek-v4-flash-free, glm-5.3-flash-free, hy4-preview-free) | Text only; limits not published via API. Not evaluated (no current stage need). |
| BluesMinds, AgentRouter | Credit-funded (not free) / AgentRouter key rejected (401) | Excluded. |

## P05 visual judge bake-off (W566C set: 80 pairs, director reference by eye, production judge prompt)

| Judge | Agree | False accepts | False rejects | Speed | Free capacity |
|---|---|---|---|---|---|
| Haiku 5.5 direct (current, W600) | 76/80 | 1 | 3 | ~17 s per 6 candidates | Claude plan |
| qwen3.8-omni-flash (DashScope) | 75/80 | **0** | 5 (accepted 3 of 8 good shots) | 24 s median per group | ~1.5k tokens/candidate; ~1M free tokens/model => ~650 candidates, one-off |
| nemotron-3-nano-omni (NVIDIA) | 16/20 | 3 | 1 | capacity errors | shared worker cap |

## Recommendation (for the user to pick)

1. Keep Haiku direct as the P05 judge (best accuracy, now fast).
2. Optional: qwen3.8-omni-flash as a **typed fallback** when the Claude plan is exhausted (instead of pausing P05). It never
   false-accepted, but it is stricter (misses some good shots) and its free quota covers roughly one-third of an episode, once.
3. Restore the OmniRoute encryption key if you want the Antigravity/Gemini routes re-evaluated; then a second bake-off can run
   the same 80 pairs through them.
4. opencode free models and OpenRouter free are not viable for unattended stages (terms / 50 per day).

Evidence: plan/orders/FREE_ROUTES/ (free_judge.mjs runner, full_qwen.json, full_nemotron.json); score with
.worktrees/W566/plan/orders/W566/compare_judges.mjs against judge_out/reference_opus.json.
