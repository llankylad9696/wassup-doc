#!/usr/bin/env bash
# Run one research brief through the headless Claude CLI with READ-ONLY vidIQ / NexLev tools (user 2026-10-20: "remember to also
# use tools available on vidiq and nexlev when researching the mcps are available"). The desktop session does not load these
# claude.ai connectors; the CLI does. Haiku is the data-pull worker (subagent rule); the director analyses the raw files.
# Usage: plan/tools/research_mcp.sh <brief.md> <out_dir> [max_turns=60]
# Results are extracted VERBATIM from the CLI transcript by plan/tools/research_extract.mjs into <out_dir>/verbatim/ (the worker
# never re-types a result; it has no Write tool). Keep each run to a few large calls (one Haiku request stays < 100k input tokens).
# Only listed read-only tools are allowed; publish/update/reply/generate/edit tools (channel changes or credit spend) are denied.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
brief="$1"; out="$2"; turns="${3:-60}"
[ -f "$brief" ] && [ -d "$out" ] || { echo "usage: research_mcp.sh <brief.md> <existing out_dir> [max_turns]" >&2; exit 64; }
V=mcp__claude_ai_VidIQ__vidiq_
read_only="${V}outliers ${V}keyword_research ${V}channel_search ${V}channel_stats ${V}channel_videos ${V}channel_analytics ${V}channel_performance_trends ${V}similar_channels ${V}similar_videos ${V}similar_thumbnails ${V}get_videos_by_ids ${V}get_channels_by_ids ${V}trending_videos ${V}trend_categories ${V}comment_insights ${V}score_title ${V}score_thumbnail ${V}subscriber_insights ${V}list_competitors ${V}balance ${V}job_poll mcp__claude_ai_Nexlev"
denied="${V}generate_broll ${V}generate_clips ${V}generate_comment_replies ${V}generate_music ${V}generate_script ${V}generate_thumbnail ${V}generate_titles ${V}generate_video ${V}generate_video_chapters ${V}edit_media ${V}motion_graphics ${V}refine_thumbnail ${V}reply_to_comment ${V}update_video ${V}update_video_thumbnail ${V}update_competitors ${V}instagram_publish_reel ${V}compose ${V}comment_reply_permission ${V}authorize_with_youtube ${V}connect_youtube_channel ${V}bookmarks_save ${V}bookmarks_remove ${V}submit_feedback Bash Edit Write WebFetch WebSearch"
cd "$out" || exit 1
claude -p "$(cat "$brief")" --model claude-haiku-5-5 --max-turns "$turns" --allowedTools $read_only --disallowedTools $denied --add-dir "$out" > "$out/run.log" 2>&1
rc=$?; echo "rc=$rc" >> "$out/run.log"
slug="$(cd "$out" && pwd -W 2>/dev/null || pwd)"; slug="$(printf %s "$slug" | sed -E 's#[:\/ ]#-#g')"
transcript="$(ls -t "$HOME/.claude/projects/$slug"/*.jsonl 2>/dev/null | head -1)"
[ -n "$transcript" ] && node "$here/research_extract.mjs" "$transcript" "$out/verbatim" >> "$out/run.log" 2>&1 || echo "research_mcp: no transcript found for $slug" >> "$out/run.log"
exit $rc
