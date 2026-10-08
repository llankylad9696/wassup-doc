# W441 brief - P09 audio sourcing (director, 2026-10-08)

D5: no stage discovers audio for P09's chapter-bed requirements or SFX opportunities. P03 emits no audio requirements;
P09 builds chapter bed requirements itself, but options only come from P06 candidates checked against visual
opportunities, and AI33/Suno candidates were hard-excluded. Port proven S-era behaviour (generate_ambience_ai33.mjs
buildAmbiencePrompt, lib/ai33_music_client.mjs, lib/openverse_audio.mjs, lib/sfx_cues.mjs, lib/ambience_planner.mjs)
into the P-era without editing those files. AI33 facts: plan/orders/W441/AI33_DOCS_FACTS_20261008.md (live OK
2026-10-08, credits 6,307,399, suno "good"; xi-api-key; /v1s/task/music-generation simple mode make_instrumental true;
done task metadata.suno_result.clips[] with duration; 429 Retry-After and 503 server_busy retried with backoff; every
generation consumes prepaid credits, example credit_cost 3600). Zero-incremental-cost status is a pending USER
decision: the bed route is gated on a recorded user authority (exact statement + hash), not on an assumption.

Sequencing: after W440 is merged and re-pinned, and after W437 (owner of lib/rights_licenses.mjs and
lib/candidate_checks.mjs) is merged.
