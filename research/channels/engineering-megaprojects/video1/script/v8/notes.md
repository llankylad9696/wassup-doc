# W80 script splice notes

Timing uses the authoritative EP001 segment transcript for the existing read and estimates every splice at one hundred thirty-nine point nine words per minute. No narration re-record is implied.

## Baseline diagnosis

- **Hook.** The evaluator opens the first three spoken beats (b01, b02, b03). The physical contradiction phrase, “The concrete still holds,” ends at word twenty-eight; the stake phrase, “the lake that drives its power has retreated,” ends at word thirty-seven. The hard ceiling is thirty, so anatomy fails. The baseline promise phrase is “Hoover Dam and water,” with title-token overlap zero point three seven five.
- **Re-hooks.** The evaluator turns each channelStandards.rehooks entry into a timestamp and takes the largest consecutive difference. Word-timing events were b01 at zero seconds, b02 at twenty-two point seven four seven, b11 at two hundred thirty-six point four eight five, b20 at four hundred eighty-five point six eight zero, b22 at five hundred thirty-one point nine three five, b27 at six hundred seventy-eight point two seven zero, b30 at seven hundred fifty-nine point three four nine, b36 at nine hundred twenty-three point four two eight, b41 at one thousand fifty point seven nine one, b43 at one thousand ninety point nine one seven, and b46 at one thousand one hundred fifty-nine point one one three. The largest gap is b11 to b20: two hundred forty-nine point one nine five seconds. Other failing gaps are b02 to b11 (two hundred thirteen point seven three eight), b22 to b27 (one hundred forty-six point three three five), b30 to b36 (one hundred sixty-four point zero seven nine), and b36 to b41 (one hundred twenty-seven point three six three).
- **Open loops.** The evaluator counts a pair only when both beat IDs exist and the payoff beat index is later than the opening beat. Baseline has one closed pair, b02 to b03, opening at twenty-two point seven four seven seconds and paying off at forty-eight point one five five seconds.
- **First mechanism payoff.** b03 lands at forty-eight point one five five seconds, below the variation floor of sixty.

## Applied edits

- Cut one existing hook sentence, “Hoover Dam rose from a Depression era desert canyon in less than five years.” That removes fourteen words, or six point zero zero four seconds at the timing basis.
- Added two hundred seventeen words across eighteen splice inserts, or ninety-three point zero six six seconds. Net change is two hundred three words, or eighty-seven point zero six two seconds.
- The tightened hook keeps the pale ring, concrete contradiction, and lake stake together by word twenty-three. The declared promise phrase is “Hoover Dam running out of water,” which overlaps the title at zero point six two five.
- The early loop-two-open insert asks how the river moved around the foundation; loop-two-close closes it at the diversion-tunnel explanation. The existing waterline pair remains loop-three, giving three closed loops total.
- Re-hook inserts are anchored to existing paragraph endings in inserts.json. The final evaluator event list has a maximum gap of sixty-eight point one nine six seconds; every hard and variation gate passes.

## Gate comparison

| Metric | Before | After |
|---|---:|---:|
| script.hook.firstStakeWords | 37 | 23 |
| script.hook.anatomyPass | 0 | 1 |
| script.hook.titlePromiseOverlap | 0.375 | 0.625 |
| script.firstMechanismPayoffSec | 48.155 | 60.592 |
| script.rehookMaxGapSec | 249.195 | 68.196 |
| script.openLoopCount | 1 | 3 |
| script.openLoopClosureRate | 1 | 1 |
| script.verifiedClaimCoverage | 0.6087 | 1 |
| script.sectionCount | 8 | 8 |
| script.sectionMedianWords | 324 | 341 |
| script.sentenceLengthMedianWords | 11 | 11 |
| script.numbersAsNumerals | 0 | 0 |

evaluator_after.json records ok: true; deferred packaging and spoken-WPM checks remain warnings by evaluator policy. Estimated new runtime is twenty minutes fifty-two point three seconds.
Every insert that states or restates a factual mechanism, threshold, labor condition, allocation rule, or dated waterline observation carries the matching claims.json ID in inserts.json; purely connective questions have no claim binding.
