import fs from "node:fs";
import path from "node:path";
import {validatePStage} from "../../build/tools/lib/p_stage_gates.mjs";
import {loadExecutionMap} from "../../build/tools/execution_map.mjs";

export async function evaluatePStageEvidence({root,episode,head,stageId,phase="resume"}={}) {
  try {
    const map = loadExecutionMap(root);
    if (!map.stages.some(stage => stage.id === stageId)) return {status:"blocked", reason:"unknown_stage", errors:[`unknown production stage ${stageId}`], stageId, episode, head};
    const currentHead = String(head || "");
    if (!/^[0-9a-f]{40}$/i.test(currentHead)) return {status:"blocked", reason:"invalid_head", errors:["exact engine head is required"], stageId, episode, head};
    const pointerFile = path.join(root,"build/runtime/pipeline",episode,"current.json");
    if (!fs.existsSync(pointerFile)) return {status:"blocked", reason:"missing_pipeline_pointer", errors:["current P pipeline pointer is missing"], stageId, episode, head};
    const pointer = JSON.parse(fs.readFileSync(pointerFile,"utf8"));
    const gate = await validatePStage({root,episode,jobId:pointer.jobId,runId:pointer.runId,stageId,phase});
    return {status:gate.ok?"succeeded":"blocked",reason:gate.ok?null:"p_gate_failed",errors:gate.errors,stageId,episode,head:currentHead,runId:pointer.runId};
  } catch (error) {
    return {status:"blocked",reason:error.code||"p_gate_failed",errors:[String(error.message||error)],stageId,episode,head};
  }
}
