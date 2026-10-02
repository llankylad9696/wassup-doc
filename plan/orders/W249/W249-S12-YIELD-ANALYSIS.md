# W249 — S12 search-yield analysis

## Scope and evidence

This is a read-only analysis of the completed S12 artifact copied from the Titanic Works channel and the archived September 30 selection file. No channel files were changed. The expected live `candidate_failure.json` and live `selections.json` were absent; failure counts below come from the complete current `providerPassMatrix`, and selection counts come from the archived file.

- Current batch: `0e21402579cbd94019e9045105bae7a3946d5ea35ce212746d4a0900972bd2df`, run `7658d655-5ebf-4d68-889d-3de066b56e15`, generated `2026-10-02T12:24:01.841Z`, `poolBatchComplete=true`, 134 item records.
- Candidate identity reports 9864 candidates across 134 items. Copied current candidates SHA-256: `EE038AEEFF97FA7BB5970922557CFE70D4851E09FF4AF2B2996BC38644F9FE7D`.
- Archived selection batch: `e0282f2285231fd784dc3014861b5fff97198409e6ea9747816a606c1f200089`, updated `2026-09-30T21:17:52.625Z`. Its candidate-batch hash does not match the current batch.
- Archived selections SHA-256: `9FA456AF152EC7943FF4B44B259C65D9A125FFFF620654843478F4197495DC27`.

## Headline yield

| Measure | Count |
|---|---:|
| Provider/pass jobs in the complete matrix | 14112 |
| Completed responses | 2542 (18.0%) |
| Exhausted jobs | 11570 (82.0%) |
| S12 run-deadline failures | 11010 |
| Other typed provider/source failures | 560 |
| Completed zero-hit responses | 2069 (81.4% of completed) |
| Completed responses with results | 473 |
| Raw candidates returned across requests | 5726 |
| Candidate entries copied into S12 slot pools | 9864 |
| Unique candidate IDs in those slot pools | 406 |

The 11,570 exhausted jobs are not all run-deadline failures: 11010 have code `S12_RUN_DEADLINE_EXCEEDED`; the other 560 are typed provider/source failures. The zero-hit rate uses completed requests only; requests abandoned at the run deadline are censored, not counted as empty results.

Failure codes in the matrix: S12_RUN_DEADLINE_EXCEEDED 11010; PROVIDER_TRANSFER_FAILED 45; PROVIDER_REQUEST_FAILED 408; POOL_CANDIDATE_SOURCE_UNAVAILABLE 81; provider-request-failed 25; POOL_HARVEST_FAILED 1.

## Provider yield

Zero-hit percentages use completed requests only. Candidate IDs are unique within provider; slot entries can repeat the same candidate across allocations.

| Provider | Jobs | Complete | Exhausted | Deadline | Other failure | Completed zero-hit | Raw returned | Unique pool IDs | Slot entries |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| commons-agency | 1912 | 3 | 1909 | 1907 | 2 | 3/3 (100.0%) | 0 | 0 | 0 |
| dpla | 1209 | 488 | 721 | 721 | 0 | 488/488 (100.0%) | 0 | 0 | 0 |
| europeana | 1894 | 347 | 1547 | 1132 | 415 | 337/347 (97.1%) | 200 | 1 | 20 |
| internet-archive | 1394 | 548 | 846 | 834 | 12 | 539/548 (98.4%) | 23 | 5 | 76 |
| nara | 1894 | 432 | 1462 | 1425 | 37 | 162/432 (37.5%) | 4454 | 275 | 6725 |
| nasa | 60 | 42 | 18 | 18 | 0 | 42/42 (100.0%) | 0 | 0 | 0 |
| nasa-3d | 67 | 15 | 52 | 52 | 0 | 3/15 (20.0%) | 12 | 1 | 6 |
| openverse | 296 | 4 | 292 | 291 | 1 | 0/4 (0.0%) | 80 | 1 | 25 |
| pexels | 222 | 10 | 212 | 212 | 0 | 0/10 (0.0%) | 80 | 13 | 185 |
| pixabay | 290 | 34 | 256 | 256 | 0 | 0/34 (0.0%) | 272 | 55 | 549 |
| polyhaven | 172 | 172 | 0 | 0 | 0 | 172/172 (100.0%) | 0 | 0 | 0 |
| smithsonian | 2679 | 438 | 2241 | 2148 | 93 | 322/438 (73.5%) | 464 | 27 | 1715 |
| unsplash | 111 | 5 | 106 | 106 | 0 | 0/5 (0.0%) | 100 | 11 | 155 |
| wikimedia | 1912 | 4 | 1908 | 1908 | 0 | 1/4 (25.0%) | 41 | 17 | 408 |

Four providers had no pool candidates and no archived provisional picks: Commons Agency, DPLA, NASA Images, and Poly Haven. Together they account for 3353 jobs. This is the clearest cut candidate for this episode, subject to preserving provider coverage where no substitute source exists.

Pass totals across unique jobs: pass 1: 3387; pass 2: 3692; pass 3: 1637; pass 4: 1748; pass 5: 3612; pass 6: 12; pass 7: 24.

## Pass-level yield

| Provider | Pass | Jobs | Complete | Exhausted | Completed zero-hit | Raw returned | Deadline failures |
|---|---:|---:|---:|---:|---:|---:|---:|
| commons-agency | 1 | 482 | 2 | 480 | 2/2 (100.0%) | 0 | 478 |
| commons-agency | 2 | 404 | 1 | 403 | 1/1 (100.0%) | 0 | 403 |
| commons-agency | 3 | 210 | 0 | 210 | 0/0 (n/a) | 0 | 210 |
| commons-agency | 4 | 319 | 0 | 319 | 0/0 (n/a) | 0 | 319 |
| commons-agency | 5 | 497 | 0 | 497 | 0/0 (n/a) | 0 | 497 |
| dpla | 1 | 305 | 221 | 84 | 221/221 (100.0%) | 0 | 84 |
| dpla | 2 | 253 | 199 | 54 | 199/199 (100.0%) | 0 | 54 |
| dpla | 3 | 136 | 19 | 117 | 19/19 (100.0%) | 0 | 117 |
| dpla | 4 | 200 | 14 | 186 | 14/14 (100.0%) | 0 | 186 |
| dpla | 5 | 315 | 35 | 280 | 35/35 (100.0%) | 0 | 280 |
| europeana | 1 | 478 | 156 | 322 | 156/156 (100.0%) | 0 | 127 |
| europeana | 2 | 400 | 135 | 265 | 135/135 (100.0%) | 0 | 82 |
| europeana | 3 | 206 | 16 | 190 | 16/16 (100.0%) | 0 | 181 |
| europeana | 4 | 317 | 15 | 302 | 15/15 (100.0%) | 0 | 298 |
| europeana | 5 | 493 | 25 | 468 | 15/25 (60.0%) | 200 | 444 |
| internet-archive | 1 | 352 | 266 | 86 | 266/266 (100.0%) | 0 | 86 |
| internet-archive | 2 | 300 | 238 | 62 | 238/238 (100.0%) | 0 | 56 |
| internet-archive | 3 | 140 | 12 | 128 | 12/12 (100.0%) | 0 | 128 |
| internet-archive | 4 | 240 | 10 | 230 | 10/10 (100.0%) | 0 | 230 |
| internet-archive | 5 | 362 | 22 | 340 | 13/22 (59.1%) | 23 | 334 |
| nara | 1 | 478 | 205 | 273 | 79/205 (38.5%) | 2197 | 255 |
| nara | 2 | 400 | 184 | 216 | 70/184 (38.0%) | 1809 | 201 |
| nara | 3 | 206 | 11 | 195 | 3/11 (27.3%) | 84 | 195 |
| nara | 4 | 317 | 7 | 310 | 2/7 (28.6%) | 24 | 310 |
| nara | 5 | 493 | 25 | 468 | 8/25 (32.0%) | 340 | 464 |
| nasa | 1 | 12 | 12 | 0 | 12/12 (100.0%) | 0 | 0 |
| nasa | 2 | 12 | 12 | 0 | 12/12 (100.0%) | 0 | 0 |
| nasa | 3 | 12 | 6 | 6 | 6/6 (100.0%) | 0 | 6 |
| nasa | 4 | 12 | 6 | 6 | 6/6 (100.0%) | 0 | 6 |
| nasa | 5 | 12 | 6 | 6 | 6/6 (100.0%) | 0 | 6 |
| nasa-3d | 1 | 25 | 12 | 13 | 0/12 (0.0%) | 12 | 13 |
| nasa-3d | 2 | 26 | 2 | 24 | 2/2 (100.0%) | 0 | 24 |
| nasa-3d | 3 | 16 | 1 | 15 | 1/1 (100.0%) | 0 | 15 |
| openverse | 5 | 296 | 4 | 292 | 0/4 (0.0%) | 80 | 291 |
| pexels | 5 | 222 | 10 | 212 | 0/10 (0.0%) | 80 | 212 |
| pixabay | 5 | 290 | 34 | 256 | 0/34 (0.0%) | 272 | 256 |
| polyhaven | 1 | 63 | 63 | 0 | 63/63 (100.0%) | 0 | 0 |
| polyhaven | 2 | 67 | 67 | 0 | 67/67 (100.0%) | 0 | 0 |
| polyhaven | 3 | 42 | 42 | 0 | 42/42 (100.0%) | 0 | 0 |
| smithsonian | 1 | 710 | 329 | 381 | 213/329 (64.7%) | 464 | 288 |
| smithsonian | 2 | 1426 | 67 | 1359 | 67/67 (100.0%) | 0 | 1359 |
| smithsonian | 3 | 459 | 42 | 417 | 42/42 (100.0%) | 0 | 417 |
| smithsonian | 4 | 24 | 0 | 24 | 0/0 (n/a) | 0 | 24 |
| smithsonian | 5 | 24 | 0 | 24 | 0/0 (n/a) | 0 | 24 |
| smithsonian | 6 | 12 | 0 | 12 | 0/0 (n/a) | 0 | 12 |
| smithsonian | 7 | 24 | 0 | 24 | 0/0 (n/a) | 0 | 24 |
| unsplash | 5 | 111 | 5 | 106 | 0/5 (0.0%) | 100 | 106 |
| wikimedia | 1 | 482 | 4 | 478 | 1/4 (25.0%) | 41 | 478 |
| wikimedia | 2 | 404 | 0 | 404 | 0/0 (n/a) | 0 | 404 |
| wikimedia | 3 | 210 | 0 | 210 | 0/0 (n/a) | 0 | 210 |
| wikimedia | 4 | 319 | 0 | 319 | 0/0 (n/a) | 0 | 319 |
| wikimedia | 5 | 497 | 0 | 497 | 0/0 (n/a) | 0 | 497 |

