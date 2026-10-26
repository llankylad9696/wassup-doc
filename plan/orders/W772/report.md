# W772 report — EP001 P04–P13 readiness facts

## Completion

Completed the read-only facts order on HEAD `33a306b45bc9e1880ed7da3b8969c6a6268591fb`. The offline rehearsal used a contained copy with synthetic responses, blocked network access, no real media, and no GPU. It stopped at P00 in 1,068.7 ms on an essential treatment qualification fit that is explicitly classified as pending requalification. No P04–P13 stage was executed. `p_readiness` was evaluated separately for each P04–P13 frontier; all ten report BLOCKED.

The stage table, root causes, W764 scorecard fields, release/requalification/provider classifications, and evidence paths are in `facts.md`. The P04 historic scorecard is over budget at 764,262 ms versus 600,000 ms; the saved CPU profile points to the local `runDiscoveryFrontier` path. The current P05 failure record belongs to the prior engine/schema and has no P05 receipt in the current state.

The Titanic Works checkout was read only. All rehearsal scratch copies, including the temporary narration input, were removed after the reports were saved. No engine source, channel source, provider, gate, or production state was changed. No tests were run; the requested rehearsal and readiness collectors were run.

## Protocol and usage

- Requested/returned model: `gpt-6-luna`, high effort (lane order). Actual model metadata and request/response identifiers were unavailable in this execution context.
- Authority mode: W772 facts-only lane order under the supplied standing authority.
- Protocol: rehearsal/readiness execution through `plan/orders/W772/rehearsal/run-w772.mjs`; report format: Markdown.
- Token usage: unavailable in this execution context.
- Network/provider calls: zero; rehearsal network guard blocked fetch. GPU: not used.

## Changed paths

- `plan/orders/W772/facts.md`
- `plan/orders/W772/report.md`
- `plan/orders/W772/rehearsal/` — offline report, stage/readiness logs, scorecard, source-state and gate diagnostics, and the synthetic response fixture.

No commit was made.

## Evidence hashes

SHA-256 values for the primary evidence files are recorded below; the report hash is omitted because this file contains the hash list.

| File | SHA-256 |
|---|---|
| `facts.md` | `629e772dd14de5fb95b76ef25f4ea446b466cd65e8e0266262b1734afa78e4aa` |
| `rehearsal/offline-report.json` | `0c3b7a8c9c2fbc43e3c4ba514af46ad6462842a1e9bdf7159c7b6cb0a471e63b` |
| `rehearsal/readiness-index.json` | `6cf2844db22b47147af74f88939ee310fc35890789923a9dc005f5436364a450` |
| `rehearsal/readiness-P04.json` | `627a7b58275367e203e7f2a16ff521e218b9de3fe5e5d0e9884dc2e3d52647fe` |
| `rehearsal/readiness-P05.json` | `5f914c2318d7817f1fd3f34d41b21a0445bdd394fcaaf3262539489a50dec106` |
| `rehearsal/readiness-P06.json` | `b5f048790f7330a69cd7bc0d263ca0a5f260b27b4e712b7b8a0591303c1e7758` |
| `rehearsal/readiness-P07.json` | `413c000f21cae2945cd68e34b100b6c4ef29af5bd13785db8e8f9929fa331ef9` |
| `rehearsal/readiness-P08.json` | `c48f3259c109756774a4318a3ee9ef6ce0915bfb1055147cc9701ba8c74b6d50` |
| `rehearsal/readiness-P09.json` | `c9cf1c32a25c58aff319706146213c50bd166a8bc3a5c21cd4bbf307d9ea3694` |
| `rehearsal/readiness-P10.json` | `06583d3af68542f138d7d72cb59e474c234e245df500f55de9b34bad4e46d58a` |
| `rehearsal/readiness-P11.json` | `60754e1ce1a700453d13b52c863dc0fb4bb60df888fe9ccedb8aa7bc19fd41d4` |
| `rehearsal/readiness-P12.json` | `2bf899d729d993f49bfd2755f2b42b043b85935f9f6a46e6517784548e9b3ede` |
| `rehearsal/readiness-P13.json` | `3e1d8baba34f54c6e98446a29ca187c85b97e0193fbea9b47e19898ffcba1d02` |
| `rehearsal/scorecard.json` | `06809a5e6af24fb01327f855c9275679c7409929e2b663ca2529acf4982a0620` |
| `rehearsal/stage-P00.json` | `af3d2518752a4c1b016561bf013f941b191d31e830954df3adb942383998813a` |
| `rehearsal/gate-integrity.json` | `8984310d781e4097fb0c0c58245f2af3eb5a6e5a4f48c5e8040fe7ec2e6c02df` |
| `rehearsal/source-state.json` | `06b9ce926d2181865f262e14607d12300eefa5c75daa4f1b86c396c1921dab2` |
| `rehearsal/wallclock-P04.json` | `f28916330312de43f19517deec65340a56945702d29bdc27a26c866278e56d64` |

## Blockers and next permitted action

P00 did not proceed because essential treatment fit is pending requalification. Across P04–P13, adoption still waits on release #1; the current gate manifest fails the HEAD reader; source-provider qualification is absent for P04/P06/P08, P09 audio qualification is unresolved, and P12 reviewer modalities are unqualified. P10/P11 treatment findings remain pending requalification per order. No repair was authorized in this facts-only order. The next useful step is to resolve the canonical gate-manifest mismatch, complete/adopt release #1, finish catalog requalification and required provider qualifications, then rerun the draft rehearsal.
