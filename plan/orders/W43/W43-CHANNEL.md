# Work order W43-CHANNEL — Channel 1 identity pack (Engineering & Megaprojects)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Authorized (work_orders id "W43-CHANNEL" in .codex/control-packet.json; user authority amendments .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260924_W43W44_55ec168.json and .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260924_STANDING_55ec168.json grant read-only network for this order within published rate limits — no paid calls, no uploads, never bypass a challenge). Continuity satisfied — proceed; HEAD may advance; do not edit the control packet. No git writes, no real-episode state. Write only under research/channels/engineering-megaprojects/identity/.

## Inputs
research/channels/engineering-megaprojects/{competitors.md, keywords.md, topics_video1.md, transcripts/}, research/channel_opportunities_notes.md, build/intelligence/channel_profile.json.template + build/schemas/channel_profile.schema.json, build/config/style_profile_registry.json, build/config/domain_strategies.json (engineering-megaprojects), W42-COMP outputs if present (structure_analysis.md, packaging.md, summary.json, video1_brief.md).

## Task
1. **Name:** 10 candidate channel names (short, memorable, brandable, not tied to one country, fits "how big things get built or broken", room to grow into infrastructure/cities/megaprojects). For each: YouTube search check for existing channels with the same/similar name (yt-dlp "ytsearch" metadata only or YouTube search pages — note conflicts), handle availability signal (does youtube.com/@handle resolve?). Rank; recommend 1 + 2 backups with reasoning.
2. **Positioning:** one-line promise, 3 content pillars, what makes it better than competitors (cited PD archive film, real maps/3D, verified numbers, original-audio moments), tone of voice (with 3 sample narration lines), audience persona(s) (age band, region weighting for RPM, knowledge level, reading speed, visual sensitivity — these feed channel_profile.audience and the W37 adaptive contract).
3. **channel_profile.json draft** at research/channels/engineering-megaprojects/identity/channel_profile.json — fully filled per the template/schema (niche_id/domain_strategy engineering-megaprojects, format_id, profile_mix weights from the style registry justified by competitor evidence, audience block, editorial block, look hints), validated against build/schemas/channel_profile.schema.json (report the validation command + result).
4. **YouTube channel metadata:** description (first 150 chars optimized), keywords (from keywords.md), 6–10 playlists/series with descriptions, upload schedule (two 15–25-min explainers/week), default video description template (sources/credits block, chapters placeholder, AI-disclosure line where applicable), pinned-comment template, end-screen/card strategy, community-post ideas.
5. **Visual identity brief:** palette (hex), typography pairings available free, avatar and banner concepts + ready-to-use generation prompts for gpt-image-2.5 (do NOT generate), thumbnail style rules consistent with the W35 A/B concepts and packaging.md.
6. **First 10 video slate:** Video 1 Hoover Dam + Lake Mead (fixed), then 9 more from topics_video1.* and keywords.md (order for momentum: variety of formats, avoid overlap with Practical Engineering's 2026 uploads), each with working title + format.

## Output
research/channels/engineering-megaprojects/identity/{identity.md, channel_profile.json, youtube_metadata.md, visual_identity.md, slate.md}.

## Final message (<300 words)
Recommended name + why, profile validation result, files.
