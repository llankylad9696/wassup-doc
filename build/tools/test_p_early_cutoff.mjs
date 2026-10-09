import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {after, before, test} from "node:test";
import {createArtifactManifest, artifactIdFor} from "./lib/artifact_manifest.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {resolvePRecovery} from "./lib/p_recovery_resolver.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {canonicalizeForHash, sha256Hex} from "./lib/stage_input_fingerprint.mjs";
import {loadExecutionMap} from "./execution_map.mjs";
import {pStageDependencyErrors, pStageReceiptContentIdentity, validatePStageReceipt} from "./lib/p_stage_runtime.mjs";

const projectRoot = process.cwd();
const scratchParent = path.resolve(projectRoot, ".tmp");
const scratchPrefix = `w454b2-early-cutoff-${process.pid}-`;
const receiptSchema = JSON.parse(fs.readFileSync(new URL("../schemas/PipelineStageReceiptV1.schema.json", import.meta.url), "utf8"));
const map = loadExecutionMap(projectRoot);
const fixtureEpisode = assertFixtureEpisode(`EP9${String(process.pid % 100).padStart(2, "0")}`, `exercise W454B2 recovery contracts (${FIXTURE_RANGE_LABEL})`);
const fixtureJobId = `fixture-w454b2-${process.pid}`;
const fixtureRunId = `run-v1-${sha256Hex(`w454b2:${process.pid}`).slice("sha256:".length)}`;

let scratchRoot;
before(() => {
  fs.mkdirSync(scratchParent, {recursive: true});
  scratchRoot = fs.mkdtempSync(path.join(scratchParent, scratchPrefix));
});

function assertNoReparsePoints(directory) {
  const entry = fs.lstatSync(directory);
  assert.equal(entry.isSymbolicLink(), false, `refusing to clean a reparse point: ${directory}`);
  if (!entry.isDirectory()) return;
  for (const child of fs.readdirSync(directory)) assertNoReparsePoints(path.join(directory, child));
}

after(() => {
  if (!scratchRoot || !fs.existsSync(scratchRoot)) return;
  const resolved = path.resolve(scratchRoot);
  assert.equal(path.dirname(resolved), scratchParent);
  assert.ok(path.basename(resolved).startsWith(scratchPrefix));
  assertNoReparsePoints(resolved);
  fs.rmSync(resolved, {recursive: true, force: false});
});

const stageId = number => `P${String(number).padStart(2, "0")}`;
const pipelineDir = root => path.join(root, "build", "runtime", "pipeline", fixtureEpisode);
const receiptFile = (root, id) => path.join(pipelineDir(root), "receipts", `${id}.json`);
const receiptRelative = id => `build/runtime/pipeline/${fixtureEpisode}/receipts/${id}.json`;
const runConfigRelative = () => `build/runtime/pipeline/${fixtureEpisode}/runs/${fixtureRunId}/run_config.json`;
const gateHash = (id, outputs) => sha256Hex(canonicalizeForHash({stageId: id, outputs, errors: []}));
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const fileHash = file => `sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`;
const writeReceipt = (root, receipt) => writeJson(receiptFile(root, receipt.stageId), receipt);
const readReceipt = (root, id) => readJson(receiptFile(root, id));

function writeOutput(root, id, role, payload, {runId = fixtureRunId, manifestMetadata = {}} = {}) {
  const relativePath = id === "P00" && role === "run-config"
    ? runConfigRelative()
    : `build/runtime/pipeline/${fixtureEpisode}/runs/${fixtureRunId}/stage-files/${id}/${role}.json`;
  const manifestPath = `${relativePath}.manifest.json`;
  const bytes = Buffer.from(`${JSON.stringify(payload)}\n`, "utf8");
  const sha256 = sha256Hex(bytes);
  const manifest = createArtifactManifest({
    runId,
    artifactType: role,
    producerVersion: "w454b2-fixture-v1",
    contentHash: sha256,
    payloadSchema: {name: "FixtureArtifactV1", version: "V1"},
    sourceRefs: [],
    metadata: {stageId: id, episodeId: fixtureEpisode, ...manifestMetadata},
  });
  const file = path.join(root, relativePath);
  const manifestFile = path.join(root, manifestPath);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, bytes);
  writeJson(manifestFile, manifest);
  return {
    role,
    path: relativePath,
    sha256,
    bytes: bytes.byteLength,
    payloadSchema: "FixtureArtifactV1",
    manifestPath,
    manifestHash: fileHash(manifestFile),
  };
}

