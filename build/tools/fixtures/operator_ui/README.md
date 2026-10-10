# Operator UI source-record fixture

`source_records.fixture.json` is a synthetic, sanitized shape bundle. It follows the checked-in
`PipelinePointerV1`, `PipelineStageReceiptV1`, and `PipelineStageResultV1` contracts and the writers
`build/tools/lib/p_stage_runtime.mjs` / `p_pre_run_result.mjs`. It contains a two-stage receipt chain,
a typed in-run refusal, and a separate pre-run refusal. It is test input only and is not production
evidence.

The capture revision records the fixed W460A dispatch base. Every episode, job, run, stage-run,
attempt, hash, output, and timestamp is synthetic. There are no copied channel records. The
`fixtureByteSha256` field is SHA-256 of the UTF-8 bytes of `JSON.stringify(files, null, 2) + "\n"`;
it binds the path-to-record payload while avoiding a self-referential hash. Record files are
materialized with the same pretty JSON and terminal newline. Schema assertions in the test validate
the pointer, both successful receipts, and both result records before the aggregator consumes them.