## Full provider, pass, query role, and content-class yield matrix

`queryRole` is the planner’s query-stage label; `pass` is the provider pass number. Zero-hit rate uses completed requests only. A request shared across multiple allocation classes appears once in each relevant class cell, so class-row totals can exceed unique request totals. Returned counts for shared requests are similarly visible in each covered class; provider and pass rollups above count requests once.

| Provider | Pass | Query role / stage | Content class | Searches | Complete | Completed zero-hit | Exhausted | Raw returned | Pool IDs | Relevance >0 / =0 | Rights status |
|---|---:|---|---|---:|---:|---:|---:|---:|---:|---|---|
| commons-agency | 1 | archive-archive-literal-core | historical | 118 | 2 | 2/2 (100.0%) | 116 | 0 | 0 | — | — |
| commons-agency | 2 | archive-archive-literal-specific | historical | 133 | 1 | 1/1 (100.0%) | 132 | 0 | 0 | — | — |
| commons-agency | 3 | archive-archive-literal-construction | historical | 35 | 0 | 0/0 (n/a) | 35 | 0 | 0 | — | — |
| commons-agency | 4 | archive-archive-literal-action | historical | 133 | 0 | 0/0 (n/a) | 133 | 0 | 0 | — | — |
| commons-agency | 5 | archive-archive-literal-alternate-name | historical | 133 | 0 | 0/0 (n/a) | 133 | 0 | 0 | — | — |
| commons-agency | 1 | archive-archive-literal-core | maps-documents | 129 | 0 | 0/0 (n/a) | 129 | 0 | 0 | — | — |
| commons-agency | 1 | archive-subject-literal-specific | maps-documents | 120 | 0 | 0/0 (n/a) | 120 | 0 | 0 | — | — |
| commons-agency | 2 | archive-archive-literal-specific | maps-documents | 111 | 0 | 0/0 (n/a) | 111 | 0 | 0 | — | — |
| commons-agency | 2 | archive-subject-literal-construction | maps-documents | 45 | 0 | 0/0 (n/a) | 45 | 0 | 0 | — | — |
| commons-agency | 3 | archive-archive-literal-construction | maps-documents | 39 | 0 | 0/0 (n/a) | 39 | 0 | 0 | — | — |
| commons-agency | 3 | archive-subject-literal-action | maps-documents | 39 | 0 | 0/0 (n/a) | 39 | 0 | 0 | — | — |
| commons-agency | 4 | archive-archive-literal-action | maps-documents | 111 | 0 | 0/0 (n/a) | 111 | 0 | 0 | — | — |
| commons-agency | 4 | archive-subject-literal-core | maps-documents | 30 | 0 | 0/0 (n/a) | 30 | 0 | 0 | — | — |
| commons-agency | 5 | archive-archive-literal-alternate-name | maps-documents | 129 | 0 | 0/0 (n/a) | 129 | 0 | 0 | — | — |
| commons-agency | 5 | archive-subject-literal-alternate-name | maps-documents | 120 | 0 | 0/0 (n/a) | 120 | 0 | 0 | — | — |
| commons-agency | 1 | archive-archive-literal-core | modern-generic | 21 | 0 | 0/0 (n/a) | 21 | 0 | 0 | — | — |
| commons-agency | 2 | archive-archive-literal-specific | modern-generic | 21 | 0 | 0/0 (n/a) | 21 | 0 | 0 | — | — |
| commons-agency | 3 | archive-archive-literal-construction | modern-generic | 21 | 0 | 0/0 (n/a) | 21 | 0 | 0 | — | — |
| commons-agency | 5 | archive-archive-literal-alternate-name | modern-generic | 21 | 0 | 0/0 (n/a) | 21 | 0 | 0 | — | — |
| commons-agency | 1 | archive-archive-literal-core | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| commons-agency | 1 | archive-subject-literal-specific | named-landmark | 48 | 0 | 0/0 (n/a) | 48 | 0 | 0 | — | — |
| commons-agency | 2 | archive-archive-literal-specific | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| commons-agency | 2 | archive-subject-literal-construction | named-landmark | 48 | 0 | 0/0 (n/a) | 48 | 0 | 0 | — | — |
| commons-agency | 3 | archive-subject-literal-action | named-landmark | 48 | 0 | 0/0 (n/a) | 48 | 0 | 0 | — | — |
| commons-agency | 4 | archive-archive-literal-action | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| commons-agency | 4 | archive-subject-literal-core | named-landmark | 15 | 0 | 0/0 (n/a) | 15 | 0 | 0 | — | — |
| commons-agency | 5 | archive-archive-literal-alternate-name | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| commons-agency | 5 | archive-subject-literal-alternate-name | named-landmark | 48 | 0 | 0/0 (n/a) | 48 | 0 | 0 | — | — |
| commons-agency | 1 | archive-archive-literal-core | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| commons-agency | 2 | archive-archive-literal-specific | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| commons-agency | 3 | archive-archive-literal-construction | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| commons-agency | 5 | archive-archive-literal-alternate-name | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| commons-agency | 1 | archive-archive-literal-core | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| commons-agency | 2 | archive-archive-literal-specific | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| commons-agency | 3 | archive-archive-literal-construction | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| commons-agency | 4 | archive-archive-literal-action | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| commons-agency | 5 | archive-archive-literal-alternate-name | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| dpla | 1 | archive-archive-literal-core | historical | 69 | 69 | 69/69 (100.0%) | 0 | 0 | 0 | — | — |
| dpla | 2 | archive-archive-literal-specific | historical | 79 | 79 | 79/79 (100.0%) | 0 | 0 | 0 | — | — |
| dpla | 3 | archive-archive-literal-construction | historical | 23 | 0 | 0/0 (n/a) | 23 | 0 | 0 | — | — |
| dpla | 4 | archive-archive-literal-action | historical | 79 | 0 | 0/0 (n/a) | 79 | 0 | 0 | — | — |
| dpla | 5 | archive-archive-literal-alternate-name | historical | 79 | 0 | 0/0 (n/a) | 79 | 0 | 0 | — | — |
| dpla | 1 | archive-archive-literal-core | maps-documents | 86 | 86 | 86/86 (100.0%) | 0 | 0 | 0 | — | — |
| dpla | 1 | archive-subject-literal-specific | maps-documents | 80 | 28 | 28/28 (100.0%) | 52 | 0 | 0 | — | — |
| dpla | 2 | archive-archive-literal-specific | maps-documents | 74 | 74 | 74/74 (100.0%) | 0 | 0 | 0 | — | — |
| dpla | 2 | archive-subject-literal-construction | maps-documents | 30 | 8 | 8/8 (100.0%) | 22 | 0 | 0 | — | — |
| dpla | 3 | archive-archive-literal-construction | maps-documents | 26 | 0 | 0/0 (n/a) | 26 | 0 | 0 | — | — |
| dpla | 3 | archive-subject-literal-action | maps-documents | 26 | 12 | 12/12 (100.0%) | 14 | 0 | 0 | — | — |
| dpla | 4 | archive-archive-literal-action | maps-documents | 74 | 0 | 0/0 (n/a) | 74 | 0 | 0 | — | — |
| dpla | 4 | archive-subject-literal-core | maps-documents | 20 | 10 | 10/10 (100.0%) | 10 | 0 | 0 | — | — |
| dpla | 5 | archive-archive-literal-alternate-name | maps-documents | 86 | 0 | 0/0 (n/a) | 86 | 0 | 0 | — | — |
| dpla | 5 | archive-subject-literal-alternate-name | maps-documents | 80 | 28 | 28/28 (100.0%) | 52 | 0 | 0 | — | — |
| dpla | 1 | archive-archive-literal-core | modern-generic | 14 | 14 | 14/14 (100.0%) | 0 | 0 | 0 | — | — |
| dpla | 2 | archive-archive-literal-specific | modern-generic | 14 | 14 | 14/14 (100.0%) | 0 | 0 | 0 | — | — |
| dpla | 3 | archive-archive-literal-construction | modern-generic | 14 | 0 | 0/0 (n/a) | 14 | 0 | 0 | — | — |
| dpla | 5 | archive-archive-literal-alternate-name | modern-generic | 14 | 0 | 0/0 (n/a) | 14 | 0 | 0 | — | — |
| dpla | 1 | archive-archive-literal-core | named-landmark | 9 | 9 | 9/9 (100.0%) | 0 | 0 | 0 | — | — |
| dpla | 1 | archive-subject-literal-specific | named-landmark | 30 | 4 | 4/4 (100.0%) | 26 | 0 | 0 | — | — |
| dpla | 2 | archive-archive-literal-specific | named-landmark | 9 | 9 | 9/9 (100.0%) | 0 | 0 | 0 | — | — |
| dpla | 2 | archive-subject-literal-construction | named-landmark | 30 | 4 | 4/4 (100.0%) | 26 | 0 | 0 | — | — |
| dpla | 3 | archive-subject-literal-action | named-landmark | 30 | 4 | 4/4 (100.0%) | 26 | 0 | 0 | — | — |
| dpla | 4 | archive-archive-literal-action | named-landmark | 9 | 0 | 0/0 (n/a) | 9 | 0 | 0 | — | — |
| dpla | 4 | archive-subject-literal-core | named-landmark | 9 | 1 | 1/1 (100.0%) | 8 | 0 | 0 | — | — |
| dpla | 5 | archive-archive-literal-alternate-name | named-landmark | 9 | 0 | 0/0 (n/a) | 9 | 0 | 0 | — | — |
| dpla | 5 | archive-subject-literal-alternate-name | named-landmark | 30 | 4 | 4/4 (100.0%) | 26 | 0 | 0 | — | — |
| dpla | 1 | archive-archive-literal-core | people-events | 8 | 8 | 8/8 (100.0%) | 0 | 0 | 0 | — | — |
| dpla | 2 | archive-archive-literal-specific | people-events | 8 | 8 | 8/8 (100.0%) | 0 | 0 | 0 | — | — |
| dpla | 3 | archive-archive-literal-construction | people-events | 8 | 0 | 0/0 (n/a) | 8 | 0 | 0 | — | — |
| dpla | 5 | archive-archive-literal-alternate-name | people-events | 8 | 0 | 0/0 (n/a) | 8 | 0 | 0 | — | — |
| dpla | 1 | archive-archive-literal-core | scientific-space | 9 | 3 | 3/3 (100.0%) | 6 | 0 | 0 | — | — |
| dpla | 2 | archive-archive-literal-specific | scientific-space | 9 | 3 | 3/3 (100.0%) | 6 | 0 | 0 | — | — |
| dpla | 3 | archive-archive-literal-construction | scientific-space | 9 | 3 | 3/3 (100.0%) | 6 | 0 | 0 | — | — |
| dpla | 4 | archive-archive-literal-action | scientific-space | 9 | 3 | 3/3 (100.0%) | 6 | 0 | 0 | — | — |
| dpla | 5 | archive-archive-literal-alternate-name | scientific-space | 9 | 3 | 3/3 (100.0%) | 6 | 0 | 0 | — | — |
| europeana | 1 | archive-archive-literal-core | historical | 118 | 49 | 49/49 (100.0%) | 69 | 0 | 0 | — | — |
| europeana | 2 | archive-archive-literal-specific | historical | 133 | 54 | 54/54 (100.0%) | 79 | 0 | 0 | — | — |
| europeana | 3 | archive-archive-literal-construction | historical | 35 | 0 | 0/0 (n/a) | 35 | 0 | 0 | — | — |
| europeana | 4 | archive-archive-literal-action | historical | 133 | 0 | 0/0 (n/a) | 133 | 0 | 0 | — | — |
| europeana | 5 | archive-archive-literal-alternate-name | historical | 133 | 0 | 0/0 (n/a) | 133 | 0 | 0 | — | — |
| europeana | 1 | archive-archive-literal-core | maps-documents | 129 | 59 | 59/59 (100.0%) | 70 | 0 | 0 | — | — |
| europeana | 1 | archive-subject-literal-specific | maps-documents | 120 | 24 | 24/24 (100.0%) | 96 | 0 | 0 | — | — |
| europeana | 2 | archive-archive-literal-specific | maps-documents | 111 | 53 | 53/53 (100.0%) | 58 | 0 | 0 | — | — |
| europeana | 2 | archive-subject-literal-construction | maps-documents | 45 | 4 | 4/4 (100.0%) | 41 | 0 | 0 | — | — |
| europeana | 3 | archive-archive-literal-construction | maps-documents | 39 | 0 | 0/0 (n/a) | 39 | 0 | 0 | — | — |
| europeana | 3 | archive-subject-literal-action | maps-documents | 39 | 16 | 16/16 (100.0%) | 23 | 0 | 0 | — | — |
| europeana | 4 | archive-archive-literal-action | maps-documents | 111 | 0 | 0/0 (n/a) | 111 | 0 | 0 | — | — |
| europeana | 4 | archive-subject-literal-core | maps-documents | 30 | 15 | 15/15 (100.0%) | 15 | 0 | 0 | — | — |
| europeana | 5 | archive-archive-literal-alternate-name | maps-documents | 129 | 0 | 0/0 (n/a) | 129 | 0 | 0 | — | — |
| europeana | 5 | archive-subject-literal-alternate-name | maps-documents | 120 | 24 | 14/24 (58.3%) | 96 | 200 | 1 | >0 0; =0 1 | machine-recognized=1 |
| europeana | 1 | archive-archive-literal-core | modern-generic | 21 | 7 | 7/7 (100.0%) | 14 | 0 | 0 | — | — |
| europeana | 2 | archive-archive-literal-specific | modern-generic | 21 | 7 | 7/7 (100.0%) | 14 | 0 | 0 | — | — |
| europeana | 3 | archive-archive-literal-construction | modern-generic | 21 | 0 | 0/0 (n/a) | 21 | 0 | 0 | — | — |
| europeana | 5 | archive-archive-literal-alternate-name | modern-generic | 21 | 0 | 0/0 (n/a) | 21 | 0 | 0 | — | — |
| europeana | 1 | archive-archive-literal-core | named-landmark | 18 | 9 | 9/9 (100.0%) | 9 | 0 | 0 | — | — |
| europeana | 1 | archive-subject-literal-specific | named-landmark | 44 | 0 | 0/0 (n/a) | 44 | 0 | 0 | — | — |
| europeana | 2 | archive-archive-literal-specific | named-landmark | 18 | 9 | 9/9 (100.0%) | 9 | 0 | 0 | — | — |
| europeana | 2 | archive-subject-literal-construction | named-landmark | 44 | 0 | 0/0 (n/a) | 44 | 0 | 0 | — | — |
| europeana | 3 | archive-subject-literal-action | named-landmark | 44 | 0 | 0/0 (n/a) | 44 | 0 | 0 | — | — |
| europeana | 4 | archive-archive-literal-action | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| europeana | 4 | archive-subject-literal-core | named-landmark | 13 | 0 | 0/0 (n/a) | 13 | 0 | 0 | — | — |
| europeana | 5 | archive-archive-literal-alternate-name | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| europeana | 5 | archive-subject-literal-alternate-name | named-landmark | 44 | 1 | 1/1 (100.0%) | 43 | 0 | 1 | >0 0; =0 1 | machine-recognized=1 |
| europeana | 1 | archive-archive-literal-core | people-events | 16 | 8 | 8/8 (100.0%) | 8 | 0 | 0 | — | — |
| europeana | 2 | archive-archive-literal-specific | people-events | 16 | 8 | 8/8 (100.0%) | 8 | 0 | 0 | — | — |
| europeana | 3 | archive-archive-literal-construction | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| europeana | 5 | archive-archive-literal-alternate-name | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| europeana | 1 | archive-archive-literal-core | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| europeana | 2 | archive-archive-literal-specific | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| europeana | 3 | archive-archive-literal-construction | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| europeana | 4 | archive-archive-literal-action | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| europeana | 5 | archive-archive-literal-alternate-name | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| internet-archive | 1 | archive-archive-literal-core | historical | 98 | 98 | 98/98 (100.0%) | 0 | 0 | 0 | — | — |
| internet-archive | 2 | archive-archive-literal-specific | historical | 108 | 107 | 107/107 (100.0%) | 1 | 0 | 0 | — | — |
| internet-archive | 3 | archive-archive-literal-construction | historical | 24 | 0 | 0/0 (n/a) | 24 | 0 | 0 | — | — |
| internet-archive | 4 | archive-archive-literal-action | historical | 108 | 0 | 0/0 (n/a) | 108 | 0 | 0 | — | — |
| internet-archive | 5 | archive-archive-literal-alternate-name | historical | 108 | 0 | 0/0 (n/a) | 108 | 0 | 0 | — | — |
| internet-archive | 1 | archive-archive-literal-core | maps-documents | 92 | 92 | 92/92 (100.0%) | 0 | 0 | 0 | — | — |
| internet-archive | 1 | archive-subject-literal-specific | maps-documents | 80 | 28 | 28/28 (100.0%) | 52 | 0 | 0 | — | — |
| internet-archive | 2 | archive-archive-literal-specific | maps-documents | 80 | 75 | 75/75 (100.0%) | 5 | 0 | 0 | — | — |
| internet-archive | 2 | archive-subject-literal-construction | maps-documents | 30 | 8 | 8/8 (100.0%) | 22 | 0 | 0 | — | — |
| internet-archive | 3 | archive-archive-literal-construction | maps-documents | 26 | 0 | 0/0 (n/a) | 26 | 0 | 0 | — | — |
| internet-archive | 3 | archive-subject-literal-action | maps-documents | 26 | 12 | 12/12 (100.0%) | 14 | 0 | 0 | — | — |
| internet-archive | 4 | archive-archive-literal-action | maps-documents | 80 | 0 | 0/0 (n/a) | 80 | 0 | 0 | — | — |
| internet-archive | 4 | archive-subject-literal-core | maps-documents | 20 | 10 | 10/10 (100.0%) | 10 | 0 | 0 | — | — |
| internet-archive | 5 | archive-archive-literal-alternate-name | maps-documents | 92 | 0 | 0/0 (n/a) | 92 | 0 | 0 | — | — |
| internet-archive | 5 | archive-subject-literal-alternate-name | maps-documents | 80 | 22 | 13/22 (59.1%) | 58 | 23 | 5 | >0 5; =0 0 | machine-recognized=5 |
| internet-archive | 1 | archive-archive-literal-core | modern-generic | 14 | 14 | 14/14 (100.0%) | 0 | 0 | 0 | — | — |
| internet-archive | 2 | archive-archive-literal-specific | modern-generic | 14 | 14 | 14/14 (100.0%) | 0 | 0 | 0 | — | — |
| internet-archive | 3 | archive-archive-literal-construction | modern-generic | 14 | 0 | 0/0 (n/a) | 14 | 0 | 0 | — | — |
| internet-archive | 5 | archive-archive-literal-alternate-name | modern-generic | 14 | 0 | 0/0 (n/a) | 14 | 0 | 0 | — | — |
| internet-archive | 1 | archive-archive-literal-core | named-landmark | 18 | 18 | 18/18 (100.0%) | 0 | 0 | 0 | — | — |
| internet-archive | 1 | archive-subject-literal-specific | named-landmark | 28 | 0 | 0/0 (n/a) | 28 | 0 | 0 | — | — |
| internet-archive | 2 | archive-archive-literal-specific | named-landmark | 18 | 18 | 18/18 (100.0%) | 0 | 0 | 0 | — | — |
| internet-archive | 2 | archive-subject-literal-construction | named-landmark | 28 | 0 | 0/0 (n/a) | 28 | 0 | 0 | — | — |
| internet-archive | 3 | archive-subject-literal-action | named-landmark | 28 | 0 | 0/0 (n/a) | 28 | 0 | 0 | — | — |
| internet-archive | 4 | archive-archive-literal-action | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| internet-archive | 4 | archive-subject-literal-core | named-landmark | 8 | 0 | 0/0 (n/a) | 8 | 0 | 0 | — | — |
| internet-archive | 5 | archive-archive-literal-alternate-name | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| internet-archive | 5 | archive-subject-literal-alternate-name | named-landmark | 28 | 0 | 0/0 (n/a) | 28 | 0 | 3 | >0 3; =0 0 | machine-recognized=3 |
| internet-archive | 1 | archive-archive-literal-core | people-events | 16 | 16 | 16/16 (100.0%) | 0 | 0 | 0 | — | — |
| internet-archive | 2 | archive-archive-literal-specific | people-events | 16 | 16 | 16/16 (100.0%) | 0 | 0 | 0 | — | — |
| internet-archive | 3 | archive-archive-literal-construction | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| internet-archive | 5 | archive-archive-literal-alternate-name | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| internet-archive | 1 | archive-archive-literal-core | scientific-space | 6 | 0 | 0/0 (n/a) | 6 | 0 | 0 | — | — |
| internet-archive | 2 | archive-archive-literal-specific | scientific-space | 6 | 0 | 0/0 (n/a) | 6 | 0 | 0 | — | — |
| internet-archive | 3 | archive-archive-literal-construction | scientific-space | 6 | 0 | 0/0 (n/a) | 6 | 0 | 0 | — | — |
| internet-archive | 4 | archive-archive-literal-action | scientific-space | 6 | 0 | 0/0 (n/a) | 6 | 0 | 0 | — | — |
| internet-archive | 5 | archive-archive-literal-alternate-name | scientific-space | 6 | 0 | 0/0 (n/a) | 6 | 0 | 0 | — | — |
| nara | 1 | archive-archive-literal-core | historical | 118 | 75 | 27/75 (36.0%) | 43 | 871 | 85 | >0 13; =0 72 | machine-recognized=85 |
| nara | 2 | archive-archive-literal-specific | historical | 133 | 78 | 31/78 (39.7%) | 55 | 675 | 56 | >0 5; =0 51 | machine-recognized=56 |
| nara | 3 | archive-archive-literal-construction | historical | 35 | 0 | 0/0 (n/a) | 35 | 0 | 0 | — | — |
| nara | 4 | archive-archive-literal-action | historical | 133 | 0 | 0/0 (n/a) | 133 | 0 | 0 | — | — |
| nara | 5 | archive-archive-literal-alternate-name | historical | 133 | 0 | 0/0 (n/a) | 133 | 0 | 0 | — | — |
| nara | 1 | archive-archive-literal-core | maps-documents | 129 | 74 | 33/74 (44.6%) | 55 | 662 | 85 | >0 13; =0 72 | machine-recognized=85 |
| nara | 1 | archive-subject-literal-specific | maps-documents | 120 | 25 | 8/25 (32.0%) | 95 | 264 | 23 | >0 23; =0 0 | machine-recognized=23 |
| nara | 2 | archive-archive-literal-specific | maps-documents | 111 | 61 | 22/61 (36.1%) | 50 | 574 | 71 | >0 10; =0 61 | machine-recognized=71 |
| nara | 2 | archive-subject-literal-construction | maps-documents | 45 | 12 | 4/12 (33.3%) | 33 | 160 | 0 | — | — |
| nara | 3 | archive-archive-literal-construction | maps-documents | 39 | 0 | 0/0 (n/a) | 39 | 0 | 0 | — | — |
| nara | 3 | archive-subject-literal-action | maps-documents | 39 | 9 | 3/9 (33.3%) | 30 | 44 | 3 | >0 3; =0 0 | machine-recognized=3 |
| nara | 4 | archive-archive-literal-action | maps-documents | 111 | 0 | 0/0 (n/a) | 111 | 0 | 0 | — | — |
| nara | 4 | archive-subject-literal-core | maps-documents | 30 | 6 | 2/6 (33.3%) | 24 | 4 | 0 | — | — |
| nara | 5 | archive-archive-literal-alternate-name | maps-documents | 129 | 0 | 0/0 (n/a) | 129 | 0 | 0 | — | — |
| nara | 5 | archive-subject-literal-alternate-name | maps-documents | 120 | 24 | 8/24 (33.3%) | 96 | 320 | 35 | >0 34; =0 1 | machine-recognized=35 |
| nara | 1 | archive-archive-literal-core | modern-generic | 21 | 14 | 4/14 (28.6%) | 7 | 200 | 31 | >0 13; =0 18 | machine-recognized=31 |
| nara | 2 | archive-archive-literal-specific | modern-generic | 21 | 15 | 5/15 (33.3%) | 6 | 200 | 10 | >0 1; =0 9 | machine-recognized=10 |
| nara | 3 | archive-archive-literal-construction | modern-generic | 21 | 0 | 0/0 (n/a) | 21 | 0 | 0 | — | — |
| nara | 5 | archive-archive-literal-alternate-name | modern-generic | 21 | 0 | 0/0 (n/a) | 21 | 0 | 0 | — | — |
| nara | 1 | archive-archive-literal-core | named-landmark | 18 | 6 | 3/6 (50.0%) | 12 | 60 | 39 | >0 3; =0 36 | machine-recognized=39 |
| nara | 1 | archive-subject-literal-specific | named-landmark | 44 | 2 | 0/2 (0.0%) | 42 | 40 | 2 | >0 2; =0 0 | machine-recognized=2 |
| nara | 2 | archive-archive-literal-specific | named-landmark | 18 | 6 | 3/6 (50.0%) | 12 | 60 | 37 | >0 3; =0 34 | machine-recognized=37 |
| nara | 2 | archive-subject-literal-construction | named-landmark | 44 | 2 | 0/2 (0.0%) | 42 | 40 | 5 | >0 5; =0 0 | machine-recognized=5 |
| nara | 3 | archive-subject-literal-action | named-landmark | 44 | 2 | 0/2 (0.0%) | 42 | 40 | 1 | >0 0; =0 1 | machine-recognized=1 |
| nara | 4 | archive-archive-literal-action | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| nara | 4 | archive-subject-literal-core | named-landmark | 13 | 1 | 0/1 (0.0%) | 12 | 20 | 2 | >0 0; =0 2 | machine-recognized=2 |
| nara | 5 | archive-archive-literal-alternate-name | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| nara | 5 | archive-subject-literal-alternate-name | named-landmark | 44 | 1 | 0/1 (0.0%) | 43 | 20 | 8 | >0 1; =0 7 | machine-recognized=8 |
| nara | 1 | archive-archive-literal-core | people-events | 16 | 9 | 4/9 (44.4%) | 7 | 100 | 40 | >0 12; =0 28 | machine-recognized=40 |
| nara | 2 | archive-archive-literal-specific | people-events | 16 | 10 | 5/10 (50.0%) | 6 | 100 | 18 | >0 3; =0 15 | machine-recognized=18 |
| nara | 3 | archive-archive-literal-construction | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| nara | 5 | archive-archive-literal-alternate-name | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| nara | 1 | archive-archive-literal-core | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 30 | >0 12; =0 18 | machine-recognized=30 |
| nara | 2 | archive-archive-literal-specific | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 8 | >0 1; =0 7 | machine-recognized=8 |
| nara | 3 | archive-archive-literal-construction | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| nara | 4 | archive-archive-literal-action | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| nara | 5 | archive-archive-literal-alternate-name | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| nasa | 1 | archive-archive-literal-core | scientific-space | 12 | 12 | 12/12 (100.0%) | 0 | 0 | 0 | — | — |
| nasa | 2 | archive-archive-literal-specific | scientific-space | 12 | 12 | 12/12 (100.0%) | 0 | 0 | 0 | — | — |
| nasa | 3 | archive-archive-literal-construction | scientific-space | 12 | 6 | 6/6 (100.0%) | 6 | 0 | 0 | — | — |
| nasa | 4 | archive-archive-literal-action | scientific-space | 12 | 6 | 6/6 (100.0%) | 6 | 0 | 0 | — | — |
| nasa | 5 | archive-archive-literal-alternate-name | scientific-space | 12 | 6 | 6/6 (100.0%) | 6 | 0 | 0 | — | — |
| nasa-3d | 1 | literal-subject | historical | 3 | 0 | 0/0 (n/a) | 3 | 0 | 1 | >0 1; =0 0 | machine-recognized=1 |
| nasa-3d | 2 | visible-action | historical | 4 | 0 | 0/0 (n/a) | 4 | 0 | 0 | — | — |
| nasa-3d | 3 | contextual-substitute | historical | 4 | 0 | 0/0 (n/a) | 4 | 0 | 0 | — | — |
| nasa-3d | 1 | literal-subject | maps-documents | 4 | 0 | 0/0 (n/a) | 4 | 0 | 1 | >0 1; =0 0 | machine-recognized=1 |
| nasa-3d | 2 | visible-action | maps-documents | 4 | 0 | 0/0 (n/a) | 4 | 0 | 0 | — | — |
| nasa-3d | 1 | literal-subject | named-landmark | 2 | 0 | 0/0 (n/a) | 2 | 0 | 1 | >0 1; =0 0 | machine-recognized=1 |
| nasa-3d | 2 | visible-action | named-landmark | 4 | 0 | 0/0 (n/a) | 4 | 0 | 0 | — | — |
| nasa-3d | 3 | contextual-substitute | named-landmark | 4 | 0 | 0/0 (n/a) | 4 | 0 | 0 | — | — |
| nasa-3d | 1 | literal-subject | people-events | 4 | 0 | 0/0 (n/a) | 4 | 0 | 1 | >0 1; =0 0 | machine-recognized=1 |
| nasa-3d | 2 | visible-action | people-events | 2 | 0 | 0/0 (n/a) | 2 | 0 | 0 | — | — |
| nasa-3d | 3 | contextual-substitute | people-events | 2 | 0 | 0/0 (n/a) | 2 | 0 | 0 | — | — |
| nasa-3d | 1 | literal-subject | scientific-space | 12 | 12 | 0/12 (0.0%) | 0 | 12 | 1 | >0 1; =0 0 | machine-recognized=1 |
| nasa-3d | 2 | visible-action | scientific-space | 12 | 2 | 2/2 (100.0%) | 10 | 0 | 0 | — | — |
| nasa-3d | 3 | contextual-substitute | scientific-space | 6 | 1 | 1/1 (100.0%) | 5 | 0 | 0 | — | — |
| openverse | 5 | narrative-stock-image-context | historical | 67 | 0 | 0/0 (n/a) | 67 | 0 | 0 | — | — |
| openverse | 5 | evidence-stock-context | maps-documents | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| openverse | 5 | narrative-stock-image-context | maps-documents | 171 | 1 | 0/1 (0.0%) | 170 | 20 | 1 | >0 1; =0 0 | machine-recognized=1 |
| openverse | 5 | narrative-stock-image-context | modern-generic | 24 | 0 | 0/0 (n/a) | 24 | 0 | 0 | — | — |
| openverse | 5 | narrative-stock-image-context | named-landmark | 27 | 4 | 0/4 (0.0%) | 23 | 80 | 1 | >0 1; =0 0 | machine-recognized=1 |
| openverse | 5 | narrative-stock-image-context | people-events | 6 | 0 | 0/0 (n/a) | 6 | 0 | 0 | — | — |
| openverse | 5 | narrative-stock-image-context | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| pexels | 5 | narrative-stock-context | historical | 26 | 0 | 0/0 (n/a) | 26 | 0 | 0 | — | — |
| pexels | 5 | narrative-stock-image-context | historical | 26 | 0 | 0/0 (n/a) | 26 | 0 | 0 | — | — |
| pexels | 5 | narrative-stock-context | maps-documents | 59 | 1 | 0/1 (0.0%) | 58 | 8 | 2 | >0 2; =0 0 | review-required=2 |
| pexels | 5 | narrative-stock-image-context | maps-documents | 59 | 1 | 0/1 (0.0%) | 58 | 8 | 4 | >0 4; =0 0 | review-required=4 |
| pexels | 5 | narrative-stock-context | modern-generic | 8 | 0 | 0/0 (n/a) | 8 | 0 | 0 | — | — |
| pexels | 5 | narrative-stock-image-context | modern-generic | 8 | 0 | 0/0 (n/a) | 8 | 0 | 0 | — | — |
| pexels | 5 | narrative-stock-context | named-landmark | 21 | 5 | 0/5 (0.0%) | 16 | 40 | 5 | >0 5; =0 0 | review-required=5 |
| pexels | 5 | narrative-stock-image-context | named-landmark | 21 | 5 | 0/5 (0.0%) | 16 | 40 | 8 | >0 8; =0 0 | review-required=8 |
| pexels | 5 | narrative-stock-context | people-events | 4 | 0 | 0/0 (n/a) | 4 | 0 | 0 | — | — |
| pexels | 5 | narrative-stock-image-context | people-events | 4 | 0 | 0/0 (n/a) | 4 | 0 | 0 | — | — |
| pexels | 5 | narrative-stock-context | scientific-space | 8 | 0 | 0/0 (n/a) | 8 | 0 | 0 | — | — |
| pexels | 5 | narrative-stock-image-context | scientific-space | 8 | 0 | 0/0 (n/a) | 8 | 0 | 0 | — | — |
| pixabay | 5 | narrative-stock-context | historical | 31 | 0 | 0/0 (n/a) | 31 | 0 | 0 | — | — |
| pixabay | 5 | narrative-stock-image-context | historical | 31 | 0 | 0/0 (n/a) | 31 | 0 | 0 | — | — |
| pixabay | 5 | evidence-stock-context | maps-documents | 4 | 0 | 0/0 (n/a) | 4 | 0 | 0 | — | — |
| pixabay | 5 | narrative-stock-context | maps-documents | 67 | 1 | 0/1 (0.0%) | 66 | 8 | 8 | >0 8; =0 0 | review-required=8 |
| pixabay | 5 | narrative-stock-image-context | maps-documents | 67 | 1 | 0/1 (0.0%) | 66 | 8 | 7 | >0 7; =0 0 | review-required=7 |
| pixabay | 5 | narrative-stock-context | modern-generic | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| pixabay | 5 | narrative-stock-image-context | modern-generic | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| pixabay | 5 | narrative-stock-context | named-landmark | 21 | 5 | 0/5 (0.0%) | 16 | 40 | 14 | >0 14; =0 0 | review-required=14 |
| pixabay | 5 | narrative-stock-image-context | named-landmark | 21 | 5 | 0/5 (0.0%) | 16 | 40 | 15 | >0 15; =0 0 | review-required=15 |
| pixabay | 5 | narrative-stock-context | people-events | 5 | 0 | 0/0 (n/a) | 5 | 0 | 0 | — | — |
| pixabay | 5 | narrative-stock-image-context | people-events | 5 | 0 | 0/0 (n/a) | 5 | 0 | 0 | — | — |
| pixabay | 5 | narrative-stock-context | scientific-space | 24 | 12 | 0/12 (0.0%) | 12 | 96 | 16 | >0 16; =0 0 | review-required=16 |
| pixabay | 5 | narrative-stock-image-context | scientific-space | 24 | 12 | 0/12 (0.0%) | 12 | 96 | 10 | >0 10; =0 0 | review-required=10 |
| polyhaven | 1 | literal-subject | historical | 9 | 9 | 9/9 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 2 | visible-action | historical | 13 | 13 | 13/13 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 3 | contextual-substitute | historical | 13 | 13 | 13/13 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 1 | literal-subject | maps-documents | 21 | 21 | 21/21 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 2 | visible-action | maps-documents | 24 | 24 | 24/24 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 3 | contextual-substitute | maps-documents | 5 | 5 | 5/5 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 1 | literal-subject | named-landmark | 5 | 5 | 5/5 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 2 | visible-action | named-landmark | 10 | 10 | 10/10 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 3 | contextual-substitute | named-landmark | 10 | 10 | 10/10 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 1 | literal-subject | people-events | 16 | 16 | 16/16 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 2 | visible-action | people-events | 8 | 8 | 8/8 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 3 | contextual-substitute | people-events | 8 | 8 | 8/8 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 1 | literal-subject | scientific-space | 12 | 12 | 12/12 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 2 | visible-action | scientific-space | 12 | 12 | 12/12 (100.0%) | 0 | 0 | 0 | — | — |
| polyhaven | 3 | contextual-substitute | scientific-space | 6 | 6 | 6/6 (100.0%) | 0 | 0 | 0 | — | — |
| smithsonian | 1 | literal-subject | historical | 256 | 171 | 91/171 (53.2%) | 85 | 282 | 22 | >0 22; =0 0 | machine-recognized=22 |
| smithsonian | 2 | visible-action | historical | 437 | 13 | 13/13 (100.0%) | 424 | 0 | 0 | — | — |
| smithsonian | 3 | contextual-substitute | historical | 111 | 13 | 13/13 (100.0%) | 98 | 0 | 0 | — | — |
| smithsonian | 1 | literal-subject | maps-documents | 295 | 60 | 33/60 (55.0%) | 235 | 119 | 27 | >0 22; =0 5 | machine-recognized=27 |
| smithsonian | 2 | named-entity | maps-documents | 24 | 0 | 0/0 (n/a) | 24 | 0 | 0 | — | — |
| smithsonian | 2 | visible-action | maps-documents | 639 | 24 | 24/24 (100.0%) | 615 | 0 | 0 | — | — |
| smithsonian | 3 | contextual-substitute | maps-documents | 186 | 5 | 5/5 (100.0%) | 181 | 0 | 0 | — | — |
| smithsonian | 3 | date-era | maps-documents | 72 | 0 | 0/0 (n/a) | 72 | 0 | 0 | — | — |
| smithsonian | 4 | location | maps-documents | 24 | 0 | 0/0 (n/a) | 24 | 0 | 0 | — | — |
| smithsonian | 5 | primary-source-artifact | maps-documents | 24 | 0 | 0/0 (n/a) | 24 | 0 | 0 | — | — |
| smithsonian | 6 | archival-audiovisual | maps-documents | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| smithsonian | 7 | contextual-substitute | maps-documents | 24 | 0 | 0/0 (n/a) | 24 | 0 | 0 | — | — |
| smithsonian | 1 | literal-subject | modern-generic | 7 | 0 | 0/0 (n/a) | 7 | 0 | 22 | >0 22; =0 0 | machine-recognized=22 |
| smithsonian | 2 | visible-action | modern-generic | 28 | 0 | 0/0 (n/a) | 28 | 0 | 0 | — | — |
| smithsonian | 3 | contextual-substitute | modern-generic | 7 | 0 | 0/0 (n/a) | 7 | 0 | 0 | — | — |
| smithsonian | 1 | literal-subject | named-landmark | 50 | 14 | 5/14 (35.7%) | 36 | 63 | 14 | >0 9; =0 5 | machine-recognized=14 |
| smithsonian | 2 | visible-action | named-landmark | 212 | 10 | 10/10 (100.0%) | 202 | 0 | 0 | — | — |
| smithsonian | 3 | contextual-substitute | named-landmark | 58 | 10 | 10/10 (100.0%) | 48 | 0 | 0 | — | — |
| smithsonian | 1 | literal-subject | people-events | 72 | 72 | 72/72 (100.0%) | 0 | 0 | 22 | >0 22; =0 0 | machine-recognized=22 |
| smithsonian | 2 | visible-action | people-events | 56 | 8 | 8/8 (100.0%) | 48 | 0 | 0 | — | — |
| smithsonian | 3 | contextual-substitute | people-events | 16 | 8 | 8/8 (100.0%) | 8 | 0 | 0 | — | — |
| smithsonian | 1 | literal-subject | scientific-space | 30 | 12 | 12/12 (100.0%) | 18 | 0 | 16 | >0 16; =0 0 | machine-recognized=16 |
| smithsonian | 2 | visible-action | scientific-space | 30 | 12 | 12/12 (100.0%) | 18 | 0 | 0 | — | — |
| smithsonian | 3 | contextual-substitute | scientific-space | 9 | 6 | 6/6 (100.0%) | 3 | 0 | 0 | — | — |
| unsplash | 5 | narrative-stock-image-context | historical | 26 | 0 | 0/0 (n/a) | 26 | 0 | 0 | — | — |
| unsplash | 5 | narrative-stock-image-context | maps-documents | 59 | 1 | 0/1 (0.0%) | 58 | 20 | 5 | >0 5; =0 0 | machine-recognized=5 |
| unsplash | 5 | narrative-stock-image-context | modern-generic | 8 | 0 | 0/0 (n/a) | 8 | 0 | 0 | — | — |
| unsplash | 5 | narrative-stock-image-context | named-landmark | 21 | 5 | 0/5 (0.0%) | 16 | 100 | 11 | >0 11; =0 0 | machine-recognized=11 |
| unsplash | 5 | narrative-stock-image-context | people-events | 4 | 0 | 0/0 (n/a) | 4 | 0 | 0 | — | — |
| unsplash | 5 | narrative-stock-image-context | scientific-space | 8 | 0 | 0/0 (n/a) | 8 | 0 | 0 | — | — |
| wikimedia | 1 | archive-archive-literal-core | historical | 118 | 3 | 1/3 (33.3%) | 115 | 30 | 17 | >0 17; =0 0 | machine-recognized=17 |
| wikimedia | 2 | archive-archive-literal-specific | historical | 133 | 0 | 0/0 (n/a) | 133 | 0 | 0 | — | — |
| wikimedia | 3 | archive-archive-literal-construction | historical | 35 | 0 | 0/0 (n/a) | 35 | 0 | 0 | — | — |
| wikimedia | 4 | archive-archive-literal-action | historical | 133 | 0 | 0/0 (n/a) | 133 | 0 | 0 | — | — |
| wikimedia | 5 | archive-archive-literal-alternate-name | historical | 133 | 0 | 0/0 (n/a) | 133 | 0 | 0 | — | — |
| wikimedia | 1 | archive-archive-literal-core | maps-documents | 129 | 1 | 0/1 (0.0%) | 128 | 11 | 17 | >0 17; =0 0 | machine-recognized=17 |
| wikimedia | 1 | archive-subject-literal-specific | maps-documents | 120 | 0 | 0/0 (n/a) | 120 | 0 | 0 | — | — |
| wikimedia | 2 | archive-archive-literal-specific | maps-documents | 111 | 0 | 0/0 (n/a) | 111 | 0 | 0 | — | — |
| wikimedia | 2 | archive-subject-literal-construction | maps-documents | 45 | 0 | 0/0 (n/a) | 45 | 0 | 0 | — | — |
| wikimedia | 3 | archive-archive-literal-construction | maps-documents | 39 | 0 | 0/0 (n/a) | 39 | 0 | 0 | — | — |
| wikimedia | 3 | archive-subject-literal-action | maps-documents | 39 | 0 | 0/0 (n/a) | 39 | 0 | 0 | — | — |
| wikimedia | 4 | archive-archive-literal-action | maps-documents | 111 | 0 | 0/0 (n/a) | 111 | 0 | 0 | — | — |
| wikimedia | 4 | archive-subject-literal-core | maps-documents | 30 | 0 | 0/0 (n/a) | 30 | 0 | 0 | — | — |
| wikimedia | 5 | archive-archive-literal-alternate-name | maps-documents | 129 | 0 | 0/0 (n/a) | 129 | 0 | 0 | — | — |
| wikimedia | 5 | archive-subject-literal-alternate-name | maps-documents | 120 | 0 | 0/0 (n/a) | 120 | 0 | 0 | — | — |
| wikimedia | 1 | archive-archive-literal-core | modern-generic | 21 | 0 | 0/0 (n/a) | 21 | 0 | 17 | >0 17; =0 0 | machine-recognized=17 |
| wikimedia | 2 | archive-archive-literal-specific | modern-generic | 21 | 0 | 0/0 (n/a) | 21 | 0 | 0 | — | — |
| wikimedia | 3 | archive-archive-literal-construction | modern-generic | 21 | 0 | 0/0 (n/a) | 21 | 0 | 0 | — | — |
| wikimedia | 5 | archive-archive-literal-alternate-name | modern-generic | 21 | 0 | 0/0 (n/a) | 21 | 0 | 0 | — | — |
| wikimedia | 1 | archive-archive-literal-core | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| wikimedia | 1 | archive-subject-literal-specific | named-landmark | 48 | 0 | 0/0 (n/a) | 48 | 0 | 0 | — | — |
| wikimedia | 2 | archive-archive-literal-specific | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| wikimedia | 2 | archive-subject-literal-construction | named-landmark | 48 | 0 | 0/0 (n/a) | 48 | 0 | 0 | — | — |
| wikimedia | 3 | archive-subject-literal-action | named-landmark | 48 | 0 | 0/0 (n/a) | 48 | 0 | 0 | — | — |
| wikimedia | 4 | archive-archive-literal-action | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| wikimedia | 4 | archive-subject-literal-core | named-landmark | 15 | 0 | 0/0 (n/a) | 15 | 0 | 0 | — | — |
| wikimedia | 5 | archive-archive-literal-alternate-name | named-landmark | 18 | 0 | 0/0 (n/a) | 18 | 0 | 0 | — | — |
| wikimedia | 5 | archive-subject-literal-alternate-name | named-landmark | 48 | 0 | 0/0 (n/a) | 48 | 0 | 0 | — | — |
| wikimedia | 1 | archive-archive-literal-core | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| wikimedia | 2 | archive-archive-literal-specific | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| wikimedia | 3 | archive-archive-literal-construction | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| wikimedia | 5 | archive-archive-literal-alternate-name | people-events | 16 | 0 | 0/0 (n/a) | 16 | 0 | 0 | — | — |
| wikimedia | 1 | archive-archive-literal-core | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| wikimedia | 2 | archive-archive-literal-specific | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| wikimedia | 3 | archive-archive-literal-construction | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| wikimedia | 4 | archive-archive-literal-action | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |
| wikimedia | 5 | archive-archive-literal-alternate-name | scientific-space | 12 | 0 | 0/0 (n/a) | 12 | 0 | 0 | — | — |


