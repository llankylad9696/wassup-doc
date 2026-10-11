import {buildPGateContext} from "./p_gate_context.mjs";
import {validateP00} from "./p_stage_gates/P00.mjs";
import {validateP01} from "./p_stage_gates/P01.mjs";
import {validateP02} from "./p_stage_gates/P02.mjs";
import {validateP03} from "./p_stage_gates/P03.mjs";
import {validateP04} from "./p_stage_gates/P04.mjs";
import {validateP05} from "./p_stage_gates/P05.mjs";
import {validateP06} from "./p_stage_gates/P06.mjs";
import {validateP07} from "./p_stage_gates/P07.mjs";
import {validateP08} from "./p_stage_gates/P08.mjs";
import {validateP09} from "./p_stage_gates/P09.mjs";
import {validateP10} from "./p_stage_gates/P10.mjs";
import {validateP11} from "./p_stage_gates/P11.mjs";
import {validateP12} from "./p_stage_gates/P12.mjs";
import {validateP13} from "./p_stage_gates/P13.mjs";

const validatePxx = Object.freeze({P00:validateP00,P01:validateP01,P02:validateP02,P03:validateP03,P04:validateP04,P05:validateP05,P06:validateP06,P07:validateP07,P08:validateP08,P09:validateP09,P10:validateP10,P11:validateP11,P12:validateP12,P13:validateP13});
export function validatePStage({root, episode, jobId, runId, stageId, stageRunId = null, phase = "resume", outputs = []} = {}) {
  const handler = validatePxx[stageId];
  if (!handler) return {ok: false, errors: ["no P gate handler for " + (stageId || "(missing)") ]};
  let context;
  try { context = buildPGateContext({root, episode, jobId, runId, stageId, stageRunId, phase, outputs}); }
  catch (error) { return {ok: false, errors: [String(error.message || error)]}; }
  return handler({context, outputs, phase});
}
