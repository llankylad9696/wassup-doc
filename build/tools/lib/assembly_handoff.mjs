import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {renameWithRetry} from "./files.mjs";

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");

/** Issue an expiring, one-use child grant for one P11 render attempt. */
export function issueAssemblyHandoff({root = process.cwd(), stageRunId, parentRunId = stageRunId, tool = "render_chapter.mjs --all", ttlMs = 5 * 60_000} = {}) {
  if (typeof stageRunId !== "string" || !stageRunId || typeof parentRunId !== "string" || !parentRunId) throw new TypeError("stageRunId and parentRunId are required");
  if (tool !== "render_chapter.mjs --all" || !Number.isInteger(ttlMs) || ttlMs < 1000 || ttlMs > 10 * 60_000) throw new TypeError("invalid scoped assembly handoff");
  const base = path.resolve(root), renderer = path.join(base, "build/tools/render_chapter.mjs"), grantFile = path.join(base, "build/handoff_authorization.json");
  if (!fs.existsSync(renderer) || !fs.lstatSync(renderer).isFile() || fs.lstatSync(renderer).isSymbolicLink()) throw new Error("guarded chapter renderer is missing or unsafe");
  const token = crypto.randomBytes(32).toString("hex");
  const grant = {tokenHash: sha256(token), purpose: "complete-episode-assembly", allowedTools: [tool], usedTools: [], stageRunId,
    parentRunId, orchestratorSha256: sha256(fs.readFileSync(renderer)), issuedAt: new Date().toISOString(), expiresAtMs: Date.now() + ttlMs};
  fs.mkdirSync(path.dirname(grantFile), {recursive: true});
  const temp = `${grantFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(grant, null, 2)}\n`, {flag: "wx"});
  renameWithRetry(temp, grantFile, {removeSourceOnFailure: true});
  return {grantFile: path.relative(base, grantFile).replaceAll("\\", "/"), stageRunId, parentRunId, env: {
    HYPERFRAMES_RUN_EPISODE: "1", HYPERFRAMES_HANDOFF_TOKEN: token, HYPERFRAMES_ORCHESTRATOR_SHA256: grant.orchestratorSha256,
    STAGE_RUN_ID: stageRunId, PARENT_STAGE_RUN_ID: parentRunId,
  }};
}