## Candidate survivors by provider, pass, query role, and content class

The S12 assembler ranks candidates by relevance and applies `poolSearchTiering.maxCandidatesPerSlot=80`; it does not apply a final rights approval or a hard relevance floor. “Pool IDs” below are unique candidate IDs within this provider/pass/role/class cell; a candidate can appear in more than one stage cell. Score-zero candidates remain in the capped pool. `machine-recognized` is evidence state, not final rights clearance.

| Provider | Pass | Query role / stage | Content class | Pool IDs | Score > 0 | Score = 0 | Usable status | Rights status counts |
|---|---:|---|---|---:|---:|---:|---:|---|
| europeana | 5 | archive-subject-literal-alternate-name | maps-documents | 1 | 0 | 1 | 0 | machine-recognized=1 |
| europeana | 5 | archive-subject-literal-alternate-name | named-landmark | 1 | 0 | 1 | 0 | machine-recognized=1 |
| internet-archive | 5 | archive-subject-literal-alternate-name | maps-documents | 5 | 5 | 0 | 0 | machine-recognized=5 |
| internet-archive | 5 | archive-subject-literal-alternate-name | named-landmark | 3 | 3 | 0 | 0 | machine-recognized=3 |
| nara | 1 | archive-archive-literal-core | historical | 85 | 13 | 72 | 0 | machine-recognized=85 |
| nara | 2 | archive-archive-literal-specific | historical | 56 | 5 | 51 | 0 | machine-recognized=56 |
| nara | 1 | archive-archive-literal-core | maps-documents | 85 | 13 | 72 | 0 | machine-recognized=85 |
| nara | 1 | archive-subject-literal-specific | maps-documents | 23 | 23 | 0 | 0 | machine-recognized=23 |
| nara | 2 | archive-archive-literal-specific | maps-documents | 71 | 10 | 61 | 0 | machine-recognized=71 |
| nara | 3 | archive-subject-literal-action | maps-documents | 3 | 3 | 0 | 0 | machine-recognized=3 |
| nara | 5 | archive-subject-literal-alternate-name | maps-documents | 35 | 34 | 1 | 0 | machine-recognized=35 |
| nara | 1 | archive-archive-literal-core | modern-generic | 31 | 13 | 18 | 0 | machine-recognized=31 |
| nara | 2 | archive-archive-literal-specific | modern-generic | 10 | 1 | 9 | 0 | machine-recognized=10 |
| nara | 1 | archive-archive-literal-core | named-landmark | 39 | 3 | 36 | 0 | machine-recognized=39 |
| nara | 1 | archive-subject-literal-specific | named-landmark | 2 | 2 | 0 | 0 | machine-recognized=2 |
| nara | 2 | archive-archive-literal-specific | named-landmark | 37 | 3 | 34 | 0 | machine-recognized=37 |
| nara | 2 | archive-subject-literal-construction | named-landmark | 5 | 5 | 0 | 0 | machine-recognized=5 |
| nara | 3 | archive-subject-literal-action | named-landmark | 1 | 0 | 1 | 0 | machine-recognized=1 |
| nara | 4 | archive-subject-literal-core | named-landmark | 2 | 0 | 2 | 0 | machine-recognized=2 |
| nara | 5 | archive-subject-literal-alternate-name | named-landmark | 8 | 1 | 7 | 0 | machine-recognized=8 |
| nara | 1 | archive-archive-literal-core | people-events | 40 | 12 | 28 | 0 | machine-recognized=40 |
| nara | 2 | archive-archive-literal-specific | people-events | 18 | 3 | 15 | 0 | machine-recognized=18 |
| nara | 1 | archive-archive-literal-core | scientific-space | 30 | 12 | 18 | 0 | machine-recognized=30 |
| nara | 2 | archive-archive-literal-specific | scientific-space | 8 | 1 | 7 | 0 | machine-recognized=8 |
| nasa-3d | 1 | literal-subject | historical | 1 | 1 | 0 | 0 | machine-recognized=1 |
| nasa-3d | 1 | literal-subject | maps-documents | 1 | 1 | 0 | 0 | machine-recognized=1 |
| nasa-3d | 1 | literal-subject | named-landmark | 1 | 1 | 0 | 0 | machine-recognized=1 |
| nasa-3d | 1 | literal-subject | people-events | 1 | 1 | 0 | 0 | machine-recognized=1 |
| nasa-3d | 1 | literal-subject | scientific-space | 1 | 1 | 0 | 0 | machine-recognized=1 |
| openverse | 5 | narrative-stock-image-context | maps-documents | 1 | 1 | 0 | 0 | machine-recognized=1 |
| openverse | 5 | narrative-stock-image-context | named-landmark | 1 | 1 | 0 | 0 | machine-recognized=1 |
| pexels | 5 | narrative-stock-context | maps-documents | 2 | 2 | 0 | 0 | review-required=2 |
| pexels | 5 | narrative-stock-image-context | maps-documents | 4 | 4 | 0 | 0 | review-required=4 |
| pexels | 5 | narrative-stock-context | named-landmark | 5 | 5 | 0 | 0 | review-required=5 |
| pexels | 5 | narrative-stock-image-context | named-landmark | 8 | 8 | 0 | 0 | review-required=8 |
| pixabay | 5 | narrative-stock-context | maps-documents | 8 | 8 | 0 | 0 | review-required=8 |
| pixabay | 5 | narrative-stock-image-context | maps-documents | 7 | 7 | 0 | 0 | review-required=7 |
| pixabay | 5 | narrative-stock-context | named-landmark | 14 | 14 | 0 | 0 | review-required=14 |
| pixabay | 5 | narrative-stock-image-context | named-landmark | 15 | 15 | 0 | 0 | review-required=15 |
| pixabay | 5 | narrative-stock-context | scientific-space | 16 | 16 | 0 | 0 | review-required=16 |
| pixabay | 5 | narrative-stock-image-context | scientific-space | 10 | 10 | 0 | 0 | review-required=10 |
| smithsonian | 1 | literal-subject | historical | 22 | 22 | 0 | 0 | machine-recognized=22 |
| smithsonian | 1 | literal-subject | maps-documents | 27 | 22 | 5 | 0 | machine-recognized=27 |
| smithsonian | 1 | literal-subject | modern-generic | 22 | 22 | 0 | 0 | machine-recognized=22 |
| smithsonian | 1 | literal-subject | named-landmark | 14 | 9 | 5 | 0 | machine-recognized=14 |
| smithsonian | 1 | literal-subject | people-events | 22 | 22 | 0 | 0 | machine-recognized=22 |
| smithsonian | 1 | literal-subject | scientific-space | 16 | 16 | 0 | 0 | machine-recognized=16 |
| unsplash | 5 | narrative-stock-image-context | maps-documents | 5 | 5 | 0 | 0 | machine-recognized=5 |
| unsplash | 5 | narrative-stock-image-context | named-landmark | 11 | 11 | 0 | 0 | machine-recognized=11 |
| wikimedia | 1 | archive-archive-literal-core | historical | 17 | 17 | 0 | 0 | machine-recognized=17 |
| wikimedia | 1 | archive-archive-literal-core | maps-documents | 17 | 17 | 0 | 0 | machine-recognized=17 |
| wikimedia | 1 | archive-archive-literal-core | modern-generic | 17 | 17 | 0 | 0 | machine-recognized=17 |

