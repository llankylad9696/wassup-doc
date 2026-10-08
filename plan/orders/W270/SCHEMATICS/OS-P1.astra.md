# OS-P1 — common stage identity, gates and receipts
max_output_tokens: 12000; reserve at least 4200 for the final plain-Markdown lane report (the dispatch header controls report format).

Files:
build/tools/lib/p_stage_gates.mjs
build/tools/lib/p_stage_runtime.mjs
build/tools/lib/p00_context.mjs
build/tools/lib/p_recovery_resolver.mjs
build/tools/lib/p_chapter_inputs.mjs
build/schemas/RunConfigV1.schema.json
build/schemas/PipelinePolicyV1.schema.json
build/schemas/PipelineStageReceiptV1.schema.json
build/tools/test_p_stage_runtime.mjs
build/tools/test_p_gate_roundtrip.mjs

Objective: make one exact P00-P13 post/resume gate and receipt contract. This is the sole owner of p_stage_gates.mjs and p_stage_runtime.mjs.
Forbidden files: every other path, .codex packets, release pins, channel state, production evidence and plan/. No provider call, gate weakening or fabricated receipt.
Contracts: retain PipelineStageReceiptV1, ArtifactManifest, validatePxx exports, readPArtifact/writePArtifact/commitPStage/validatePStageReceipt, producer/reviewer separation, complete output census and safe paths.
Exact behavior:
- Export buildPGateContext({root,episode,jobId,runId,stageId,stageRunId,receipt,phase}) from p_stage_runtime.mjs. Load current P00 run-config, policy, capability-snapshot, retained-boundary and approved profile via loadBoundP00Context; carry identical policyHash, capabilitySnapshotHash, inputHashes and adopted engineTreeHash to every gate. Post commit, validatePStageReceipt and validatePStage call this one constructor. P00 uses its own outputs. Export assessP00Currency from p00_context.mjs; use in resolver and gate. Reject changed profile, routing/policy, release engine bytes or input hash.
- Remove P outputs from P00 input census. P03 resume must see capability snapshot. P00 readiness status is derived from actual readiness checks, never unconditional PASS.
- RunConfigV1 carries adoptedEngineTreeHash and immutable inputHashes; PipelinePolicyV1 carries audioPolicyRef and audioPolicyHash only when approved, otherwise P09 is blocked. PipelineStageReceiptV1 records the same frozen identity through inputHashes and modelCalls without an unvalidated extra field.
- validateP04/P05/P06 compare exact candidate, option, requirement, check and materialization ID sets; no skipped row. P06 validates POverlayOptionSetV1 from P3.
- validateP07/P08 compare overlay IDs/sources against P06 set and independent review output hashes; optional omissions do not enter essential terminal ledger. validateP09 reads persisted requirements and PAudioPolicyV1 hash; invokes validateAudioCuePlan with producer-identical silence/requirement inputs; only selected audition IDs required. validateP10 uses validatePChapterInputIndex on PChapterInputIndexV1 and validates each referenced PChapterInputV1 child, retainedAudio equals P02. validateP11 uses actual PChapterAuditV1 fields, complete manifest and media hashes. validateP12/P13 require verified package/final/purge evidence, never summary-only PASS.
- p_chapter_inputs.mjs exports validatePChapterInputIndex({index,children,alignmentBinding}); reject missing, duplicate, extra children and path/hash mismatch.
- classifyPFailure preserves BLOCKED, oversized-completion, invalid-structured-completion, PAUSE_CHECKPOINT and typed action; programming errors never become MISSING_FIELD. Stream or bounded-read large JSON without dropping rows.
Inputs/outputs: current artifact manifests and payloads → {ok,errors} gate and hash-bound receipt. Refuse missing, malformed, stale or foreign run data; transient failure retains exact type.
Tests: in test_p_gate_roundtrip.mjs name tests "P00 to P13 receipt resume uses identical context" (every current synthetic stage receipt remains COMPLETED_VALID), "P03 capability snapshot survives resume" (changed hash stale), "P09 producer and gate use identical cue inputs" (silence passes only approved reason), "P10 index and child census" (valid index passes, missing/extra child rejects), "P11 audit fields and P12 package are real" (old nonexistent fields and summary-only reject). In test_p_stage_runtime.mjs add "typed failure classification preserves action and eligibility" and "large artifact census is complete".
Stop: any schema field cannot be bound from a current producer, any S receipt is needed, or a gate must be loosened. Report exact conflict.
Acceptance:
node --test build/tools/test_p_stage_runtime.mjs
node --test build/tools/test_p_gate_roundtrip.mjs
node --test build/tools/test_p07_p11_pipeline.mjs
node --test build/tools/test_p12_p13_pipeline.mjs
