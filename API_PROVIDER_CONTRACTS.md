# API and provider contracts

This page summarizes current configured routes. Exact provider enablement, tiers, capabilities, credentials-by-name, and adapter contracts are in build/config/provider_registry.json and build/config/provider_contracts.json. Task/model routing is in build/config/llm_routing.json; provider documentation freshness and qualification are in build/config/provider_docs_audit.json and the runtime qualification records. Recheck those files before dispatch; this document does not certify live availability.

## Model task routes

| Task family | Configured route | Contract |
| --- | --- | --- |
| Script, script revision, media-plan intent, storyboard authoring/revision, music/SFX plan authoring, final creative QA, metadata, and document draft | Claude Code subscription, claude-local / claude-opus-5-5, only for the named llm_routing.json tasks | Use only when the task is explicitly assigned to this route; preserve task token ceiling and structured-output requirements. |
| Script critique | Agent.Space / gpt-6-astra | Critique is a separate configured task; it does not silently replace the author. |
| Media, semantic-frame, snapshot, generated-image, temporal, narration, music, SFX, and owned-library review | Gemini task-specific model and fallback list in llm_routing.json | Resolve the task's configured vision/audio needs, output limit, quota reservation, and fallback policy. A reviewer route does not itself accept evidence. |
| Generated images | generated_image_profile.json: Agent.Space GPT Image 2.5 Flare, then GPT Image 2; configured Codex subscription GPT Image 2 fallback | Use only after eligibility and exhaustion gates. Register and independently review every generated asset. Disabled routes are rejected. |
| Bounded implementation/research lane | The active work order through plan/tools/lane.sh and the supervisor worker adapter | Model, provider, effort, network permission, exact worktree, allowed paths, and report schema are order-bound. Do not redispatch or infer the route from catalog presence. |

## Media source routes

Only enabled provider_registry entries apply. The current registry assigns archival and documentary acquisition to the configured historical APIs (including Wikimedia Commons, Library of Congress, Europeana, Smithsonian, Internet Archive, DPLA, NARA, NOAA, and USGS); open-media routes include Openverse and NASA; stock routes include Pexels, Pixabay, and Unsplash; audio SFX uses Freesound; brand assets use Logo.dev and Brandfetch; Klipy is the configured GIF/sticker source. YouTube is optional and limited to its configured transformative-excerpt route. Provider-specific route scripts and required credentials are listed in provider_registry.json.

Enabled state, required state, and qualification are different fields. Optional, disabled, pending-validation, and unqualified routes are not assumed available. Item-level license and rights evidence remains required regardless of provider.

## Request, failure, and evidence rules

- Media preflight checks the enabled required routes and response shape; key presence is not a successful probe. Search all enabled configured providers capable of the requested tier and media type.
- Keep each provider result, pagination state, candidate, rights record, and failure diagnostic tied to the current query/pass and episode. A provider failure cannot be published as a complete candidate batch or interpreted as zero results.
- Honor provider-specific limits, Retry-After/cooldowns, safe request budgets, and configured key pools. Store exact defer reason and eligibility; continue independent ready work.
- Preserve source URL, title, creator, license/rights basis, source identity, and the factual or editorial use it supports. Unknown rights fail closed. Attribution alone does not establish permission.
- Never print or commit secret values. Read credentials by the configured environment-variable names and keep them out of logs and evidence.
- Do not spend a model call on deterministic work, duplicate a judgment across providers without the declared audit reason, or treat a model catalog entry as qualification, funding, health, or authority.

For provider-specific endpoints and verified request-shape notes, consult the current contract data and its cited provider documentation. Do not revive retired or disabled providers from archived notes.
