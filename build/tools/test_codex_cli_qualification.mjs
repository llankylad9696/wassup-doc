import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { FIXTURE_RANGE_LABEL, assertFixtureEpisode } from "./lib/fixture_episode.mjs";
import { hashCodexValue, QUALIFIED_CODEX_CLI_PROFILES } from "./lib/codex_admission_catalogue.mjs";
import { inspectInstalledCodexCli, validateCodexQualificationObservation, writeCodexQualificationObservation } from "./lib/codex_cli_qualification.mjs";
import { runEngineOnly } from "./lib/director_tooling.mjs";

assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const checkoutRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const NOW = Date.parse("2026-10-05T00:00:00.000Z"), h = c => `sha256:${c.repeat(64)}`;
function tempRoot() { const tmp = path.join(process.cwd(), ".tmp"); fs.mkdirSync(tmp, { recursive: true }); return fs.mkdtempSync(path.join(tmp, "codex-qualification-test-")); }
function cleanup(root) { const real = fs.realpathSync(root), tmp = fs.realpathSync(path.join(process.cwd(), ".tmp")); const rel = path.relative(tmp, real); if (path.isAbsolute(rel) || rel.startsWith(`..${path.sep}`) || fs.lstatSync(root).isSymbolicLink()) throw new Error("unsafe test cleanup"); fs.rmSync(real, { recursive: true, force: true }); }
function installLegacy(root) {
  const base = path.join(root, "build/runtime/tools/codex-cli"), pkg = path.join(base, "node_modules/@openai/codex"), native = path.join(pkg, "vendor", `${process.platform}-${process.arch}`, process.platform === "win32" ? "codex.exe" : "codex");
  fs.mkdirSync(path.dirname(native), { recursive: true }); fs.mkdirSync(path.join(pkg, "bin"), { recursive: true });
  fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ version: "0.147.0", bin: { codex: "bin/codex.js" } })); fs.writeFileSync(path.join(pkg, "bin/codex.js"), "fixture wrapper"); fs.writeFileSync(native, "fixture native");
  return { base, pkg, native };
}
function successProcess(calls = [], help = "Usage: codex exec [options]\n") {
  return async (file, args, options) => { calls.push({ file, args, options }); return { status: 0, stdout: args[0] === "--version" ? "codex-cli 0.147.0\n" : help, stderr: "" }; };
}
function createObservation(root, clock = () => NOW) {
  installLegacy(root);
  return inspectInstalledCodexCli({ root, clock, inspectProcess: successProcess() });
}

test("unsupported observation has the exact schema, evidence hash, and no positive publication", async () => {
  const root = tempRoot();
  try {
    const calls = [], observation = await inspectInstalledCodexCli({ root, clock: () => NOW, inspectProcess: successProcess(calls) });
    assert.equal(observation.status, "inspection-error");
    installLegacy(root);
    const qualified = await inspectInstalledCodexCli({ root, clock: () => NOW, inspectProcess: successProcess(calls) });
    assert.equal(qualified.status, "unsupported"); assert.equal(qualified.supportsOutputReservation, false);
    assert.equal(qualified.reservationControl, null); assert.equal(qualified.reservationControlMapping, null);
    assert.equal(qualified.measurement, null); assert.equal(qualified.validUntil, null); assert.equal(qualified.qualificationHash, null);
    assert.deepEqual(QUALIFIED_CODEX_CLI_PROFILES, []);
    assert.deepEqual(validateCodexQualificationObservation(qualified), { ok: true, errors: [] });
    assert.deepEqual(calls.map(call => call.args), [["--version"], ["exec", "--help"]]);
    assert.equal(calls[0].options.shell, false); assert.equal(calls[0].options.windowsHide, true); assert.equal(calls[0].options.timeout, 10_000);
    assert.ok(calls[0].options.env.CODEX_HOME.startsWith(path.join(root, ".tmp/codex-qualification/inspect-")));
    assert.equal(calls[0].options.env.OPENAI_API_KEY, undefined);
    assert.equal(fs.existsSync(path.dirname(calls[0].options.env.CODEX_HOME)), false, "scratch tree is removed after inspection");
    assert.equal(JSON.stringify(qualified).includes("help"), false);
  } finally { cleanup(root); }
});

test("observation validation rejects absent, unknown, future, malformed, and inconsistent fields", async () => {
  const root = tempRoot();
  try {
    const good = await createObservation(root);
    const altered = body => ({ ...body, evidenceHash: hashCodexValue(Object.fromEntries(Object.entries(body).filter(([key]) => key !== "evidenceHash"))) });
    assert.equal(validateCodexQualificationObservation(good, { clock: () => NOW }).ok, true);
    const { evidenceHash, ...withoutHash } = good;
    assert.equal(validateCodexQualificationObservation(withoutHash, { clock: () => NOW }).ok, false);
    assert.equal(validateCodexQualificationObservation(altered({ ...good, extra: true }), { clock: () => NOW }).ok, false);
    assert.equal(validateCodexQualificationObservation(altered({ ...good, observedAt: new Date(NOW + 1).toISOString() }), { clock: () => NOW }).ok, false);
    assert.equal(validateCodexQualificationObservation(altered({ ...good, observedAt: "tomorrow" }), { clock: () => NOW }).ok, false);
    assert.equal(validateCodexQualificationObservation(altered({ ...good, supportsOutputReservation: true }), { clock: () => NOW }).ok, false);
  } finally { cleanup(root); }
});

