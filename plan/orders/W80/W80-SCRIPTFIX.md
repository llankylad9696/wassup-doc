# Work order W80-SCRIPTFIX — Video 1: the smallest script edits that pass the channel standards (hook, re-hooks, open loops), as splice-able inserts/cuts

Director: Claude Opus 5.5 (final editorial). Writer: gpt-6-sol (standard tier). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W80-SCRIPTFIX" in .codex/control-packet.json; Video 1 amendment; user architectural permission record OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). Local-only: no network, no paid calls, no git commits, do not edit the control packet. Write only under research/channels/engineering-megaprojects/video1/script/v8/.

## User rules (verbatim excerpts)
- Numbers as words: "for all numbers don't type out the numbers ever that is a hard rule type out the wording".
- Length/inserts: "slightly under or over is fine … if it is well off it needs fixing which could be fixed by generating a small section that can easily slot in … instead of re running the full script".
- Match winning formats: "match winning transcripts and formats and keeping it that way only making changes if youtube data like retention graphs demand changes".

## Evidence
W78 ran the channel standards on the Video 1 script (C:\Users\munya\Desktop\TQP hyper\channels\titanic-works\scripts\EP001\script.md = research/channels/engineering-megaprojects/video1/script/final_v7_engine.md; narration is the existing AI33 read, 19:25, word timings at .tmp/voice/ep001_narration_v5.transcript.json in the engine repo). Hard failures: hook length 37 words before the first stake (limit 30); hook anatomy (needs a physical contradiction + stake phrase in the first 30 words, and a declared promisePhrase matching the title promise); re-hook max gap 249.2 s (limit 90 s); open loops 1 (minimum 2, all closed). Variation: first mechanism payoff at 48.2 s (outside band). Title: "How America Built Hoover Dam — And Why It's Running Out of Water". Standards: research/channels/engineering-megaprojects/channel_standards.json; evaluator: build/tools/lib/channel_standards.mjs `evaluateScriptStandards` (and the W78 S06 authoring path/test build/tools/test_s06_authoring.mjs shows how beats/metadata are fed to it). Competitor structure: research/channels/engineering-megaprojects/{structure_analysis.md, summary.json, transcripts/}.

## Task
1. Diagnose with the evaluator exactly where the re-hook gaps and hook/loop failures come from (which beats, which timestamps from the word timings) and what the evaluator counts as a re-hook / open loop / stake / promise phrase.
2. Write the SMALLEST set of changes that passes every hard gate and lands inside the variation bands, preserving the voice read: (a) a tightened hook expressed as CUTS of existing words where possible (the splice tool removes words by text anchors) plus at most one short insert; (b) re-hook lines (one or two sentences each, in the channel voice — curiosity, stakes, what's next — never clickbait) inserted after specific existing paragraphs so no gap exceeds ~80 s; (c) a second open loop planted early and closed later, both as short inserts. Numbers as words everywhere. No new factual claims unless they are already in claims.json (cite the claim id).
3. Output research/channels/engineering-megaprojects/video1/script/v8/{final_v8_engine.md (full engine-format script with the changes applied), inserts.json (id, afterParagraphEndsWith anchor text, text), cuts.json (removal anchors: exact text spans to remove), evaluator_before.json, evaluator_after.json (all hard gates pass), notes.md (why each change, where it lands in time)}. Estimate the added/removed seconds at 139.9 wpm.

## Final message (<250 words)
Changes (count, total words added/removed), gate results before/after, estimated new runtime.
