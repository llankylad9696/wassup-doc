import fs from "node:fs";
import path from "node:path";

// W515: durable records shared by the P10 "un-removable overlay" block, the P08 replacement hook and the automatic stage reopen.
//   replacement flags  : written by enhancePSelectedMedia (W513) beside the COVERAGE_BLOCK it throws with repairStage P08
//   reopen ledger      : append-only JSONL, one row per automatic stage reopen of a run (cause, first stage, flagged media, attempt count)
// A missing file means "nothing flagged / nothing reopened"; a malformed one fails closed.

const RUN = /^run-v1-[a-f0-9]{64}$/;
const EPISODE = /^EP\d{3,}$/;
const fail = (code, message) => Object.assign(new Error(message), {code});

// DIRECTOR: an explicit director reopen (engine adoption, rehearsal reseed); its reason travels in the row details.
export const REOPEN_CAUSES = Object.freeze({P10_OVERLAY: "p10-unremovable-overlay", P06_COVERAGE: "p06-coverage-feedback", DIRECTOR: "director-reopen"});

export function replacementFlagsPath({root, episode, runId}) {
  if (!EPISODE.test(episode || "") || !RUN.test(runId || "")) throw fail("MISSING_FIELD", "replacement flags need a canonical episode and run identity");
  return path.join(path.resolve(root), "build", "runtime", "pipeline", episode, "media-enhancement", "runs", `${runId}.replacement_flags.json`);
}

/** The flagged media of this run, or null when P10 never flagged any. */
export function readReplacementFlags({root, episode, runId}) {
  const file = replacementFlagsPath({root, episode, runId});
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (error) { if (error?.code === "ENOENT") return null; throw error; }
  let value;
  try { value = JSON.parse(text); } catch (error) { throw fail("SCHEMA_MISMATCH", `replacement flags ${file} are not JSON: ${error.message}`); }
  if (value?.schemaVersion !== "MediaReplacementFlagsV1" || value.episodeId !== episode || value.runId !== runId || !Array.isArray(value.findings) ||
      value.findings.some(row => typeof row?.candidateId !== "string" || !row.candidateId || typeof row.assetId !== "string" || typeof row.reason !== "string")) throw fail("SCHEMA_MISMATCH", `replacement flags ${file} are malformed or belong to another run`);
  return value;
}

export function reopenLedgerPath({root, episode, runId}) {
  if (!EPISODE.test(episode || "") || !RUN.test(runId || "")) throw fail("MISSING_FIELD", "reopen ledger needs a canonical episode and run identity");
  return path.join(path.resolve(root), "build", "runtime", "pipeline", episode, "runs", runId, "stage_reopens.jsonl");
}

export function readReopenLedger({root, episode, runId}) {
  const file = reopenLedgerPath({root, episode, runId});
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (error) { if (error?.code === "ENOENT") return []; throw error; }
  return text.split(/\r?\n/).filter(Boolean).map((line, index) => {
    let row; try { row = JSON.parse(line); } catch { throw fail("SCHEMA_MISMATCH", `stage reopen ledger row ${index + 1} is not JSON`); }
    if (row?.schemaVersion !== "PStageReopenV1" || row.seq !== index + 1 || typeof row.firstStage !== "string" || !Object.values(REOPEN_CAUSES).includes(row.cause)) throw fail("SCHEMA_MISMATCH", `stage reopen ledger row ${index + 1} is malformed`);
    return row;
  });
}

/** Every candidate P10 ever flagged for this run: earlier reopens (kept in the ledger) plus the current flags file. */
export function flaggedCandidateIds({root, episode, runId}) {
  const ids = new Set();
  for (const row of readReopenLedger({root, episode, runId})) for (const id of row.flaggedCandidateIds || []) ids.add(id);
  for (const row of readReplacementFlags({root, episode, runId})?.findings || []) ids.add(row.candidateId);
  return ids;
}
