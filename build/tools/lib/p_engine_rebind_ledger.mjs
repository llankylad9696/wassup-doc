import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}` : JSON.stringify(value ?? null);
export const rebindRowSha256 = row => { const {rowSha256, ...body} = row; return `sha256:${crypto.createHash("sha256").update(canonical(body)).digest("hex")}`; };
export const rebindLedgerFile = (root, episode, runId) => path.join(path.resolve(root), "build", "runtime", "pipeline", episode, "runs", runId, "engine_rebinds.jsonl");
// Returns the last valid row, or null. Any malformed line makes the whole ledger untrusted (null => re-freeze path).
export function latestPEngineRebind({root, episode, runId} = {}) {
  let text;
  try { text = fs.readFileSync(rebindLedgerFile(root, episode, runId), "utf8"); } catch { return null; }
  let last = null, seq = 0;
  for (const line of text.split(/\r?\n/).filter(Boolean)) {
    let row; try { row = JSON.parse(line); } catch { return null; }
    if (row?.schemaVersion !== "PEngineRebindV1" || row.runId !== runId || row.seq !== seq + 1 || row.rowSha256 !== rebindRowSha256(row) ||
        !/^[0-9a-f]{64}$/.test(String(row.adoptedEngineTreeHash || "")) || !/^[0-9a-f]{40}$/.test(String(row.engineCommit || ""))) return null;
    seq = row.seq; last = row;
  }
  return last;
}
export function appendPEngineRebind({root, episode, runId, row}) {
  const file = rebindLedgerFile(root, episode, runId), prior = latestPEngineRebind({root, episode, runId});
  if (fs.existsSync(file) && !prior && fs.readFileSync(file, "utf8").trim()) throw Object.assign(new Error("engine rebind ledger is malformed"), {code: "SCHEMA_MISMATCH"});
  const full = {...row, schemaVersion: "PEngineRebindV1", runId, seq: (prior?.seq || 0) + 1};
  full.rowSha256 = rebindRowSha256(full);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const fd = fs.openSync(file, "a");
  try { fs.writeSync(fd, `${JSON.stringify(full)}\n`); try { fs.fsyncSync(fd); } catch (error) { if (error.code !== "EPERM") throw error; } } finally { fs.closeSync(fd); }
  return full;
}