# W442 order - sub-beat shot splitting in P03 (director, 2026-10-08)

Why: credited fair-use excerpts are capped at 6000 ms per requirement (W437 rule 5 / decision D8). P03 emits one base
requirement per narrated beat and that requirement's presentation interval runs to the next beat; real EP001 beats
average about 24.8 s (50 beats, 1241.8 s), so no base beat can ever use a fair-use excerpt. W437 amendment A2 (decision
D13) defers the fix to this order. Rule 5 itself stays unchanged.

Director decision: P03 splits every base beat that is longer than the channel's measured shot length into word-snapped
sub-beat shots whose lengths follow the MEASURED channel pacing (the P00-frozen channel standards metrics
`visual.shotLengthSec.<section>`, competitor detector measurements W49, never invented numbers). Each shot is its own
base requirement, so rule 5 applies to the shot span. Downstream P04-P12 consume the extra requirements: P07 allocates
one row per shot (rows of one beat share the beatId), the render graph emits one visual node per shot, and every
beatId-keyed join that assumed one allocation row per beat becomes allocation-unit aware.

Scope and exact design: plan/orders/W270/SCHEMATICS/W442.astra.md (written by the Claude architect on HEAD 6f6714a).
Sequencing: dispatch only after W437, W439 and W441 are merged (W442 edits files they own and builds on their APIs).
Luna makes no design decisions; every name, rule, message and test comes from the schematic.
