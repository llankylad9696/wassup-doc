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
2. qwen3.8-omni-flash: NOT adopted, not even as a fallback (user 2026-10-15: "remove it it shouldn't be fall back then since
   limits aren't useful"). Both Alibaba keys share one free quota that cannot cover an episode; other Qwen VL models are exhausted.
3. Gemini re-test with a Gemini-optimised request (user asked 2026-10-15): see "Gemini re-test" below.
4. Restore the OmniRoute encryption key if you want the Antigravity/Gemini routes re-evaluated; then a second bake-off can run
   the same 80 pairs through them.
5. opencode free models and OpenRouter free are not viable for unattended stages (terms / 50 per day).

## Gemini re-test (Google-optimised request, 2026-10-15)

The W566C Flash-Lite run was not a fair test: a terse MATCH/MISMATCH prompt (not the production judge prompt Haiku got), all
candidates' frames in one unlabelled list, and only the cheapest model. Rebuilt per ai.google.dev (image-understanding,
media-resolution, gemini-3 / latest-model guides): production P05_JUDGE_SYSTEM as systemInstruction; per candidate a text label
then its images with per-part `media_resolution: {level: MEDIA_RESOLUTION_HIGH}` (1120 tokens/image, "recommended for most image
analysis"); instruction after the media ("Based on the candidate images above..."); `responseMimeType: application/json` +
`responseJsonSchema` with the four grades; default temperature; explicit `thinkingConfig.thinkingLevel`. Runner:
plan/orders/FREE_ROUTES/gemini_judge.mjs.

| Judge | Agree | False accepts | False rejects | Median / group | Free capacity |
|---|---|---|---|---|---|
| Haiku 5.5 (current) | 76/80 | 1 | 3 | ~17 s / 6 | Claude plan |
| **gemini-3.5-flash-lite, thinking high, optimised (W608: decides alone)** | **77/80** | 1 | **2** | 5.2 s | same; ~6.6k thinking tokens/call |
| gemini-3.5-flash-lite high + Haiku confirming accepts | 76/80 | 0 | 4 | - | Haiku overturned 2 correct accepts to catch 1 |
| **gemini-3.5-flash-lite, thinking low, optimised** | **76/80** | **0** | 4 | **9.7 s** | 15 RPM + 500 RPD per key; 19 keys, each its own project => ~9,500 req/day |
| gemini-3.5-flash-lite, W566C request | 70/80 | 4 | 6 | - | - |
| gemini-3.8-flash (low/medium), optimised | 23/23 exact grade on the pairs it judged | 0 | 0 | ~14 s | 5 RPM + 20 RPD per key (~380/day) |
| gemma-4-31b-it / 26b | no result | | | | Google-side: generateContent HTTP 500, Interactions API 503 "currently experiencing high demand" |

3.8 Flash is incomplete because the bake-off runner retried every 429 across all 19 keys at once (three parallel jobs), burning
each key's 20 RPD with only 7 real answers - a runner defect, not a project-sharing problem (user confirmed each key is its own
project). Production must pace per key (rotate on RPM with backoff; never fan one request across keys). Re-run 3.8 Flash after the
daily reset (~09:00 SAST) with per-key pacing.

Evidence: plan/orders/FREE_ROUTES/ (free_judge.mjs runner, full_qwen.json, full_nemotron.json); score with
.worktrees/W566/plan/orders/W566/compare_judges.mjs against judge_out/reference_opus.json.
