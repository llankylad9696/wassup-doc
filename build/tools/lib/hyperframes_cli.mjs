import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const readJson = (file, label) => {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`cannot read ${label}: ${error.message}`); }
};

export function resolvePinnedHyperframesCli(root = process.cwd()) {
  const projectFile = path.join(root, "package.json");
  const packageFile = path.join(root, "node_modules", "hyperframes", "package.json");
  const project = readJson(projectFile, "project HyperFrames pin");
  const installed = readJson(packageFile, "installed HyperFrames package");
  const expected = String(project?.devDependencies?.hyperframes || "").trim();
  const actual = String(installed?.version || "").trim();
  if (!expected || !actual || expected !== actual) {
    throw new Error(`HyperFrames package pin mismatch: pin=${expected || "MISSING"} installed=${actual || "MISSING"}`);
  }
  const binSpec = typeof installed.bin === "string" ? installed.bin : installed.bin?.hyperframes;
  if (!binSpec) throw new Error("Pinned HyperFrames package has no hyperframes CLI bin entry");
  const packageRoot = path.dirname(packageFile);
  const bin = path.resolve(packageRoot, binSpec);
  if (bin !== packageRoot && !bin.startsWith(`${packageRoot}${path.sep}`)) {
    throw new Error(`Pinned HyperFrames CLI escapes its installed package: ${binSpec}`);
  }
  let stat;
  try { stat = fs.statSync(bin); } catch { stat = null; }
  if (!stat?.isFile()) throw new Error(`Pinned HyperFrames CLI is missing: ${bin}`);
  return { bin, version: actual };
}

export function runPinnedHyperframesCli(args, { root = process.cwd(), spawn = spawnSync, options = {} } = {}) {
  if (!Array.isArray(args) || args.some(arg => typeof arg !== "string")) throw new Error("HyperFrames CLI args must be strings");
  const { bin } = resolvePinnedHyperframesCli(root);
  return spawn(process.execPath, [bin, ...args], {
    ...options,
    cwd: root,
    shell: false,
    encoding: options.encoding || "utf8",
  });
}
