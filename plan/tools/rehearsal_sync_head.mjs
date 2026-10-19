#!/usr/bin/env node
// Mirror an engine adoption onto a W624 rehearsal copy: write every engine-owned file of the director HEAD into the copy, then plan
// (and with --apply, apply) the production P engine rebind so the copy's run reopens exactly where a real adoption would reopen it.
// The copy must live inside .tmp/w624-rehearsal; nothing outside it is written. Symlinks and submodules are never written.
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";

const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const scratch = path.join(engineRoot, ".tmp/w624-rehearsal");
const args = process.argv.slice(2), get = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const copyRoot = path.resolve(get("--copy") || "");
if (!copyRoot.startsWith(scratch + path.sep)) { console.error("--copy must be a rehearsal copy inside .tmp/w624-rehearsal"); process.exit(64); }
const {engineTreeEntries} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/engine_tree.mjs")));

const entries = engineTreeEntries(engineRoot, "HEAD").filter(row => row.mode === "100644" || row.mode === "100755");
const batch = spawnSync("git", ["-C", engineRoot, "cat-file", "--batch"], {input: entries.map(row => row.objectId).join("\n") + "\n", maxBuffer: 2 ** 31 - 1});
if (batch.status !== 0) { console.error(String(batch.stderr)); process.exit(1); }
const out = batch.stdout;
let offset = 0, written = 0, same = 0;
for (const row of entries) {
  const headerEnd = out.indexOf(10, offset);
  const [, , size] = out.subarray(offset, headerEnd).toString("utf8").split(" ");
  const bytes = out.subarray(headerEnd + 1, headerEnd + 1 + Number(size));
  offset = headerEnd + 1 + Number(size) + 1;
  const target = path.join(copyRoot, row.path);
  if (!path.resolve(target).startsWith(copyRoot + path.sep)) throw new Error(`refusing path outside the copy: ${row.path}`);
  for (let parent = path.dirname(target); parent !== copyRoot && parent.startsWith(copyRoot); parent = path.dirname(parent)) {
    if (fs.existsSync(parent) && fs.lstatSync(parent).isSymbolicLink()) throw new Error(`refusing to write through a link: ${parent}`);
  }
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error(`refusing to overwrite a link: ${row.path}`);
  if (fs.existsSync(target) && Buffer.compare(fs.readFileSync(target), bytes) === 0) { same++; continue; }
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(target, bytes);
  written++;
}
console.log(JSON.stringify({synced: true, engineFiles: entries.length, written, unchanged: same}));

const binding = JSON.parse(fs.readFileSync(path.join(copyRoot, "build/intake/current_input_binding.json"), "utf8"));
const pointer = JSON.parse(fs.readFileSync(path.join(copyRoot, "build/runtime/pipeline", binding.episode, "current.json"), "utf8"));
const jobsRoot = path.join(copyRoot, "production/jobs");
const jobDir = fs.readdirSync(jobsRoot, {withFileTypes: true}).filter(row => row.isDirectory()).map(row => path.join(jobsRoot, row.name)).find(dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, "job.json"), "utf8")).jobId === pointer.jobId; } catch { return false; } });
const job = JSON.parse(fs.readFileSync(path.join(jobDir, "job.json"), "utf8"));
const {planPEngineRebind, applyPEngineRebind} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/p_engine_rebind.mjs")));
const plan = planPEngineRebind({root: copyRoot, episode: pointer.episodeId, job});
console.log(JSON.stringify({rebindPlan: {firstReopened: plan.firstReopened ?? plan.firstStage ?? null, applicable: plan.applicable ?? null, reason: plan.reason ?? null, changed: (plan.changedPaths || []).length}}));
if (args.includes("--apply")) console.log(JSON.stringify({rebind: applyPEngineRebind({root: copyRoot, episode: pointer.episodeId, job, plan})}).slice(0, 2000));
