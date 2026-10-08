OS-P1 is blocked by a schema contradiction. The schematic requires `classifyPFailure` to preserve `oversized-completion`, `invalid-structured-completion`, `PAUSE_CHECKPOINT`, and typed actions, but the current `CommonErrorV1` and `PipelineStageResultV1` schemas reject those values. Those schemas are outside the schematic’s allowed Files list, so I stopped without changing files or running acceptance commands.

Please update the schematic to include the required schema changes, or specify how those outcomes should map to the existing schema values.

OS-P1-READY-TO-SHIP: no