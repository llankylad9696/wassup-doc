# Work order W202-KEYS-OMNIROUTE-RENDER — INVENTORY + PROPOSAL ONLY for services (user decides what to integrate); OmniRoute always-on; pay-once HyperFrames rendering

Worker: gpt-6-luna. Work ONLY in `.worktrees/W202` (fresh at current HEAD). ORDER = W202. Network allowed for read-only free-tier capability probes (one tiny call per service). Never print, log, commit or persist any secret value. Never write the live channel.

## User statements (2026-10-01, verbatim)
"maybe free cloud could be best to get things done super fast I may also have some cloud lanes on my omniroute path you should check or any of my keys in my .env on free tiers only might help like nvidia etc also when you check the .env see if theres anything else we may want to use for this project that we hadn't yet integrated and integrate it and make sure it is available for use. You may have to startup omniroute and if you do then make sure it is always started automatically when a video is running"
"on step 1 will that not compromise quality? I think hyperframes quality will be much better just stick to the slow hyperframes its fine. 2. Yes lets make it like this pay the cost once."
"just use them i won't rotate them for now"
"before you integrate anything stop and show me and ask me i will tell you what to take and what to leave"
"on omniroute you are aiming for only free tier quotas and limits"

## HARD LIMITS FOR THIS ORDER
- Do NOT integrate any new service, provider, model route or key into the engine. Do NOT edit `.env` at all (no normalising, no backup). Tasks 1, 2 and 5 below are REPORT-ONLY: produce the proposal; the user chooses.
- OmniRoute: free-tier quotas and limits only. Classify every OmniRoute provider/model as free-tier, paid, or unknown, and never call a paid or unknown one.

## Facts
- OmniRoute is running at localhost:20128 (OMNIROUTE_KEY). It exposes 1237 models, including nvidia (112), veo-free / veoaifree-web, cloudflare-ai, gemini image + veo-3.1, groq, cerebras, sambanova, openrouter and pollinations.
- `.env` services the engine never references: IA_ACCESS_KEY/IA_SECRET_KEY (Internet Archive), Vecteezy, AICOMPUTE.AU_KEY, EXPERIENTIALLABS.AI_KEY, Cloudflare (two accounts; tokens, R2 and Access service-token values sit as free-form pasted lines, not KEY=VALUE). NVIDIA_API_KEY and TWELVELABS_API_KEY are referenced only lightly.
- `.env` has malformed free-form lines (Cloudflare items without KEY= names). Read them only in memory for probes; never edit `.env`.
- Free tiers only. Never top up, never enter payment, never create accounts.

## Tasks
1. **Inventory every `.env` service.** For each: what it is, whether its free tier is usable, and its relevance to faceless documentary production (sourcing, review, generation, audio, rendering, storage). Probe each with one tiny read-only call.
2. **PROPOSE (do not implement) integrations for the relevant services** through the existing provider contracts (API_PROVIDER_CONTRACTS.md, provider_capabilities.json, preflight, query planner):
   - Internet Archive (archival film/stills — high value for engineering-megaprojects) and Vecteezy (stock) into the S12 sourcing ladder, with per-provider query shapes and the credits rule (lower-left CREDIT label, audio stripped, metadata credits).
   - TwelveLabs and NVIDIA vision-language models (directly or via OmniRoute) as additional free review/understanding capacity for S13/S15, behind the existing quota-aware routing.
   - veo-free only as the ≤5% generated rung, if qualified.
   - Anything else relevant.
   For each proposal give: what it adds, which stage, free-tier limits, expected quality/speed gain, risks, and effort. Also propose a free-tier-only OmniRoute allowlist (provider/model, free limits, best use: review, sourcing assist, generation). Write it to `plan/orders/W202/W202-PROPOSAL.md`.
3. **OmniRoute always on.** Whenever the autopilot/supervisor runs a video, ensure OmniRoute is up: health-check at startup and before OmniRoute-routed stages, auto-start it via its installed launcher if down (find how it is installed/started on this machine), with bounded retries and a classified blocker if it can't start. Declare it as a supervised service in the engine; add tests.
4. **Pay-once HyperFrames rendering.** Keep all footage in HyperFrames (user rejected the ffmpeg shortcut). Render with one persistent browser/render session per run (or batch all segments into one render invocation) so startup is paid once, always with `--gpu`. Cache rendered segments by input identity (reuse helper) so unchanged segments are never re-rendered. Measure before/after on the shadow (W198 found two 2-second renders take ~147 s; two concurrent renders hang).
5. **Free cloud render feasibility.** Measure whether Cloudflare Browser Rendering (free tier limits) or any OmniRoute/`.env` resource can render HyperFrames segments faster than local at equal quality. Report the numbers only; do not implement a cloud backend.

## Rules
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved".
- Never print, log, commit or persist secret values. `.env` stays gitignored.
- No paid spend.
- Do the work yourself; never re-dispatch. No commits.
- Do not edit the control packet or plan/OVERNIGHT_*.md.
- W200 and W201 run in parallel; avoid their files and note any overlap.

Acceptance: focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, defect ledger rows. End with exactly `W202-READY-TO-SHIP: yes` or `W202-READY-TO-SHIP: no`.