function makeFixture(name, {through = 12, dependencyMode = "content", missing = []} = {}) {
  const root = path.join(scratchRoot, name);
  fs.mkdirSync(path.join(pipelineDir(root), "receipts"), {recursive: true});
  let previous = null;
  for (let index = 0; index <= through; index += 1) {
    const id = stageId(index);
    const role = index === 0 ? "run-config" : `stage-${id.toLowerCase()}`;
    const outputs = [writeOutput(root, id, role, {stageId: id, synthetic: true, value: `${name}:${id}`})];
    const dependencies = [];
    if (previous) {
      const dependency = {
        stageId: previous.stageId,
        receiptPath: receiptRelative(previous.stageId),
        receiptHash: fileHash(receiptFile(root, previous.stageId)),
      };
      if (dependencyMode === "content") dependency.contentIdentity = pStageReceiptContentIdentity(previous);
      dependencies.push(dependency);
    }
    const receipt = {
      schemaVersion: "PipelineStageReceiptV1",
      episodeId: fixtureEpisode,
      jobId: fixtureJobId,
      runId: fixtureRunId,
      stageId: id,
      stageRunId: `${id}-attempt-one`,
      producerVersion: "w454b2-fixture-v1",
      inputHashes: {},
      dependencies,
      outputs,
      workUnits: [],
      gate: {id: `${id.toLowerCase()}-gate-v1`, version: "1", status: "PASS", validationHash: gateHash(id, outputs)},
      completedAt: "2026-10-09T10:00:00.000Z",
    };
    writeReceipt(root, receipt);
    previous = receipt;
  }
  const p00 = readReceipt(root, "P00");
  const pointer = {
    schemaVersion: "PipelinePointerV1",
    episodeId: fixtureEpisode,
    jobId: fixtureJobId,
    runId: fixtureRunId,
    runConfigPath: p00.outputs[0].path,
    runConfigHash: p00.outputs[0].sha256,
  };
  writeJson(path.join(pipelineDir(root), "current.json"), pointer);
  for (const id of missing) fs.rmSync(receiptFile(root, id), {force: true});
  return root;
}

function makeClosedFixture(name) {
  const root = path.join(scratchRoot, name);
  fs.mkdirSync(path.join(pipelineDir(root), "receipts"), {recursive: true});
  const p12Outputs = [writeOutput(root, "P12", "stage-p12", {stageId: "P12", synthetic: true})];
  const p12 = {
    schemaVersion: "PipelineStageReceiptV1", episodeId: fixtureEpisode, jobId: fixtureJobId, runId: fixtureRunId,
    stageId: "P12", stageRunId: "P12-closed-fixture", producerVersion: "w454b2-fixture-v1", inputHashes: {},
    dependencies: [{stageId: "P11", receiptPath: receiptRelative("P11"), receiptHash: sha256Hex("unretained-P11")}],
    outputs: p12Outputs, workUnits: [],
    gate: {id: "p12-gate-v1", version: "1", status: "PASS", validationHash: gateHash("P12", p12Outputs)},
    completedAt: "2026-10-09T10:00:00.000Z",
  };
  writeReceipt(root, p12);
  const p12Hash = fileHash(receiptFile(root, "P12"));
  const p13Outputs = [writeOutput(root, "P13", "stage-p13", {stageId: "P13", synthetic: true})];
  const p13 = {
    schemaVersion: "PipelineStageReceiptV1", episodeId: fixtureEpisode, jobId: fixtureJobId, runId: fixtureRunId,
    stageId: "P13", stageRunId: "P13-closed-fixture", producerVersion: "w454b2-fixture-v1", inputHashes: {},
    dependencies: [{stageId: "P12", receiptPath: receiptRelative("P12"), receiptHash: p12Hash, contentIdentity: pStageReceiptContentIdentity(p12)}],
    outputs: p13Outputs, workUnits: [],
    gate: {id: "p13-gate-v1", version: "1", status: "PASS", validationHash: gateHash("P13", p13Outputs)},
    completedAt: "2026-10-09T10:00:00.000Z",
  };
  writeReceipt(root, p13);
  writeJson(path.join(pipelineDir(root), "current.json"), {
    schemaVersion: "PipelinePointerV1", episodeId: fixtureEpisode, jobId: fixtureJobId, runId: fixtureRunId,
    runConfigPath: runConfigRelative(), runConfigHash: sha256Hex("closed-run-config"),
  });
  return root;
}

