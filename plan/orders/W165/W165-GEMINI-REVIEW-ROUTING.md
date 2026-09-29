# Work order W165-GEMINI-REVIEW-ROUTING — route all media review by the user's actual Gemini quotas so review never rate-limits

Director: Claude Opus 5.5. Worker: gpt-6-astra. Work ONLY in `.worktrees/W165`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only except ZERO-cost model metadata calls; Live API qualification calls only via the existing qualify tools and only if they are free-tier (unlimited RPD).

## Authorization (verbatim user statements, 2026-09-29)
"For review you know my rate limits correct? That means we should be using gemma which has much more limits for strip review because it can perform much better at that and we have more limits per key over 14k per day that would do strip review well. Then you only use the higher flash reviews for actual video understanding if necessary using gemini 3.5 flash lite across the keys for video understanding which each key has RPD of 500 and gemini 3.1 flash lite also has 500 RPD gemini 3.5 flash live is unlimited I am not sure if we can use any of the live's because they are unlimited even gemini 3.8 live is unlimited even gemini 3.8 live extended thinking is unlimited. Surely used correctly with this in mind we shouldn't be having many rate limit issues at all"
Standing: "Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates. Do not disturb live Video 1 runtime.

## User's per-key free-tier ceilings (AI Studio, 2026-09-29)
Gemma 4 31B and Gemma 4 26B: 30 RPM, 16K TPM, 14.4K RPD. Gemini 3.5 Flash Lite and 3.1 Flash Lite: 15 RPM, 250K TPM, 500 RPD. Gemini 3.8/3.7/3.6/3.5/3 Flash: 5 RPM, 250K TPM, 20 RPD. Live API: Gemini 3.8 Live, Gemini 3.8 Live Extended Thinking, Gemini 3 Flash Live: unlimited RPM/RPD, 65K TPM. Gemini Embedding 1/2: 100 RPM, 30K TPM, 1K RPD. (build/config/llm_routing.json keeps 80% of these.)

## Task
1. Routing: image/strip/contact-sheet review (the bulk of S14/S15) -> Gemma 4 31B, fallback Gemma 4 26B, across ALL configured Gemini keys; pace by TPM (16K is binding for images) not just RPD. Video understanding (temporal/action) -> Gemini 3.5 Flash Lite then 3.1 Flash Lite across all keys. The 20-RPD Flash tier only as a last-resort finalist tiebreak, never in bulk chains. Apply to every review task in llm_routing (media-review, media-review-strong, triage, semantic-frame-review, generated-image-review, temporal verdicts, S27) consistently.
2. Verify and, if needed, fix key-pool rotation: every Gemini review call must draw from the full per-key pool with per-key/per-model buckets; add a test proving N keys multiply throughput.
3. Live API: assess the existing gemini_live_client / qualify_gemini_live / flash-temporal tooling; if Live models can do video understanding (frames/audio streamed) with acceptable quality, qualify and route video understanding to Live (unlimited RPD) with Flash Lite as fallback; if not viable, report exactly why.
4. Capacity plan: expected S15 wall time for a 235-beat episode (705 shortlist rows) with the user's key count; per-episode quota use as % of daily.
5. Tests; ledger rows via node (preserve newlines).

## Acceptance
Focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, architecture, rule registry, execution blueprint, undefined-identifier scan.

## Final message (<180 words)
Routing table, key rotation status, Live verdict, expected S15 time.
