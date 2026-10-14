// W575 (user 2026-10-14, DECISIONS "Overnight 2026-10-14"): every process that runs longer than five minutes is checked
// at five minutes, and every five minutes after, for whether it is performing as it should. stage_runner runs this for
// every P stage. A check-in compares the stage's process-tree CPU, its forwarded output and the Claude bridge queue with
// the previous check-in:
//   PROGRESSING     the stage spent CPU or printed output since the last check-in;
//   WAITING_BRIDGE  it is idle while Claude bridge requests wait for an answer (the director must answer them);
//   STALLED         nothing moved: no CPU, no output, no pending bridge request.
// STALL_STOP_CHECKINS consecutive STALLED check-ins stop the stage tree with the typed reason STAGE_STALLED, so a silent
// deadlock (W573: 35 minutes, zero pairs) can no longer hold the pipeline; the stage resumes from its checkpoints.
// Every check-in is appended to build/runtime/stage_checkins/<EP>/<stage>.jsonl and printed as one STAGE_CHECKIN line.
import fs from "node:fs";
import path from "node:path";

export const STAGE_CHECKIN_INTERVAL_MS = 5 * 60_000;
export const STAGE_CHECKIN_MIN_CPU_MS = 2_000;
export const STALL_STOP_CHECKINS = 2;
const STAGE = /^P(?:0\d|1[0-3])$/;
const EPISODE = /^EP\d{3}$/;

export function stageCheckinVerdict({cpuDeltaMs, outputDeltaBytes, bridgePending}) {
  if ((Number.isFinite(cpuDeltaMs) && cpuDeltaMs >= STAGE_CHECKIN_MIN_CPU_MS) || outputDeltaBytes > 0) return "PROGRESSING";
  if (bridgePending > 0) return "WAITING_BRIDGE";
  // CPU that could not be observed is not evidence of a stall; only measured idleness stops a stage.
  if (!Number.isFinite(cpuDeltaMs)) return "UNOBSERVED";
  return "STALLED";
}

export function stageCheckinFile(root, episode, stage) {
  if (!EPISODE.test(String(episode)) || !STAGE.test(String(stage))) throw new TypeError("stage check-in identity is invalid");
  return path.join(root, "build", "runtime", "stage_checkins", episode, `${stage}.jsonl`);
}

/**
 * Starts the periodic check-in. `readCpuMs` returns the cumulative process-tree CPU (or null when unobserved),
 * `readOutputBytes` the cumulative forwarded output, `readBridgePending` the count of unanswered bridge requests.
 * `onStalled(record)` is called once when STALL_STOP_CHECKINS consecutive check-ins are STALLED.
 */
export function startStageCheckin({root, episode, stage, runId, readCpuMs, readOutputBytes, readBridgePending, onStalled,
  intervalMs = STAGE_CHECKIN_INTERVAL_MS, now = () => Date.now(), log = line => process.stderr.write(`${line}\n`)} = {}) {
  const file = stageCheckinFile(root, episode, stage), startedAt = now();
  let previous = {cpuMs: readCpuMs(), outputBytes: readOutputBytes()}, stalled = 0, stopped = false, count = 0;
  const check = () => {
    if (stopped) return null;
    count++;
    const cpuMs = readCpuMs(), outputBytes = readOutputBytes();
    let bridgePending = 0;
    try { bridgePending = readBridgePending(); } catch { bridgePending = 0; }
    const cpuDeltaMs = Number.isFinite(cpuMs) && Number.isFinite(previous.cpuMs) ? cpuMs - previous.cpuMs : null;
    const outputDeltaBytes = outputBytes - previous.outputBytes;
    const verdict = stageCheckinVerdict({cpuDeltaMs, outputDeltaBytes, bridgePending});
    stalled = verdict === "STALLED" ? stalled + 1 : 0;
    const stop = stalled >= STALL_STOP_CHECKINS;
    const record = {schemaVersion: 1, kind: "StageCheckinV1", episode, stage, runId, checkin: count, at: new Date(now()).toISOString(),
      elapsedMs: now() - startedAt, cpuDeltaMs, outputDeltaBytes, bridgePending, verdict, consecutiveStalled: stalled, action: stop ? "STOP" : "CONTINUE"};
    previous = {cpuMs, outputBytes};
    try { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.appendFileSync(file, `${JSON.stringify(record)}\n`); } catch {}
    log(`STAGE_CHECKIN ${stage} t=${Math.round(record.elapsedMs / 60_000)}m ${verdict} cpu=+${cpuDeltaMs ?? "?"}ms output=+${outputDeltaBytes}B bridgePending=${bridgePending}${stop ? " action=STOP STAGE_STALLED" : ""}`);
    if (stop) { stopped = true; clearInterval(timer); onStalled?.(record); }
    return record;
  };
  const timer = setInterval(check, intervalMs);
  timer.unref?.();
  return {check, stop() { stopped = true; clearInterval(timer); }};
}
