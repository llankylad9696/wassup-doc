# Work order W31-IMG — approved image MODELS with ordered account fallback: Agent.Space → Codex subscription

Director: Claude Opus 5.5 (Build-1 architect, opus-fallback). Worker: you (via Codex). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra. Today is 2026-09-24.

## Authorization
Authorized (work_orders id "W31-IMG", exact_head 894959d107f0920d03ef083976e1b8693d24835f). Continuity satisfied - proceed; HEAD may advance while you work. Do NOT run `npm run resume`, cursor refresh, autopilot, npm stage scripts, real episode renders, or anything writing real episode/runtime state. No git writes. No network, no paid/real image generation (HTTP and codex spawn mocked in tests). No installs.
Concurrent lanes — do NOT edit: W24-A (package.json/lock, gen.mjs, render files, build/treatments/*, treatment configs, hyperframes_binaries, treatment_registry), W30-PROV (provider_clients, providers/*, source_query_contract, preflight_media_sources, provider_contracts/docs_audit/registry, maintenance, omniroute_client, openai_review_gateway, review_provider_pool, maintenance_catalogs).

## User rule (binding, corrected 2026-09-24)
"The strict routes for all images are gpt-image-2.5 and gpt-image-2" — this restricts the MODELS, not the account. "Codex image routes were supposed to be available, not turned off… I won't always have Agent.Space but I'll always have Codex and Claude subscriptions." (Claude cannot generate images; the Codex subscription route is the subscription-backed image route.)
Therefore:
- Approved routes, in order: (1) `agent-space-api` — models `gpt-image-2.5-flare` then `gpt-image-2`; (2) `codex-in-house` — model `gpt-image-2` via the Codex subscription (existing build/tools/generate_image_codex.mjs + `imagegen` skill path).
- Still disabled for every mode: `ai33-api`, `pollinations-api`, and any other route or any model outside {gpt-image-2.5-flare, gpt-image-2}.

## Task
1. Rewrite build/tools/lib/generated_image_route_policy.mjs around an APPROVED MODEL set and an ordered route list read from build/config/generated_image_profile.json (`routeOrder: ["agent-space-api","codex-in-house"]`): validate that every enabled route only lists approved models; non-approved routes must be fully disabled; export `selectApprovedImageRoute(profile,{mode, availability})` returning the first enabled+available route and `assertApprovedImageRoute({profile, routeId, mode})` accepting either approved route. Availability is injected and defaults to: agent-space-api available when AGENT_SPACE_API_KEY is set and the route has no fresh typed failure in build/runtime/image_route_health.json (TTL e.g. 30 min); codex-in-house available when the Codex CLI and ~/.codex/auth.json (ChatGPT login) exist and no fresh failure is recorded. Record route failures (auth/quota/5xx/timeout) to that health file with typed codes.
2. Update generated_image_profile.json: codex-in-house enabled/automatic/declaredRun/manual = true, `models: ["gpt-image-2"]`, note updated; keep ai33/pollinations disabled; routeSelection text updated.
3. run_generated_residuals.mjs: select the route with availability; register the codex generator in routeToolAndGenerator (image:generate:codex → generate_image_codex.mjs); on generation failure of the selected route, record the failure and re-materialize that packet for the next available approved route (packet identity/hash must change with the route; no silent reuse of a packet prepared for another route), max one fallback hop per packet, typed failure when none remain. Registration + independent review unchanged for both routes; the manifest records route, provider and model actually used.
4. package_thumbnails.mjs and prepare_gpt_image_prompt.mjs / register_generated_image.mjs / generate_image_*.mjs: accept both approved routes via the policy (ai33/pollinations generators keep refusing).
5. Tests: policy validation (approved models only; ai33/pollinations rejected; codex accepted), ordered selection with availability (agent-space missing key → codex; agent-space recent failure → codex; both unavailable → typed error), runtime fallback re-materializes the packet for codex with a new hash, thumbnails use the same selection. Update test_w23_i_integration / test_codex_image_route / test_w22c_providers / test_retention_thumbnail expectations accordingly. Run those plus test_architecture_regressions.
## Allowed writes
build/tools/lib/generated_image_route_policy.mjs, build/config/generated_image_profile.json, run_generated_residuals.mjs, package_thumbnails.mjs, prepare_gpt_image_prompt.mjs, register_generated_image.mjs, generate_image_agentspace.mjs, generate_image_codex.mjs, generate_image_ai33.mjs, generate_image_pollinations.mjs (policy calls only), the tests named above, new tests under build/tools/.

## Final message (<350 words)
Policy design, selection/fallback behaviour, files, tests + results, limitations (e.g. what the Codex route needs at runtime).