function fakeServices({rejectStages = []} = {}) {
  const calls = [];
  const rejected = new Set(rejectStages);
  return {
    calls,
    assessCurrency: () => ({ok: true, errors: []}),
    validateGate: ({stageId}) => {
      calls.push(stageId);
      return rejected.has(stageId) ? {ok: false, errors: [`synthetic semantic rejection for ${stageId}`]} : {ok: true, errors: []};
    },
  };
}

function resolveFixture(root, services = fakeServices()) {
  const value = resolvePRecovery({root, episode: fixtureEpisode, job: {episode: fixtureEpisode}, map}, {
    assessCurrency: services.assessCurrency,
    validateGate: services.validateGate,
  });
  return {value, services};
}

function dependencyRow(receipt) {
  assert.equal(receipt.dependencies.length, 1);
  return receipt.dependencies[0];
}

function writeChangedP05Payload(root) {
  const receipt = readReceipt(root, "P05");
  const output = receipt.outputs[0];
  const outputFile = path.join(root, output.path);
  const manifestFile = path.join(root, output.manifestPath);
  const payload = {...readJson(outputFile), value: "changed-content"};
  const bytes = Buffer.from(`${JSON.stringify(payload)}\n`, "utf8");
  fs.writeFileSync(outputFile, bytes);
  const manifest = readJson(manifestFile);
  manifest.contentHash = sha256Hex(bytes);
  manifest.artifactId = artifactIdFor(manifest.contentHash);
  writeJson(manifestFile, manifest);
  output.sha256 = manifest.contentHash;
  output.bytes = bytes.byteLength;
  output.manifestHash = fileHash(manifestFile);
  receipt.gate.validationHash = gateHash("P05", receipt.outputs);
  writeReceipt(root, receipt);
}

function legacyPreviousReceiptIdentity(receipt) {
  return sha256Hex(JSON.stringify({
    stageId: receipt.stageId,
    runId: receipt.runId,
    outputs: (receipt.outputs || []).map(output => ({role: output.role, sha256: output.sha256})).sort((left, right) => left.role.localeCompare(right.role)),
  }));
}

