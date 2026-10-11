import {createRequire} from "node:module";
import {buildPGateContext} from "./p_gate_context.mjs";
const require = createRequire(import.meta.url);
const stages = Object.freeze(Array.from({length: 14}, (_, index) => "P" + String(index).padStart(2, "0")));
async function loadHandler(stageId) {
  if (!stages.includes(stageId)) throw new Error("no P gate handler for " + (stageId || "(missing)"));
  const handler = (await import("./p_stage_gates/" + stageId + ".mjs"))["validate" + stageId];
  if (typeof handler !== "function") throw new Error("P gate handler is unavailable for " + stageId);
  return handler;
}
export const validatePxx = Object.freeze(Object.fromEntries(stages.map(stageId => [stageId, async args => (await loadHandler(stageId))(args)])));
export async function validatePStage({root, episode, jobId, runId, stageId, stageRunId = null, phase = "resume", outputs = []} = {}) {
  if (!stages.includes(stageId)) return {ok: false, errors: ["no P gate handler for " + (stageId || "(missing)") ]};
  let context;
  try { context = buildPGateContext({root, episode, jobId, runId, stageId, stageRunId, phase, outputs}); }
  catch (error) { return {ok: false, errors: [String(error.message || error)]}; }
  return (await loadHandler(stageId))({context, outputs, phase});
}
export const p04DeferredPageErrors = args => require("./p_stage_gates/P04.mjs").p04DeferredPageErrors(args);
export const validateP00 = args => validatePxx.P00(args);
export const validateP01 = args => validatePxx.P01(args);
export const validateP02 = args => validatePxx.P02(args);
export const validateP03 = args => validatePxx.P03(args);
export const validateP04 = args => validatePxx.P04(args);
export const validateP05 = args => validatePxx.P05(args);
export const validateP06 = args => validatePxx.P06(args);
export const validateP07 = args => validatePxx.P07(args);
export const validateP08 = args => validatePxx.P08(args);
export const validateP09 = args => validatePxx.P09(args);
export const validateP10 = args => validatePxx.P10(args);
export const validateP11 = args => validatePxx.P11(args);
export const validateP12 = args => validatePxx.P12(args);
export const validateP13 = args => validatePxx.P13(args);
