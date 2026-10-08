Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W441.astra.md

Implement order W441 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W441.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W441/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W441-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
NEW tests you write use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id;
never rewrite identities in existing tests.
STRICT SCOPE: change ONLY the files listed on the schematic Files: lines; any other changed file fails verification.
Do not change test expectations, fixtures, pinned hashes, assertions, package scripts, routes or docs unless the
schematic names that exact change. Do not tidy or "improve" anything else. Follow the instructions literally.

## Failures from the director run (fix these)
Director correction (2026-10-08): your stop condition did NOT occur; this is a false blocker. Proceed.
- materializePSource (lib/p_media_adapters.mjs:156) calls createProductionMediaServices({context}).materializeCandidate,
  which is materialize() in lib/p_production_media_services.mjs:28. materialize() has NO stageId check (read lines
  28-80): it validates candidate/runId, media kind, rights, workspace, then reads/downloads bytes.
- The P05/P06-only guard ("candidate relevance is not registered for this actual stage", p_media_adapters.mjs:215) is
  inside adaptS13S15CandidateChecks, and p05Relevance (p_production_media_services.mjs:98-100) is likewise P05/P06-only.
  W441 calls NEITHER: section 2 checkPAudioCandidates calls materializePSource directly and computes candidate.relevance
  by case-insensitive token match, then runCandidateChecks. Do not call adaptS13S15CandidateChecks or p05Relevance.
- Tests inject context.services.materializeCandidate (materializePSource honours a custom materializer at line 158), so
  no network is needed.
Implement the schematic as written and run its Acceptance lines.

## Original order (context)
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
