#!/usr/bin/env node
// W720 (2026-10-24): ship an3's drain timed out against a 4 h P05, so adoption waited for the stage budget; a manual stage
// pause then stopped the watcher (paused-p-stage is a watch stop status) and the queued adoption sat idle 30 min. A ship now
// pauses the running stage itself and keeps its drain, and a watcher that meets a ship pause releases it and continues; an
// operator pause still stops the watcher.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {clearStagePauseRequest, releaseShipAdoptionPause, requestShipAdoptionPause, resumeAfterStagePause, stagePauseError, stagePauseRequested} from "./lib/autopilot_drain.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "..", "..");
const temp = makeTestTempDir("w720-pause");
try {
  const id = requestShipAdoptionPause(temp, {shipId: "1792838598764-9747", release: "engine-release-x"});
  const request = stagePauseRequested(temp);
  assert.equal(request.requestId, id, "the ship pause is a valid stage pause request");
  assert.equal(request.adoptionShipId, "1792838598764-9747");
  assert.equal(stagePauseError(temp)?.code, "STAGE_PAUSED", "a running stage stops at its next dispatch check");
  assert.equal(releaseShipAdoptionPause(temp), id, "the watcher or ship releases its own pause");
  assert.equal(stagePauseRequested(temp), null);

  fs.mkdirSync(path.join(temp, "build/runtime"), {recursive: true});
  fs.writeFileSync(path.join(temp, "build/runtime/autopilot_pause_request.json"), JSON.stringify({schemaVersion: 1, requestId: "operator-hold",
    requesterPid: 1234, requestedAt: new Date().toISOString(), reason: "operator hold before P07"}));
  assert.equal(releaseShipAdoptionPause(temp), null, "an operator pause is never released by the ship mechanism");
  assert.equal(stagePauseRequested(temp)?.requestId, "operator-hold");
  assert.equal(resumeAfterStagePause(temp), false, "W732: an operator pause still stops the watcher");
  clearStagePauseRequest(temp, "operator-hold");
  assert.equal(resumeAfterStagePause(temp), true, "W732: a pause already released (by the ship's timeout) lets the watcher continue");
  requestShipAdoptionPause(temp, {shipId: "s2", release: "r"});
  assert.equal(resumeAfterStagePause(temp), true, "a ship pause is released and the watcher continues");
  assert.equal(stagePauseRequested(temp), null);
  assert.throws(() => requestShipAdoptionPause(temp, {shipId: ""}), /ship id/);
} finally { removeTempDirSafe(temp); }

const watcher = fs.readFileSync(path.join(root, "build/tools/autopilot.mjs"), "utf8");
const release = watcher.indexOf('result?.status==="paused-p-stage"&&resumeAfterStagePause(root)'), stop = watcher.indexOf("if(WATCH_STOP_STATUSES.includes(result?.status))");
assert.ok(release > 0 && release < stop, "the watch loop releases a ship pause before treating paused-p-stage as a stop");
assert.ok(watcher.includes('initialResult?.status==="paused-p-stage"&&resumeAfterStagePause(root)'), "the first pass does the same");

runEngineOnly(root, "W720 ship pauses the running stage before queueing", () => {
  const ship = fs.readFileSync(path.join(root, "plan/tools/ship_release.sh"), "utf8");
  const pause = ship.indexOf("if ship_pause_running_stage; then"), queue = ship.indexOf("--queue --channel-root");
  assert.ok(pause > 0 && pause < queue, "the ship pauses the stage before falling back to a queued adoption");
  assert.ok(ship.includes('SHIP_DRAIN_WAIT_MS="${SHIP_PAUSED_DRAIN_WAIT_MS:-900000}" stop_autopilot'), "W732: the paused stage gets 15 minutes to reach its boundary");
  assert.match(ship, /start_autopilot\(\) \{\n  release_ship_pause\n/, "the new watcher never starts under the ship's pause");
  assert.match(ship, /"\$rc" -ne 0 \] && \[ "\$\{ship_paused_stage:-0\}" = 1 \]; then release_ship_pause; fi/, "a failed ship releases its pause");
});
console.log("test_w720_ship_adoption_pause: PASS");
