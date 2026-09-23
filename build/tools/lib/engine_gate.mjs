import fs from "node:fs";
import path from "node:path";

import { runPipeline } from "../../../engine/runtime/engine_pipeline.mjs";

const ENGINE_GATE_MODES = new Set(["off", "observe", "enforce"]);

function executionMap(root) {
  const file = path.join(root, "production", "EXECUTION_MAP.json");
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function normalizedMode(value) {
  const mode = String(value ?? "").trim().toLowerCase();
  return ENGINE_GATE_MODES.has(mode) ? mode : "observe";
}

export function engineStageForRunner(root, stageRunnerName) {
  const stages = executionMap(root)?.stages;
  if (!Array.isArray(stages)) return null;
  return stages.find((stage) => stage?.stageRunnerName === stageRunnerName)?.id ?? null;
}

export function readEngineGateMode(root) {
  const envMode = process.env.ENGINE_GATE_MODE;
  if (envMode !== undefined) return normalizedMode(envMode);
  try {
    const config = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "engine_gate.json"), "utf8"));
    return normalizedMode(config?.mode);
  } catch {
    return "observe";
  }
}

function reportPathFor(root, episode, stageId) {
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const absolute = path.join(root, ".tmp", "engine_runs", String(episode), `gate-${stageId}-${stamp}.json`);
  return { absolute, relative: path.relative(root, absolute).replaceAll("\\", "/") };
}

export async function evaluateEngineGate(args = {}) {
  const { root, episode, stageId, head, runPipelineImpl = runPipeline } = args ?? {};
  let mode = "observe";
  let output = null;
  try {
    mode = readEngineGateMode(root);
    output = reportPathFor(root, episode, stageId);
    const report = await runPipelineImpl({ root, episode, head, mode: "validate", to: stageId });
    fs.mkdirSync(path.dirname(output.absolute), { recursive: true });
    fs.writeFileSync(output.absolute, `${JSON.stringify(report, null, 2)}\n`);
    const stage = Array.isArray(report?.stages) ? report.stages.find((item) => item?.stageId === stageId) : null;
    return {
      mode,
      stageId,
      status: stage?.status ?? (report?.status === "succeeded" ? "succeeded" : "error"),
      reason: stage?.reason ?? (stage ? null : "stage_not_evaluated"),
      errors: Array.isArray(stage?.errors) ? stage.errors : [],
      stoppedAt: report?.stoppedAt ?? null,
      reportPath: output.relative
    };
  } catch (error) {
    return {
      mode,
      stageId,
      status: "error",
      reason: error?.message ?? String(error),
      errors: [error?.message ?? String(error)],
      stoppedAt: null,
      reportPath: null
    };
  }
}

export function applyEngineGateDecision({ mode, verdict, code }) {
  const shouldFail = mode === "enforce" && verdict?.status !== "succeeded";
  const exitCode = shouldFail ? 1 : (code ?? 0);
  const reason = verdict?.reason ? ` ${verdict.reason}` : "";
  return {
    shouldFail,
    exitCode,
    message: shouldFail ? `engine gate: ${verdict?.stageId ?? "unknown"} ${verdict?.status ?? "error"}${reason}` : null
  };
}
