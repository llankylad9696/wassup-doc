import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectInstalledCodexCli, validateCodexQualificationObservation, writeCodexQualificationObservation } from "../../build/tools/lib/codex_cli_qualification.mjs";
import { resolvePinnedCodexLauncher } from "../../build/tools/lib/codex_native_request.mjs";

const MODELS = new Set(["gpt-6-luna", "gpt-6-astra", "gpt-6-sol"]);
const usage = "usage: qualify_codex_cli.mjs inspect --root <root> --model <model> --output <file> | verify --root <root> --observation <file> | probe --root <root> --model <model> --account codex-a|codex-b --observation <file> --max-incremental-cost-usd 0 --director-live-probe";
const emit = (io, value) => io.stdout(`${JSON.stringify(value)}\n`);
function parseFlags(args, allowed, booleans = []) {
  const values = {}, flags = new Set(booleans);
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (!flag.startsWith("--") || (!allowed.includes(flag) && !flags.has(flag)) || Object.hasOwn(values, flag)) throw new Error("ARGS");
    if (flags.has(flag)) { values[flag] = true; continue; }
    const value = args[++i]; if (!value || value.startsWith("--")) throw new Error("ARGS"); values[flag] = value;
  }
  return values;
}
const hasOnly = (values, expected) => Object.keys(values).sort().join(",") === [...expected].sort().join(",");
const arg = (values, key) => values[`--${key}`];
function containedObservationPath(root, input) {
  const base = path.resolve(root, ".tmp/codex-qualification"), file = path.resolve(root, input);
  const rel = path.relative(base, file);
  if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error("EVIDENCE_INVALID");
  let current = path.resolve(root);
  for (const part of path.relative(current, file).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const info = fs.lstatSync(current);
    if (info.isSymbolicLink()) throw new Error("EVIDENCE_INVALID");
  }
  if (!fs.statSync(file).isFile()) throw new Error("EVIDENCE_INVALID");
  return file;
}

export async function main(argv, deps = {}) {
  const io = deps.io || { stdout: value => process.stdout.write(value), stderr: value => process.stderr.write(value) };
  const resolve = deps.resolvePinnedCodexLauncher || resolvePinnedCodexLauncher;
  const readFile = deps.readFile || ((file) => fs.readFileSync(file, "utf8"));
  const writeObservation = deps.writeObservation || writeCodexQualificationObservation;
  const inspect = deps.inspectInstalledCodexCli || inspectInstalledCodexCli;
  try {
    const [mode, ...rest] = argv;
    if (mode === "inspect") {
      const values = parseFlags(rest, ["--root", "--model", "--output"]);
      if (!hasOnly(values, ["--root", "--model", "--output"]) || !arg(values, "root") || !MODELS.has(arg(values, "model"))) throw new Error("ARGS");
      const observation = await inspect({ root: path.resolve(arg(values, "root")), model: arg(values, "model"), clock: deps.clock || Date.now, inspectProcess: deps.inspectProcess });
      writeObservation({ root: path.resolve(arg(values, "root")), output: arg(values, "output"), observation });
      emit(io, { status: observation.status, blockers: observation.blockers });
      return observation.status === "unsupported" ? 2 : 1;
    }
    if (mode === "verify") {
      const values = parseFlags(rest, ["--root", "--observation"]);
      if (!hasOnly(values, ["--root", "--observation"]) || !arg(values, "root")) throw new Error("ARGS");
      const root = path.resolve(arg(values, "root")), observationPath = containedObservationPath(root, arg(values, "observation"));
      const observation = JSON.parse(readFile(observationPath));
      const checked = validateCodexQualificationObservation(observation);
      if (!checked.ok) throw new Error("EVIDENCE_INVALID");
      if (observation.launcher) {
        const current = resolve({ root });
        if (current.launcherHash !== observation.launcher.launcherHash || current.version !== observation.launcher.version || current.platform !== observation.launcher.platform || current.arch !== observation.launcher.arch) throw new Error("EVIDENCE_CHANGED");
      } else if (observation.blockers.includes("CLI_INSTALLATION_MISSING")) {
        try { resolve({ root }); throw new Error("EVIDENCE_CHANGED"); } catch (error) { if (error?.admissionReason !== "CLI_INSTALLATION_MISSING") throw error; }
      }
      emit(io, { status: observation.status, blockers: observation.blockers, observedAt: observation.observedAt });
      return observation.status === "unsupported" ? 2 : 1;
    }
    if (mode === "probe") {
      const values = parseFlags(rest, ["--root", "--model", "--account", "--observation", "--max-incremental-cost-usd"], ["--director-live-probe"]);
      if (!hasOnly(values, ["--root", "--model", "--account", "--observation", "--max-incremental-cost-usd", "--director-live-probe"]) || !arg(values, "root") || !MODELS.has(arg(values, "model")) || !["codex-a", "codex-b"].includes(arg(values, "account")) || arg(values, "max-incremental-cost-usd") !== "0" || values["--director-live-probe"] !== true) throw new Error("ARGS");
      const root = path.resolve(arg(values, "root")), observation = JSON.parse(readFile(containedObservationPath(root, arg(values, "observation"))));
      if (!validateCodexQualificationObservation(observation).ok || observation.model !== arg(values, "model")) throw new Error("EVIDENCE_INVALID");
      emit(io, { status: "blocked", reason: "NATIVE_RESERVATION_UNQUALIFIED", inferenceStarted: false });
      return 2;
    }
    throw new Error("ARGS");
  } catch (error) {
    const code = error?.message === "ARGS" ? 64 : 1;
    io.stderr(`${code === 64 ? usage : "Codex CLI qualification failed"}\n`);
    return code;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
