# Work order W52-INSERTS — Video 1: two short narration inserts to splice into the existing voice read (Sol 6)

Director: Claude Opus 5.5 (final wording sign-off). Worker: Codex gpt-6-sol (standard tier). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work. Authorized (work_orders id "W52-INSERTS" in .codex/control-packet.json; standing user amendment). Offline writing: no network, no git writes; do not edit the control packet. Write only under research/channels/engineering-megaprojects/video1/script/.

## Context
The full voice read of research/channels/engineering-megaprojects/video1/script/final_v4.md came out at 17:45 (2,781 words at 158 wpm actual). The user's rule: don't re-read the whole script; add small inserts that slot into the existing read at paragraph boundaries. Target: +250 to +320 spoken words total (≈ +1:40 to +2:00 at 158 wpm), in exactly TWO inserts.

## Task
1. Pick two insertion points at the END of a spoken paragraph where extra depth genuinely strengthens the story (suggested: the build — people/high scalers/Boulder City/first concrete; and the crisis/decisions — what Lake Mead's fall means for power and water users), not filler.
2. Write each insert (≈ 125–160 words): same tone and rhythm as final_v4.md (median sentence ≤ 14 words, none > 25), only claims from research/channels/engineering-megaprojects/video1/claims.json with status verified (prefer ones not yet used in final_v4.md), tagged inline [Cxx] in a separate annotated copy; **numbers and symbols written as words (user hard rule)**; each insert must read naturally both after its anchor paragraph and before the next paragraph (no dangling references).
3. Output inserts.json: [{id, afterParagraphEndsWith: "<exact last 8–12 words of the anchor paragraph as spoken in final_v4.md, tags removed>", beforeParagraphStartsWith: "<exact first 8 words of the next paragraph>", spokenText: "<insert, no tags>", annotatedText: "<with [Cxx] tags>", words, claims:[...], visualIntent: "<one line>"}] plus final_v5.md = final_v4.md with the inserts placed (spoken + annotated).
4. Self-check: zero digits/symbols in spokenText; word counts; claims all verified.

## Final message (<200 words)
The two anchors, word counts, claims used.
