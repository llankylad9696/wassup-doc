## W757 complete

Added the capability map, live census, source collector, and fixture test. The [report](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W757/plan/orders/W757/report.md>) includes the full GAP list grouped by capability tag and the status counts.

The map contains **1,191 capabilities**: HyperFrames has 66 INTEGRATED, 414 INTAKE, and 38 GAP; Remotion has 1 INTEGRATED, 457 INTAKE, 46 GAP, and 169 GAP-LICENCE. All rows have a URL and fetch date, with no duplicate IDs.

Acceptance passed:

- `node build/tools/test_w757_ecosystem_census.mjs` — 10 fixture rows; includes a check that `--check` fails for a missing upstream item.
- `node build/tools/ecosystem_census.mjs` — rebuilt the map and printed grouped gaps and counts.
- `node build/tools/ecosystem_census.mjs --check` — `upstream=1191 mapped=1191 missing=0`.

The live inventory covers Remotion’s [Resources](https://www.remotion.dev/docs/resources), [Elements](https://www.remotion.dev/elements), [API](https://www.remotion.dev/docs/api), and [Skills](https://www.remotion.dev/docs/ai/skills) listings. The worktree contains only the files authorized by W757; shared files were untouched, and nothing was committed.