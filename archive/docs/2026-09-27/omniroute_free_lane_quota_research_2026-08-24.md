# OmniRoute free-lane quota research (2026-08-24)

This report records a read-only review of official provider documentation and the local OmniRoute inventory. It does not enable a route, open media transmission, or treat a catalog row as qualification evidence.

## Inventory snapshot

- Endpoint: `http://localhost:20128`
- Inventory generated: `2026-08-24T07:17:20.000Z`
- Connections: 32 total; 30 active; 2 error (`jina-reader`, `sambanova`)
- Free candidates: 39 total (Gemini 16, NVIDIA 5, OpenRouter 18); 0 enabled; 0 qualified
- `transmissionOpened=false` and `routingMutation=false`

## Practical conclusions

1. Gemini is the only currently qualified direct S15 image/temporal path. Free tier RPM/TPM/RPD are project/model dashboard values, not unlimited; RPD resets at midnight Pacific. Multiple API keys in one project do not multiply quota.
2. NVIDIA has useful Free Endpoint catalog entries, including multimodal and embedding models, but public docs do not publish a universal RPM/TPM/RPD. The account/model dashboard and exact resolved telemetry are mandatory before qualification.
3. OpenRouter exposes many free variants, but the current Free plan is 50 requests/day account-wide. Free variants are low-limit and not generally production-suitable; no universal free TPM is published. The local 18 candidates remain disabled because provider/model/project provenance is not proven.
4. Groq is a healthy optional accelerator with model-specific Free Plan examples (for example, compound 30 RPM/250 RPD/70K TPM and GPT-OSS-120B 30 RPM/1K RPD/8K TPM/200K TPD). It is not currently a free candidate in the inventory and cannot become authoritative by documentation alone.
5. Cerebras Free Trial is not durable: $5 credits expire after 30 days and do not renew (5 RPM/30K TPM/1M TPH/1M TPD on listed trial models).
6. Firecrawl and Jina are source/embedding utilities, not S15 media-review authorities. Firecrawl Free is 1,000 monthly credits with endpoint RPM caps; Jina docs expose conflicting endpoint limits, so use the conservative Reader/Embeddings values until live telemetry resolves them. Firecrawl is currently healthy; Jina remains error.
7. SambaNova publishes 20 RPM/20 RPD/200K TPD for selected Free Tier models, but the current connection is error and preview models are mutable. Antigravity is weekly/capacity-based with no fixed RPM/TPM/RPD. BluesMinds has a permanent Free plan (20 RPM, 300/day, 500 non-expiring signup credits), but exact model/contract qualification remains required.
8. AgentRouter is a paid wallet gateway; OpenCode Go is paid with spend caps and only a temporary Ox Alpha Free fallback. Neither is a durable free lane. Pollinations is balance/BYOP-bound with no documented free quota.

## Routing guardrails

- Keep `opaqueAutoRouting=forbidden` for authoritative work.
- Select capability first (image/frame, temporal/live, embedding, source acquisition); then restrict to exact qualified provider/model/contract/project bucket.
- Record requested capability, route/combo, requested model, resolved provider/model, project/key bucket, adapter/contract version, qualification fingerprint, and artifact/candidate hash for every authoritative result.
- Treat provider-published numbers as advisory until live account/project telemetry confirms the bucket. Rotate only on typed provider cooldown/quota signals inside the same qualified capability pool.
- Do not enable any of the 39 free candidates from this snapshot without fixture qualification; no candidate is currently qualified.

## Official sources

- Google Gemini: <https://ai.google.dev/gemini-api/docs/rate-limits>, <https://ai.google.dev/gemini-api/docs/pricing>, <https://ai.google.dev/gemini-api/docs/live-api/best-practices>
- NVIDIA NIM: <https://build.nvidia.com/models>, <https://docs.api.nvidia.com/nim/docs/api-quickstart>
- Groq: <https://console.groq.com/docs/rate-limits>, <https://console.groq.com/docs/vision>, <https://console.groq.com/docs/text-chat>
- Cerebras: <https://inference-docs.cerebras.ai/support/rate-limits>, <https://inference-docs.cerebras.ai/capabilities/image-inputs>, <https://inference-docs.cerebras.ai/capabilities/streaming>
- OpenRouter: <https://openrouter.ai/pricing>, <https://openrouter.ai/docs/faq>, <https://openrouter.ai/docs/guides/routing/model-variants/free>
- Firecrawl: <https://docs.firecrawl.dev/rate-limits>, <https://www.firecrawl.dev/pricing>
- Jina: <https://api.jina.ai/docs>, <https://jina.ai/reader/>, <https://jina.ai/embeddings/>
- SambaNova: <https://docs.sambanova.ai/docs/en/models/rate-limits>
- Antigravity: <https://antigravity.google/docs/plans>, <https://antigravity.google/pricing?hl=en>
- BluesMinds: <https://doc.bluesminds.com/>
- AgentRouter: <https://docs.agentrouter.to/welcome>, <https://docs.agentrouter.to/quickstart>
- OpenCode Go: <https://dev.opencode.ai/docs/go/>
- Pollinations: <https://gen.pollinations.ai/docs>

The machine-readable companion is `docs/omniroute_free_lane_quota_research_2026-08-24.json`.