Across unique IDs, the pool contains 338 with `machine-recognized` rights status and 68 with `review-required`; none is marked `usable` in the S12 artifact. Later rights and independent review gates remain necessary.

### Candidate-yield provider routes by content class

These are the current batch’s provider/pass/role combinations with at least one candidate in the S12 slot pool. The route proposal retains these combinations and overlays the archived provisional winner providers’ pass routes until a same-batch selection is available.

| Content class | Candidate-yield routes |
|---|---|
| historical | nara: 1: archive-archive-literal-core; 2: archive-archive-literal-specific<br>nasa-3d: 1: literal-subject<br>smithsonian: 1: literal-subject<br>wikimedia: 1: archive-archive-literal-core |
| maps-documents | europeana: 5: archive-subject-literal-alternate-name<br>internet-archive: 5: archive-subject-literal-alternate-name<br>nara: 1: archive-archive-literal-core; 1: archive-subject-literal-specific; 2: archive-archive-literal-specific; 3: archive-subject-literal-action; 5: archive-subject-literal-alternate-name<br>nasa-3d: 1: literal-subject<br>openverse: 5: narrative-stock-image-context<br>pexels: 5: narrative-stock-context; 5: narrative-stock-image-context<br>pixabay: 5: narrative-stock-context; 5: narrative-stock-image-context<br>smithsonian: 1: literal-subject<br>unsplash: 5: narrative-stock-image-context<br>wikimedia: 1: archive-archive-literal-core |
| modern-generic | nara: 1: archive-archive-literal-core; 2: archive-archive-literal-specific<br>smithsonian: 1: literal-subject<br>wikimedia: 1: archive-archive-literal-core |
| named-landmark | europeana: 5: archive-subject-literal-alternate-name<br>internet-archive: 5: archive-subject-literal-alternate-name<br>nara: 1: archive-archive-literal-core; 1: archive-subject-literal-specific; 2: archive-archive-literal-specific; 2: archive-subject-literal-construction; 3: archive-subject-literal-action; 4: archive-subject-literal-core; 5: archive-subject-literal-alternate-name<br>nasa-3d: 1: literal-subject<br>openverse: 5: narrative-stock-image-context<br>pexels: 5: narrative-stock-context; 5: narrative-stock-image-context<br>pixabay: 5: narrative-stock-context; 5: narrative-stock-image-context<br>smithsonian: 1: literal-subject<br>unsplash: 5: narrative-stock-image-context |
| people-events | nara: 1: archive-archive-literal-core; 2: archive-archive-literal-specific<br>nasa-3d: 1: literal-subject<br>smithsonian: 1: literal-subject |
| scientific-space | nara: 1: archive-archive-literal-core; 2: archive-archive-literal-specific<br>nasa-3d: 1: literal-subject<br>pixabay: 5: narrative-stock-context; 5: narrative-stock-image-context<br>smithsonian: 1: literal-subject |

