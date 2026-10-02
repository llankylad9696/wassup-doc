import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {computeCanonicalReportHash} from "./lib/stage_input_fingerprint.mjs";
import {createRetainedEvidenceManifest, renderBaselineReport, validateRetainedEvidenceManifest} from "./lib/w260_baseline.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configPath = path.join(root, "build/config/w260_baseline.json");
const modes = process.argv.slice(2);

async function readJson(file) { return JSON.parse(await fs.readFile(file, "utf8")); }
async function actualHead() {
  const dotGit = path.join(root, ".git");
  const dotGitText = await fs.readFile(dotGit, "utf8").catch(async error => {
    if (error.code !== "EISDIR") throw error;
    return "";
  });
  const gitDir = dotGitText.startsWith("gitdir:")
    ? path.resolve(root, dotGitText.slice("gitdir:".length).trim())
    : dotGit;
  const head = (await fs.readFile(path.join(gitDir, "HEAD"), "utf8")).trim();
  let value = head;
  if (head.startsWith("ref: ")) {
    const ref = head.slice(5);
    try { value = (await fs.readFile(path.join(gitDir, ref), "utf8")).trim(); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      const packed = await fs.readFile(path.join(gitDir, "packed-refs"), "utf8").catch(() => "");
      const entry = packed.split(/\r?\n/).find(line => line.endsWith(` ${ref}`));
      value = entry?.split(" ", 1)[0] || "";
    }
  }
  if (!/^[0-9a-f]{40}$/.test(value)) throw new Error("git rev-parse HEAD returned an invalid commit");
  return value;
}
async function runtimeHead() {
  const runtime = await readJson(path.join(root, ".codex/control-packet.runtime.json"));
  if (!/^[0-9a-f]{40}$/.test(runtime.current_revision_sha || "")) throw new Error("runtime current_revision_sha is invalid");
  if (runtime.current_revision_sha !== runtime.next_action?.exact_head) throw new Error("runtime next_action.exact_head disagrees with current_revision_sha");
  return runtime.current_revision_sha;
}
function fail(errors) {
  for (const error of errors) process.stderr.write(`W260 baseline: ${error}\n`);
  process.exitCode = 1;
}

try {
  if (modes.length !== 1 || !["--write", "--check"].includes(modes[0])) throw new Error("usage: node build/tools/freeze_w260_baseline.mjs --write|--check");
  const config = await readJson(configPath);
  const [head, runtime] = await Promise.all([actualHead(), runtimeHead()]);
  if (head !== runtime) throw new Error("runtime revision does not match git rev-parse HEAD");
  const manifestPath = path.join(root, config.manifestPath);
  const reportPath = path.join(root, config.reportPath);
  const exists = async file => { try { await fs.access(file); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; } };

  if (modes[0] === "--check") {
    if (!(await exists(manifestPath)) || !(await exists(reportPath))) throw new Error("manifest or report is missing");
    const manifest = await readJson(manifestPath);
    const reportText = await fs.readFile(reportPath, "utf8");
    const result = await validateRetainedEvidenceManifest({repoRoot: root, config, manifest, reportText, expectedEngineCommit: head});
    if (!result.ok) fail(result.errors);
    else process.stdout.write(`W260 baseline valid (${manifest.artifactAvailability})\n`);
  } else {
    const engineCommit = process.env.W260_ENGINE_COMMIT;
    if (!/^[0-9a-f]{40}$/.test(engineCommit || "")) throw new Error("W260_ENGINE_COMMIT must be a lowercase 40-character commit");
    if (engineCommit !== head || engineCommit !== runtime) throw new Error("W260_ENGINE_COMMIT must equal runtime-matched git HEAD");
    let reportText = "";
    if (await exists(reportPath)) reportText = await fs.readFile(reportPath, "utf8");

    const readinessLines = reportText.split(/\r?\n/).filter(line => /^W272-READY-TO-SHIP: (yes|no)$/.test(line));
    const readiness = readinessLines.length === 1 && reportText.trimEnd().endsWith(readinessLines[0]) ? readinessLines[0].match(/^W272-READY-TO-SHIP: (yes|no)$/)[1] : "no";
    const manifest = await createRetainedEvidenceManifest({repoRoot: root, config, engineCommit, reportText});
    const refreshManifest = {...manifest, reportManifestPath: config.manifestPath};
    let refreshed = renderBaselineReport(refreshManifest, readiness, reportText);
    manifest.baselineReportHash = computeCanonicalReportHash(refreshed);
    refreshed = renderBaselineReport({...manifest, reportManifestPath: config.manifestPath}, readiness, refreshed);
    await fs.writeFile(reportPath, refreshed, "utf8");
    await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    process.stdout.write(`W260 baseline written (${manifest.artifactAvailability})\n`);
  }
} catch (error) {
  process.stderr.write(`W260 baseline: ${error.message}\n`);
  process.exitCode = 1;
}