test("missing installation, subprocess failure, timeout, oversize, disagreement, and mutation fail as inspection errors", async () => {
  const root = tempRoot();
  try {
    let result = await inspectInstalledCodexCli({ root, clock: () => NOW, inspectProcess: successProcess() });
    assert.equal(result.status, "inspection-error"); assert.ok(result.blockers.includes("CLI_INSTALLATION_MISSING"));
    installLegacy(root);
    for (const fake of [
      async () => { throw new Error("timeout SECRET/raw stderr"); },
      async () => ({ status: 1, stdout: "", stderr: "secret=not-retained" }),
      async () => ({ status: 0, stdout: "x".repeat(600_000), stderr: "y".repeat(500_000) }),
      async (_file, args) => ({ status: 0, stdout: args[0] === "--version" ? "codex-cli 0.146.0" : "help", stderr: "" }),
    ]) {
      result = await inspectInstalledCodexCli({ root, clock: () => NOW, inspectProcess: fake });
      assert.equal(result.status, "inspection-error"); assert.equal(JSON.stringify(result).includes("SECRET"), false); assert.equal(JSON.stringify(result).includes("not-retained"), false);
    }
    let calls = 0; const mutation = async (_file, args) => { calls++; if (calls === 2) fs.writeFileSync(path.join(root, "build/runtime/tools/codex-cli/node_modules/@openai/codex/vendor", `${process.platform}-${process.arch}`, process.platform === "win32" ? "codex.exe" : "codex"), "mutated"); return { status: 0, stdout: args[0] === "--version" ? "codex-cli 0.147.0" : "help", stderr: "" }; };
    result = await inspectInstalledCodexCli({ root, clock: () => NOW, inspectProcess: mutation }); assert.equal(result.status, "inspection-error");
  } finally { cleanup(root); }
});

test("writer atomically contains redacted evidence and rejects traversal and symlink targets", async t => {
  const root = tempRoot();
  try {
    const observation = await createObservation(root);
    const file = writeCodexQualificationObservation({ root, output: ".tmp/codex-qualification/current.json", observation });
    const stored = JSON.parse(fs.readFileSync(file, "utf8")); assert.equal(validateCodexQualificationObservation(stored).ok, true);
    assert.throws(() => writeCodexQualificationObservation({ root, output: ".tmp/codex-qualification/../../outside.json", observation }));
    const link = path.join(root, ".tmp/codex-qualification/link.json");
    try { fs.symlinkSync(file, link, "file"); } catch { t.skip("file symlinks unavailable in this environment"); return; }
    assert.throws(() => writeCodexQualificationObservation({ root, output: ".tmp/codex-qualification/link.json", observation }));
  } finally { cleanup(root); }
});

test("refresh changes observation evidence only, with no positive validity", async () => {
  const root = tempRoot();
  try {
    installLegacy(root); let help = "first help";
    const one = await inspectInstalledCodexCli({ root, clock: () => NOW, inspectProcess: async (_file, args) => ({ status: 0, stdout: args[0] === "--version" ? "codex-cli 0.147.0" : help, stderr: "" }) });
    help = "changed help";
    const two = await inspectInstalledCodexCli({ root, clock: () => NOW + 1000, inspectProcess: async (_file, args) => ({ status: 0, stdout: args[0] === "--version" ? "codex-cli 0.147.0" : help, stderr: "" }) });
    assert.notEqual(one.evidenceHash, two.evidenceHash); assert.equal(two.validUntil, null); assert.equal(two.qualificationHash, null);
  } finally { cleanup(root); }
});

runEngineOnly(checkoutRoot, "Codex qualification director CLI", () => test("verify does not extend dates and probe precheck performs no inference or account access", async () => {
  const { main } = await import("../../plan/tools/qualify_codex_cli.mjs");
  const root = tempRoot();
  try {
    const observation = await createObservation(root); const file = path.join(root, ".tmp/codex-qualification/observation.json"); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(observation));
    const outputs = [], io = { stdout: value => outputs.push(value), stderr: value => outputs.push(value) };
    const verified = await main(["verify", "--root", root, "--observation", ".tmp/codex-qualification/observation.json"], { io, clock: () => NOW + 10_000 });
    assert.equal(verified, 2); assert.equal(JSON.parse(outputs.at(-1)).observedAt, observation.observedAt);
    let inference = 0;
    const probe = await main(["probe", "--root", root, "--model", "gpt-6-luna", "--account", "codex-b", "--observation", ".tmp/codex-qualification/observation.json", "--max-incremental-cost-usd", "0", "--director-live-probe"], { io, resolvePinnedCodexLauncher: () => { inference++; throw Error("must not resolve account or launch"); } });
    assert.equal(probe, 2); assert.equal(inference, 0); assert.equal(JSON.parse(outputs.at(-1)).inferenceStarted, false);
    assert.equal(await main(["probe", "--root", root, "--model", "gpt-6-luna", "--account", "codex-b", "--observation", ".tmp/codex-qualification/observation.json", "--max-incremental-cost-usd", "0", "--director-live-probe", "--force"], { io }), 64);
    assert.equal(await main(["verify", "--root", root, "--observation", "../outside.json"], { io }), 1);
  } finally { cleanup(root); }
}));