## Archived selection evidence

The archived September 30 selection file is `INCOMPLETE`: 80 provisional selections, zero final selections. Provisional picks by provider: pexels 45; unsplash 1; pixabay 33; nara 1. Rights verdicts: pexels-license 45; unsplash-license 1; pixabay-content-license 33; public-domain 1. Only 4 selected IDs are present in the current October 2 candidate pool, and 19 selection slots do not map to current candidate item classes. Of those four overlaps, one NARA ID is on current pass 1 and three Pixabay IDs are on current pass 5; this is an overlap diagnostic, not a same-batch winner attribution.

For the provider-pass envelope, preserve NARA passes 1–5 and the stock providers’ pass 5. Those are all current passes available for the provisional winner providers. The current batch has no reliable final winner-by-pass assignment because the selection hash differs and there are zero final assignments.

## Duplicate work

Normalization is Unicode NFKC, case folding, trim, and collapse whitespace; punctuation is retained. This is an analysis key only.

| Duplicate key | Repeated groups | Excess request jobs | Excess jobs in groups spanning entities | Implied unique keys |
|---|---:|---:|---:|---:|
| provider + normalized query | 1209 | 12860 | 12747 | 1252 |
| provider + normalized query + output/search media type | 2128 | 11749 | 11741 | 2363 |

