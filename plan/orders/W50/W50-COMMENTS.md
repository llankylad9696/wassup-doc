# Work order W50-COMMENTS — mine competitor comments for topics, complaints and what viewers love (and our own later)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (the order is bound to its work_orders entry, not to one commit; the packet identity is kept at live HEAD by the director). Modified protected gate files in the working tree belong to other integrated work awaiting the director's re-pin — they are not your concern unless your task touches them.
Authorized (work_orders id "W50-COMMENTS" in .codex/control-packet.json; standing user amendment + extension grant read-only network within published rate limits: public YouTube comments via the repo yt-dlp (`--write-comments --skip-download`, bounded `--extractor-args "youtube:max_comments=..."`); no cookies/login; back off on 429/challenge; no paid calls, no uploads). No git writes; do not edit the control packet.

## User direction (2026-09-24)
"another place to get ideas and topics and things to improve on is competitors comments and our own once we have them."

## Task
1. Fetch top/most-liked public comments (≤ 500 per video, sorted by top) for the videos in research/channels/engineering-megaprojects/competitors.md (best outliers + a few typical videos per channel, ~25 videos).
2. Analyse (local, deterministic + your reading): (a) topic requests ("do X next", places/projects named), with counts and example quotes; (b) complaints (AI voice, factual errors, repetition, clickbait, slow intro, music too loud, wrong visuals, missing sources) with counts; (c) praise (what made people stay/subscribe); (d) questions viewers ask that a video should answer; (e) factual corrections viewers post (useful for our fact-checking).
3. Outputs: research/channels/engineering-megaprojects/comments/{comments_raw.jsonl (gitignored-size: keep ≤ 5 MB, drop author names/handles — store text, likes, video id only), analysis.md, topic_candidates.json (merge with topics_video1.json scoring fields where possible), improvement_rules.md (concrete rules for our scripts/edits derived from complaints/praise)}.
4. Build a reusable tool for our own channel later: build/tools/comments_learn.mjs (stage_runner-wrapped npm script `comments:learn`) that ingests comments for a channel's published videos (yt-dlp public comments now; YouTube Data API when credentials exist) and appends advisories to the channel's learned profile used by retention_feedback (W35) — tested with fixtures, no network in tests; register in gate_integrity (AUTO).

## Final message (<300 words)
Top 10 topic requests, top 10 complaints/praise, rules derived, tool status, files.
