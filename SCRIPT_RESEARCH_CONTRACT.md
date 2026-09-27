# Script and research contract

This contract describes the current S06 package and evidence chain. The executable sources are build/contracts/s06_script_package.schema.json, build/tools/lib/claims_schema.mjs, build/tools/validate_script_package.mjs, build/config/domain_strategies.json, and the S06 workflow in production/EXECUTION_MAP.json.

## S06 workflow

S06 depends on the current transcript, channel profile, standards, and configured verified claim/source ledgers. The supervisor orders these distinct actions:

1. Author research/EP###/evidence_queries.json from the script, transcript, profile, and configured ledgers. Query authoring does not search the web or invent sources. Its rows have id, query, subject, evidenceIntent, preferredSourceTypes, and sourceUrls; an empty list is valid when existing verified evidence covers the factual narration.
2. Run the deterministic research:evidence producer, then the separately scoped live research step when required. Live retrieval writes candidate_ledger_delta.json; it does not directly certify a claim.
3. Deterministically merge and verify the candidate delta against the channel's configured claims and sources files. The result is evidence_research.json. Transport failures, unsupported facts, and rights gaps retain their typed causes.
4. Author the complete script package from the verified evidence and the current package schema. Bind its authoring identity and validate it before S06 passes.

The exact task routes are resolved from build/config/llm_routing.json, build/config/worker_orchestration.json, and the active order. Do not reuse a model or provider route from memory.

## Package artifacts

The S06 gate binds the current episode's script.md, narration.txt, beats.json, sources.json, pronunciations.json, authoring_manifest.json, metadata/EP###/youtube.md, standards_preflight.json, evidence_queries.json, candidate_ledger_delta.json, and evidence_research.json. The canonical beat and source schemas are in build/contracts and build/fixtures/s06_package_example. Their IDs and episode identity must agree; script:bind and script:validate are the deterministic binding and validation routes.

## Evidence in beats

- Factual statements must be supportable by current source evidence. The structured claims object is optional per beat; when present, only keys defined in claims_schema.mjs are accepted. Citation-bearing claims must resolve their sourceId to a record in sources.json. Each row in an array claim that requires citations carries its own sourceId. The parts claim also requires partsSumToWhole=true.
- Typed anchors are optional and use only the vocabulary exported by claims_schema.mjs. Unknown fields fail validation rather than silently disabling their scene meaning.
- audioMoments are optional reservations, not guaranteed media. A filled moment needs the planned source and timing evidence. A non-ambient event sound may not assert an event absent from the beat's narration or cited source; ordinary scene ambience does not make that assertion.
- Do not invent dates, numbers, quotations, attributions, causal claims, or source records. Generated imagery or dialogue is not authentic source evidence.

Write numbers as words in spoken narration. Follow the channel's approved audience and editorial profile. The user chooses the narration voice; the agent does not choose or change it.

## Pass boundary

S06 passes only when current research and source identities are bound, the complete package conforms to its schema and channel standards, and every factual claim needed by the script has support. Unresolved evidence stops the package; it is not fixed by deleting the claim's source requirement or by widening search without an authorized next frontier.