| Provider | Excess jobs by provider + query | Excess jobs with same media signature |
|---|---:|---:|
| commons-agency | 1808 | 1624 |
| dpla | 1094 | 1008 |
| europeana | 1779 | 1578 |
| internet-archive | 1279 | 1160 |
| nara | 1790 | 1606 |
| nasa | 55 | 50 |
| nasa-3d | 42 | 42 |
| openverse | 255 | 255 |
| pexels | 189 | 156 |
| pixabay | 250 | 210 |
| polyhaven | 130 | 130 |
| smithsonian | 2314 | 2256 |
| unsplash | 78 | 78 |
| wikimedia | 1797 | 1596 |

These counts are request-text opportunities. Actual dedupe must also compare provider-native endpoint, filters, operation, query kind, result limit, and other provider parameters; the published matrix does not retain all of those fields. The current builder already merges identical descriptors among slots within one coverage entity. The additional opportunity is principally repeated queries across entities and pass roles.

## Proposed configuration and request plan

Do not change quality floors, rights policy, or S18 coverage rules. Add a versioned per-content-class provider/pass route allowlist consumed by the S12 planner. Keep every provider/pass/class/role combination that produced a candidate in the current capped pool. Also retain the full current winner-provider pass envelope—NARA passes 1–5, Pexels/Pixabay/Unsplash pass 5—until a same-batch selection confirms exact winner stages. Remove provider/pass/class/role combinations with no current pool candidates only where the remaining configured sources keep the required media type and coverage path. On this batch that drops Commons Agency, DPLA, NASA Images, and Poly Haven entirely; keep other low-volume routes only for cells that produced candidates or provisional winner evidence.

