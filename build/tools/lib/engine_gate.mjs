import fs from "node:fs";
import path from "node:path";

import { runPipeline } from "../../../engine/runtime/engine_pipeline.mjs";

export class EngineGateError extends Error {
  constructor(code, message, options = {}) {
    super(message, options);
    this.name = "EngineGateError";
    this.code = code;
  }
}

function executionMap(root) {
  const file = path.join(root, "production", "EXECUTION_MAP.json");
  let bytes;
  try {
    bytes = fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new EngineGateError("EXECUTION_MAP_MISSING", "production execution map is missing or unreadable", { cause: error });
  }
  let value;
  try {
    value = JSON.parse(bytes);
  } catch (error) {
    throw new EngineGateError("EXECUTION_MAP_MALFORMED", "production execution map is malformed JSON", { cause: error });
  }
  if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.stages)) {
    throw new EngineGateError("EXECUTION_MAP_MALFORMED", "production execution map must contain a stages array");
  }
  return value;
}

export function engineStageForRunner(root, stageRunnerName) {
  const stages = executionMap(root).stages;
  return stages.find((stage) => stage?.stageRunnerName === stageRunnerName)?.id ?? null;
}

export function readEngineGateMode(root) {
  const file = path.join(root, "build", "config", "engine_gate.json");
  let bytes;
  try {
    bytes = fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new EngineGateError("ENGINE_GATE_CONFIG_MISSING", "engine gate policy is missing or unreadable", { cause: error });
  }
  let config;
  try {
    config = JSON.parse(bytes);
  } catch (error) {
    throw new EngineGateError("ENGINE_GATE_CONFIG_MALFORMED", "engine gate policy is malformed JSON", { cause: error });
  }
  const keys = config && typeof config === "object" && !Array.isArray(config)
    ? Object.keys(config).sort()
    : [];
  if (config?.schemaVersion !== 1 || config?.mode !== "enforce" || keys.join(",") !== "mode,schemaVersion") {
    throw new EngineGateError("ENGINE_GATE_POLICY_INVALID", "engine gate policy must contain only schemaVersion 1 and mode enforce");
  }
  return "enforce";
}

function reportPathFor(root, episode, stageId) {
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const absolute = path.join(root, ".tmp", "engine_runs", String(episode), `gate-${stageId}-${stamp}.json`);
  return { absolute, relative: path.relative(root, absolute).replaceAll("\\", "/") };
}

export async function evaluateEngineGate(args = {}) {
  const { root, episode, stageId, head, runPipelineImpl = runPipeline } = args ?? {};
  const mode = "enforce";
  let output = null;
  try {
    readEngineGateMode(root);
    if (typeof episode !== "string" || !episode || typeof stageId !== "string" || !stageId || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(String(head || ""))) {
      throw new EngineGateError("ENGINE_GATE_INPUT_INVALID", "engine gate requires a valid episode, stage, and current git head");
    }
    output = reportPathFor(root, episode, stageId);
    const report = await runPipelineImpl({ root, episode, head, mode: "validate", to: stageId });
    const stage = Array.isArray(report?.stages) ? report.stages.find((item) => item?.stageId === stageId) : null;
    if (!stage || typeof stage.status !== "string") {
      throw new EngineGateError("ENGINE_GATE_STAGE_NOT_EVALUATED", `engine validation did not return a status for ${stageId}`);
    }
    fs.mkdirSync(path.dirname(output.absolute), { recursive: true });
    fs.writeFileSync(output.absolute, `${JSON.stringify(report, null, 2)}\n`);
    return {
      mode,
      stageId,
      status: stage.status,
      reason: stage.reason ?? null,
      errors: Array.isArray(stage?.errors) ? stage.errors : [],
      stoppedAt: report?.stoppedAt ?? null,
      reportPath: output.relative
    };
  } catch (error) {
    return {
      mode,
      stageId: stageId ?? null,
      status: "error",
      code: error?.code ?? "ENGINE_GATE_EVALUATION_FAILED",
      reason: error?.message ?? String(error),
      errors: [error?.message ?? String(error)],
      stoppedAt: null,
      reportPath: output?.relative ?? null
    };
  }
}

export function applyEngineGateDecision({ verdict, code } = {}) {
  const shouldFail = verdict?.status !== "succeeded";
  const exitCode = shouldFail ? 1 : (code ?? 0);
  const reason = verdict?.reason ? ` ${verdict.reason}` : "";
  const failureCode = verdict?.code ? ` ${verdict.code}` : "";
  return {
    shouldFail,
    exitCode,
    message: shouldFail ? `engine gate:${failureCode} ${verdict?.stageId ?? "unknown"} ${verdict?.status ?? "error"}${reason}` : null
  };
}
