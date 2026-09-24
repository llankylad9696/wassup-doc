# Work order W44-DOSSIER — Video 1 research dossier: Hoover Dam + Lake Mead (claim-traced, primary sources)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Authorized (work_orders id "W44-DOSSIER" in .codex/control-packet.json; user authority amendments .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260924_W43W44_55ec168.json and .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260924_STANDING_55ec168.json grant read-only network for this order within published rate limits — no paid calls, no uploads, never bypass a challenge; LoC www pages may be in Cloudflare cooldown: use build/tools/lib/host_rate_limiter.mjs budgets and LoC Labs / tile.loc.gov instead). Continuity satisfied — proceed; HEAD may advance; do not edit the control packet. No git writes, no real-episode state. Write only under research/channels/engineering-megaprojects/video1/.

## Inputs
SCRIPT_RESEARCH_CONTRACT.md (the evidence rules — read fully), scripts/EPISODE_TEMPLATE/README.md, research/channels/engineering-megaprojects/topics_video1.md (angle, outline, facts to verify, archive links), W42-COMP outputs if present (video1_brief.md).

## Task
1. **Primary sources first:** Bureau of Reclamation (usbr.gov: Hoover Dam history/essays/FAQ, Lake Mead levels and the 24-Month Study, Colorado River decisions incl. any 2026 Record of Decision), National Park Service (Lake Mead NRA), Library of Congress / HAER documentation for Hoover (Boulder) Dam, NARA, state archives, historical engineering reports, USGS water data, official hydrology where needed; reputable news only for 2026 events, cross-checked to an official source when possible.
2. **Claim ledger** (claims.json + dossier.md): every material fact the video could state — dates, dimensions, concrete volume, cost (nominal + inflation-adjusted with method), workforce, deaths (verify the "112 deaths" figure and the "workers buried in the concrete" myth), diversion tunnels, cooling pipes, power output, Lake Mead capacity/levels (historic high, record lows incl. 2022 and the reported 2026 record of 1,038.5 ft on 2026-09-16 — verify), dead pool / minimum power pool elevations, the 2026-08-21 Colorado River decision (verify what it actually decided), the reported July 2026 cableway incident (verify), state allocations. For each: claim text, exact supporting passage (verbatim quote) + locator (URL + section/page/table), source tier, access date, confidence; mark disputed/unverifiable and do NOT upgrade them.
3. **Timeline**, **numbers sheet** (units + conversions), people/roles, a myths-vs-facts list.
4. **Visual/media candidates:** PD archival film and photos (Internet Archive 1930s Reclamation films, NARA, LoC HAER / LoC Labs, USBR photo library, Commons PD-USGov), NASA Earth Observatory Lake Mead comparisons, USGS data for charts; for each: URL, what it shows, rights basis as stated at the source, suggested beat. Candidate original-audio (SOT) moments that are genuinely public domain (e.g. the 1935 dedication speech — verify the recording's source and rights).
5. **Map/3D/chart inputs:** coordinates (dam, Lake Mead, Las Vegas, basin states), elevation-over-time series with source, numbers suited to charts, a 3D suggestion (CC0 model or a simple procedural dam cross-section spec).
6. **Sensitivity notes:** worker deaths, tribal water rights, political claims — how to state them accurately and fairly.

## Output
research/channels/engineering-megaprojects/video1/{dossier.md, claims.json, sources.json, timeline.md, numbers.md, media_candidates.md, sot_candidates.md, visuals_plan_inputs.json}.

## Final message (<350 words)
Counts (claims verified / disputed / unverifiable), status of the 2026 facts, best media found, gaps.
