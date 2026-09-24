# W49-VISCOMP continuation — measurement now unblocked

Read plan/orders/W49/W49-VISCOMP.md (full order + director resolution + authorization; unchanged) and your report plan/orders/W49/W49-VISCOMP.report.md. HEAD may advance while you work.

Director fix (2026-09-25 01:10): build/runtime/bin/yt-dlp.exe is now 2026.08.19 (checksum-verified update). The earlier HTTP 403s came from the old 2026.06.09 binary. A verified working invocation:
`build/runtime/bin/yt-dlp.exe --ffmpeg-location "<require('ffmpeg-static') path>" -S "res:360" --download-sections "*START-END" --force-keyframes-at-cuts -o ".tmp/viscomp/%(id)s.%(ext)s" <url>`
(`-f worst…` fails with "Requested format is not available" — use `-S res:360`; section downloads need `--ffmpeg-location`.) Throttle (`--sleep-requests 2 --sleep-interval 3`), stop on 429 / "confirm you're not a bot".

Now complete the measurement with plan/tools/viscomp/measure.py: fill edit_dna.json's cut/shot metrics per section for 8–12 videos, update visual_analysis.md with measured numbers, and make the "beat them" list follow the user's clarification (see W53-STANDARDS.md "what beat them means"): each item = a named competitor weakness + our specific craft answer + a measurable quality bar, never "more X". Delete downloaded media after analysis. Final message format as in the order.
