# Work order W42-COMP — competitor structure analysis for Channel 1 (Engineering & Megaprojects), offline

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra. Today is 2026-09-24.

## Authorization
Authorized (work_orders id "W42-COMP" in .codex/control-packet.json). Offline analysis only: no network, no git writes, no state changes. Write only under research/channels/engineering-megaprojects/.

## Inputs (already collected)
- research/channels/engineering-megaprojects/competitors.md (channel table from NexLev/vidIQ, 2026-09-24)
- research/channels/engineering-megaprojects/transcripts/*.txt (12 transcripts; one marked LOWPERFORMER)
- research/channels/engineering-megaprojects/topics_video1.md / .json and keywords.md (Video 1 = Hoover Dam + Lake Mead)

## Task
From the transcripts (and whatever timing data they contain; if only text, estimate duration from competitors.md lengths and state it):
1. structure_analysis.md — per video: verbatim first ~45 s (hook), the promise/stake/number used, when the first payoff lands, section/chapter structure (with approximate timestamps), words-per-minute, sentence-length stats, open loops and re-hook cadence, how numbers/costs are framed, use of quotes/original audio, the ending (CTA/tease). Then cross-video patterns: what the high performers do that the LOWPERFORMER doesn't; a reusable hook template set (5–8 templates with examples); a section template for the four formats (built / can't-fix / failed / tamed); a "gaps we can exploit" list (factual errors spotted, missing sources, generic visuals implied by narration).
2. packaging.md — title formulas (with the real titles in competitors.md), title length stats, power words/numbers, thumbnail conventions described in competitors.md.
3. summary.json — machine-readable: per video {id, wpm, words, hookPayoffSec, sections, sentenceLenMedian, openLoops}, aggregate {medianWpm, hookPayoffSec p25/median/p75, medianSections, medianLengthMin}, plus a proposed EDIT_DNA-style narration block for the channel (wpm range, sentence length ceiling, re-hook interval, hook devices) with provenance.
4. video1_brief.md — apply the patterns to Video 1 (Hoover Dam + Lake Mead, see topics_video1.md): recommended hook (3 variants), section plan with target durations for a 18–22 min video, re-hook points, the "twist"/modern-crisis turn placement, ending tease for Video 2 (Old River Control Structure), and the exact list of claims that need primary-source verification.

## Final message (<300 words)
Key patterns, the numbers in summary.json, recommended Video 1 hook + structure, files written.