test("receipt content identity ignores bookkeeping but binds every role and byte hash", () => {
  const receipt = {
    stageId: "P05", runId: fixtureRunId, stageRunId: "attempt-one", completedAt: "2026-10-09T10:00:00.000Z",
    outputs: [
      {role: "beta", sha256: sha256Hex("beta"), path: "b.json", manifestPath: "b.manifest.json", manifestHash: sha256Hex("metadata-one")},
      {role: "alpha", sha256: sha256Hex("alpha"), path: "a.json", manifestPath: "a.manifest.json", manifestHash: sha256Hex("metadata-two")},
    ],
  };
  const digest = pStageReceiptContentIdentity(receipt);
  assert.equal(pStageReceiptContentIdentity({...receipt, outputs: [...receipt.outputs].reverse()}), digest);
  assert.equal(pStageReceiptContentIdentity({...receipt, runId: "other-run", stageRunId: "attempt-two", completedAt: "2026-10-10T10:00:00.000Z"}), digest);
  assert.equal(pStageReceiptContentIdentity({...receipt, outputs: receipt.outputs.map(row => ({...row, manifestHash: sha256Hex("other-metadata"), manifestPath: "elsewhere.json", path: "elsewhere-payload.json"}))}), digest);
  assert.notEqual(pStageReceiptContentIdentity({...receipt, stageId: "P06"}), digest);
  assert.notEqual(pStageReceiptContentIdentity({...receipt, outputs: receipt.outputs.map((row, index) => index ? row : {...row, role: "gamma"})}), digest);
  assert.notEqual(pStageReceiptContentIdentity({...receipt, outputs: [...receipt.outputs, {role: "gamma", sha256: sha256Hex("gamma") }]}), digest);
  assert.notEqual(pStageReceiptContentIdentity({...receipt, outputs: receipt.outputs.slice(0, 1)}), digest);
  assert.notEqual(pStageReceiptContentIdentity({...receipt, outputs: receipt.outputs.map((row, index) => index ? row : {...row, sha256: sha256Hex("changed")})}), digest);
  for (const malformed of [
    {...receipt, outputs: []}, {...receipt, outputs: undefined}, {...receipt, outputs: [null]},
    {...receipt, outputs: [{role: "x", sha256: sha256Hex("x")}, {role: "x", sha256: sha256Hex("y")}]},
    {...receipt, outputs: [{role: " ", sha256: sha256Hex("x")}]},
    {...receipt, outputs: [{role: "x", sha256: "SHA256:" + "a".repeat(64)}]},
  ]) assert.throws(() => pStageReceiptContentIdentity(malformed), TypeError);

  const originalDigest = legacyPreviousReceiptIdentity(receipt);
  const runtimeSource = fs.readFileSync(new URL("./lib/p_stage_runtime.mjs", import.meta.url), "utf8");
  assert.match(runtimeSource, /function previousReceiptIdentity\(file\) \{const receipt=json\(file\); return sha256Hex\(JSON\.stringify\(\{stageId:receipt\.stageId,runId:receipt\.runId,outputs:\(receipt\.outputs\|\|\[\]\)\.map\(o=>\(\{role:o\.role,sha256:o\.sha256\}\)\)\.sort\(\(a,b\)=>a\.role\.localeCompare\(b\.role\)\)\}\)\);\}/);
  assert.match(runtimeSource, /dependencyIdentities:\{previousStage:context\.stageId==="P00"\?null:\(\(\)=>\{const previous=`P\$\{String\(Number\(context\.stageId\.slice\(1\)\)-1\)\.padStart\(2,"0"\)\}`;try\{return previousReceiptIdentity\(path\.join\(context\.paths\.receipts,`\$\{previous\}\.json`\)\);\}catch\{return null;\}\}\)\(\),contextHash:/);
  assert.match(originalDigest, /^sha256:[0-9a-f]{64}$/);
});

test("a byte-identical re-run of P05 keeps retained P06-P12 valid", () => {
  const root = makeFixture("identical-rerun", {through: 12});
  const beforeReceipts = new Map(Array.from({length: 7}, (_, index) => {
    const id = stageId(index + 6);
    return [id, fs.readFileSync(receiptFile(root, id))];
  }));
  const first = resolveFixture(root);
  assert.equal(first.value.firstRequired.id, "P13");
  assert.ok(first.value.states.slice(0, 13).every(row => row.state === "COMPLETED_VALID"));
  const oldHash = fileHash(receiptFile(root, "P05"));
  const p05 = readReceipt(root, "P05");
  p05.stageRunId = "P05-attempt-two";
  p05.completedAt = "2026-10-09T11:00:00.000Z";
  writeReceipt(root, p05);
  assert.notEqual(fileHash(receiptFile(root, "P05")), oldHash);

  const secondServices = fakeServices();
  const second = resolveFixture(root, secondServices);
  assert.equal(second.value.firstRequired.id, "P13");
  assert.ok(second.value.states.slice(0, 13).every(row => row.state === "COMPLETED_VALID"));
  assert.deepEqual(secondServices.calls, Array.from({length: 13}, (_, index) => stageId(index)));
  for (const [id, bytes] of beforeReceipts) assert.deepEqual(fs.readFileSync(receiptFile(root, id)), bytes);
});

test("a changed P05 output stales P06 onward", () => {
  const root = makeFixture("changed-p05", {through: 12});
  writeChangedP05Payload(root);
  const services = fakeServices();
  const {value} = resolveFixture(root, services);
  assert.equal(value.firstRequired.id, "P06");
  assert.equal(value.states.find(row => row.id === "P05").state, "COMPLETED_VALID");
  for (let index = 6; index <= 12; index += 1) assert.notEqual(value.states[index].state, "COMPLETED_VALID");
  assert.equal(value.states[13].state, "NOT_STARTED");
  assert.deepEqual(services.calls, Array.from({length: 6}, (_, index) => stageId(index)));
  assert.ok(value.states[6].errors.some(message => message.includes("dependency content identity is stale")));
});

test("a legacy receipt without contentIdentity still validates by receipt hash", () => {
  const root = makeFixture("legacy-dependency", {through: 6});
  const legacyP06 = readReceipt(root, "P06");
  delete dependencyRow(legacyP06).contentIdentity;
  writeReceipt(root, legacyP06);
  assert.deepEqual(validateSchema(legacyP06, receiptSchema), []);
  const before = resolveFixture(root).value;
  assert.equal(before.states[6].state, "COMPLETED_VALID");

  const p05 = readReceipt(root, "P05");
  p05.completedAt = "2026-10-09T12:00:00.000Z";
  writeReceipt(root, p05);
  const afterRewrite = resolveFixture(root).value;
  assert.equal(afterRewrite.firstRequired.id, "P06");
  assert.equal(afterRewrite.states[6].state, "COMPLETED_STALE");

  const currentP05 = readReceipt(root, "P05");
  const previousHash = fileHash(receiptFile(root, "P05"));
  for (const identity of [null, "", "not-a-hash", sha256Hex("wrong")]) {
    const receipt = structuredClone(legacyP06);
    const dependency = dependencyRow(receipt);
    dependency.receiptHash = previousHash;
    dependency.contentIdentity = identity;
    assert.ok(pStageDependencyErrors({receipt, previousReceipt: currentP05, previousReceiptHash: previousHash}).length > 0);
    if (identity === null || identity === "" || identity === "not-a-hash") assert.ok(validateSchema(receipt, receiptSchema).length > 0);
    else assert.deepEqual(validateSchema(receipt, receiptSchema), []);
  }
  const unknown = structuredClone(legacyP06);
  dependencyRow(unknown).unexpected = true;
  assert.ok(validateSchema(unknown, receiptSchema).length > 0);
});

test("a missing or failed predecessor cannot be skipped", () => {
  const variants = ["missing", "output", "manifest", "gate", "semantic"];
  for (const variant of variants) {
    const root = makeFixture(`failed-predecessor-${variant}`, {through: 12});
    const p05Path = receiptFile(root, "P05");
    const p05Original = fs.readFileSync(p05Path);
    const p05 = readReceipt(root, "P05");
    const outputPath = path.join(root, p05.outputs[0].path);
    const manifestPath = path.join(root, p05.outputs[0].manifestPath);
    const outputOriginal = fs.readFileSync(outputPath);
    const manifestOriginal = fs.readFileSync(manifestPath);
    if (variant === "missing") fs.rmSync(p05Path);
    if (variant === "output") fs.writeFileSync(outputPath, "{\"corrupt\":true}\n");
    if (variant === "manifest") fs.writeFileSync(manifestPath, "{\"corrupt\":true}\n");
    if (variant === "gate") {
      p05.gate.validationHash = sha256Hex("wrong-gate-hash");
      writeReceipt(root, p05);
    }
    const services = fakeServices({rejectStages: variant === "semantic" ? ["P05"] : []});
    const broken = resolveFixture(root, services).value;
    assert.ok(broken.states.slice(6, 13).every(row => row.state !== "COMPLETED_VALID"), `${variant}: retained suffix passed`);
    if (variant === "missing") assert.equal(broken.states[5].state, "NOT_STARTED");
    else assert.equal(broken.states[5].state, "COMPLETED_STALE");
    assert.ok(broken.states[6].errors.some(message => message.includes("dependency")), `${variant}: P06 lacks dependency error`);

    if (variant === "missing") fs.writeFileSync(p05Path, p05Original);
    if (variant === "output") fs.writeFileSync(outputPath, outputOriginal);
    if (variant === "manifest") fs.writeFileSync(manifestPath, manifestOriginal);
    if (variant === "gate") fs.writeFileSync(p05Path, p05Original);
    const repaired = resolveFixture(root).value;
    assert.ok(repaired.states.slice(0, 13).every(row => row.state === "COMPLETED_VALID"), `${variant}: identical repair did not restore valid suffix`);
    assert.equal(repaired.firstRequired.id, "P13");
  }
});

test("content equality cannot cross owner or dependency boundaries", () => {
  const root = makeFixture("dependency-boundaries", {through: 6});
  const prior = readReceipt(root, "P05");
  const current = readReceipt(root, "P06");
  const currentHash = fileHash(receiptFile(root, "P05"));
  const canonical = dependencyRow(current);
  assert.deepEqual(validateSchema(current, receiptSchema), []);
  assert.deepEqual(pStageDependencyErrors({receipt: current, previousReceipt: prior, previousReceiptHash: currentHash}), []);

  for (const ownerField of ["episodeId", "jobId", "runId"]) {
    const foreign = {...prior, [ownerField]: `foreign-${ownerField}`};
    assert.ok(pStageDependencyErrors({receipt: current, previousReceipt: foreign, previousReceiptHash: currentHash}).length > 0);
  }
  assert.ok(pStageDependencyErrors({receipt: current, previousReceipt: {...prior, stageId: "P04"}, previousReceiptHash: currentHash}).length > 0);
  for (const dependencies of [[], [canonical, canonical], [{...canonical, stageId: "P04"}], [{...canonical, receiptPath: "../outside.json"}], [{...canonical, receiptPath: "build/runtime/pipeline/elsewhere/receipts/P05.json"}]]) {
    const bad = {...current, dependencies};
    assert.ok(pStageDependencyErrors({receipt: bad, previousReceipt: prior, previousReceiptHash: currentHash}).length > 0);
  }
  for (const dependencies of [[], [canonical, canonical], [{...canonical, stageId: "P04"}], [{...canonical, receiptPath: "../outside.json"}]]) {
    assert.deepEqual(validateSchema({...current, dependencies}, receiptSchema), []);
  }
  const p00WithDependency = {...readReceipt(root, "P00"), dependencies: [canonical]};
  assert.deepEqual(validateSchema(p00WithDependency, receiptSchema), []);
  assert.ok(pStageDependencyErrors({receipt: p00WithDependency}).length > 0);
  assert.throws(() => pStageReceiptContentIdentity({...prior, outputs: [{role: "dup", sha256: sha256Hex("a")}, {role: "dup", sha256: sha256Hex("b")}]}), TypeError);
});

test("closed P13 retains exact P12 provenance and purge-aware recovery", () => {
  const root = makeClosedFixture("closed-p13");
  const services = fakeServices();
  const passed = resolveFixture(root, services).value;
  assert.equal(passed.closedRun, true);
  assert.equal(passed.firstRequired, null);
  assert.deepEqual(services.calls, ["P13"]);
  for (const index of [0, 4, 11]) assert.equal(fs.existsSync(receiptFile(root, stageId(index))), false);

  const p12Path = receiptFile(root, "P12");
  const p12Original = fs.readFileSync(p12Path);
  const p12 = readReceipt(root, "P12");
  p12.completedAt = "2026-10-09T13:00:00.000Z";
  writeReceipt(root, p12);
  const timestampChanged = resolveFixture(root).value;
  assert.equal(timestampChanged.closedRun, false);
  assert.equal(timestampChanged.firstRequired.id, "P13");
  fs.writeFileSync(p12Path, p12Original);

  const p13Path = receiptFile(root, "P13");
  const p13Original = fs.readFileSync(p13Path);
  const p13 = readReceipt(root, "P13");
  const exactP12Hash = fileHash(p12Path);
  for (const identity of [null, "", "broken", sha256Hex("wrong")]) {
    const candidate = structuredClone(p13);
    dependencyRow(candidate).receiptHash = exactP12Hash;
    dependencyRow(candidate).contentIdentity = identity;
    writeReceipt(root, candidate);
    const result = resolveFixture(root).value;
    assert.equal(result.closedRun, false);
    assert.equal(result.firstRequired.id, "P13");
  }
  fs.writeFileSync(p13Path, p13Original);

  const foreignP12 = {...readReceipt(root, "P12"), runId: `run-v1-${"a".repeat(64)}`};
  writeReceipt(root, foreignP12);
  assert.equal(resolveFixture(root).value.closedRun, false);
  fs.writeFileSync(p12Path, p12Original);

  const malformedP12 = {...readReceipt(root, "P12"), unexpected: true};
  writeReceipt(root, malformedP12);
  assert.equal(resolveFixture(root).value.closedRun, false);
  fs.writeFileSync(p12Path, p12Original);

  const p13Output = readReceipt(root, "P13").outputs[0];
  const p13OutputPath = path.join(root, p13Output.path);
  const outputBytes = fs.readFileSync(p13OutputPath);
  fs.writeFileSync(p13OutputPath, "{\"corrupt\":true}\n");
  assert.equal(resolveFixture(root).value.closedRun, false);
  fs.writeFileSync(p13OutputPath, outputBytes);

  const rejected = fakeServices({rejectStages: ["P13"]});
  const rejectedResult = resolveFixture(root, rejected).value;
  assert.equal(rejectedResult.closedRun, false);
  assert.equal(rejectedResult.firstRequired.id, "P13");
});

test("async receipt validation rejects a mismatching dependency", async () => {
  const root = makeFixture("async-dependency", {through: 6});
  const current = readReceipt(root, "P06");
  const previous = readReceipt(root, "P05");
  const currentHash = fileHash(receiptFile(root, "P05"));
  const check = async receipt => validatePStageReceipt({root, episode: fixtureEpisode, jobId: fixtureJobId, runId: fixtureRunId, stageId: "P06", receipt, phase: "resume"});
  const correct = await check(current);
  assert.ok(!correct.errors.some(message => message.includes("stage dependency")));
  for (const identity of [null, "", "not-a-hash", sha256Hex("wrong")]) {
    const bad = structuredClone(current);
    dependencyRow(bad).contentIdentity = identity;
    dependencyRow(bad).receiptHash = currentHash;
    const result = await check(bad);
    assert.ok(result.errors.some(message => message.includes("stage dependency")));
  }
  const badPath = structuredClone(current);
  dependencyRow(badPath).receiptPath = "../outside.json";
  assert.ok((await check(badPath)).errors.some(message => message.includes("stage dependency")));

  const legacy = structuredClone(current);
  delete dependencyRow(legacy).contentIdentity;
  assert.deepEqual(validateSchema(legacy, receiptSchema), []);
  const legacyResult = await check(legacy);
  assert.ok(!legacyResult.errors.some(message => message.includes("stage dependency")));

  fs.rmSync(receiptFile(root, "P05"));
  const missing = await check(current);
  assert.ok(missing.errors.some(message => message.includes("dependency predecessor is missing or invalid")));
  writeReceipt(root, {...previous, jobId: "foreign-job"});
  const foreign = await check(current);
  assert.ok(foreign.errors.some(message => message.includes("stage dependency predecessor identity is missing or stale")));

  const runtimeSource = fs.readFileSync(new URL("./lib/p_stage_runtime.mjs", import.meta.url), "utf8");
  assert.match(runtimeSource, /deps\.push\(\{stageId:id,receiptPath:path\.relative\(context\.root,f\)\.replaceAll\("\\\\","\/"\),receiptHash:hashFile\(f\),contentIdentity:pStageReceiptContentIdentity\(prior\)\}\)/);
  const newRow = structuredClone(current);
  dependencyRow(newRow).contentIdentity = pStageReceiptContentIdentity(previous);
  assert.deepEqual(validateSchema(newRow, receiptSchema), []);
});

test("default recovery still runs real gates", () => {
  const root = makeFixture("default-real-gates", {through: 0});
  const result = resolvePRecovery({root, episode: fixtureEpisode, job: {episode: fixtureEpisode}, map});
  assert.notEqual(result.states[0].state, "COMPLETED_VALID");
  assert.notEqual(result.firstRequired, null);
});