For query dedupe, construct the request key from provider ID, normalized provider-native query, output/search media types, endpoint, operation, query kind, result limit, and other provider parameters. Exclude `plannerTier`, content entity, allocation IDs, pass/role labels, and response fan-out targets from request identity only when those excluded fields do not change provider semantics. Keep the key stable when tier changes. Merge `originAllocationIds` and query lineage deterministically, then recompute per-allocation relevance and rights evidence before candidate capping. Keep S12 batch-completeness validation and all later coverage/rights gates unchanged.

| Scenario | Jobs before query dedupe | Text/media keys after dedupe | Reduction from 14,112 |
|---|---:|---:|---:|
| Keep all current jobs from winner providers/passes (NARA 1–5; stock 5) | 2517 | 467 | — |
| Candidate-yield provider/pass/role/class routes plus full winner-provider passes | 3984 | 696 | 95.1% |

The proposed scenario retains all current winner-provider passes and all other provider/pass/role/class cells with pool candidates. It cuts to 3984 scheduled jobs before dedupe and 696 text/media request keys under the normalization above. The latter is a lower-bound target until full provider-native request parameters are compared.

At configured S12 concurrency (`maxGlobal=16`, NARA/Pexels/Pixabay 4/4/4, Unsplash 1; default 2), and the 30s planned-job budget, the modelled critical path is about 36 minutes. NARA is the bottleneck: 288 deduped jobs at concurrency 4 gives 36 minutes at the configured budget, or about 40 minutes using this run’s 432 NARA completions per hour. Treat 36–40 minutes as a planning estimate, not a measured rerun; keep the active one-hour cap until a current run confirms the estimate.

## Implementation decision

Proposal only. The live and selection artifacts do not share a batch identity, and the S12 request identity currently includes entity, pass, role, and query hash. Global dedupe therefore needs a real request-identity and candidate-fan-out change; a config-only edit cannot safely realize the measured savings. No engine config or source code was changed. No quality floor or coverage rule was weakened.

The W249 worktree was the only write location; no commit was created.

W249-READY-TO-SHIP: yes




