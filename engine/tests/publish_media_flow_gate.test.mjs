import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {fileURLToPath, pathToFileURL} from "node:url";
import {hashCanonical, FLOW_CONTRACTS, FLOW_IDS, W103_REQUIRED_CHECKS} from "../../build/tools/lib/media_flow_identity.mjs";
import {publishMediaFlowGate, S10_S16_IDENTITY_PROOF} from "../../build/tools/publish_media_flow_gate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const CONFIG = "build/config/media_flow.json";
const episodeForOrdinal = ordinal => `EP${String(ordinal).padStart(3, "0")}`;

async function selectorForRoot(root) {
  const libDir = path.join(root, "build", "tools", "lib");
  return import(`${pathToFileURL(path.join(libDir, "media_flow_identity.mjs")).href}?selector-test=${crypto.randomUUID()}`);
}

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "w103-publisher-"));
  fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
  for (const relative of [CONFIG, "build/config/engine_tree_policy.json", "build/config/standing_user_authorizations.json", "build/config/media_flow_selection.json"]) {
    fs.copyFileSync(path.join(ROOT, relative), path.join(root, relative));
  }
  const libDir = path.join(root, "build", "tools", "lib");
  fs.mkdirSync(libDir, {recursive: true});
  for (const name of ["engine_tree.mjs", "media_flow_identity.mjs"]) fs.copyFileSync(path.join(ROOT, "build", "tools", "lib", name), path.join(libDir, name));
  return root;
}

function fixtureProof(failedCheck = null) {
  const resolverDerived = Array.from({length: 3}, (_row, index) => ({
    episode: episodeForOrdinal(index + 1),
    ok: true,
    flowId: FLOW_IDS.POOL_FIRST,
    selectionSource: "channel-profile",
    flowContractSha256: hashCanonical(FLOW_CONTRACTS[FLOW_IDS.POOL_FIRST]),
    cutoverGateSha256: "c".repeat(64),
    engineTreeSha256: "d".repeat(64),
  }));
  const proof = {
    schemaVersion: 1,
    status: "passed",
    syntheticFixture: true,
    episode: episodeForOrdinal(900),
    defaultFlowSelection: {
      resolutions: resolverDerived,
      allConfiguredEpisodesSelectable: true,
    },
    stageIds: ["S09", "S10", "S11", "S12", "S13", "S14", "S15", "S16", "S17", "S18"],
    w103Checks: Object.fromEntries(W103_REQUIRED_CHECKS.map(name => [name, name === failedCheck ? "failed" : "passed"])),
    returnedMediaTypes: ["image", "video"],
    unavailableLibraryRowsExcluded: true,
    unverifiedPoolCandidateNotSelected: true,
    appliedCandidateBytesPersisted: false,
    otherChannelReadRefused: true,
    passedStages: Array(10).fill("succeeded"),
    providerStubCallCount: 2,
    poolCandidateCount: 2,
    censusHash: "d".repeat(64),
  };
  proof.evidenceSha256 = hashCanonical(proof);
  return proof;
}

function acceptanceOutput(label, failedCheck = null) {
  const marker = label === "metadataLibraryRights"
    ? `# S10_S16_IDENTITY_PROOF=${JSON.stringify(S10_S16_IDENTITY_PROOF)}`
    : `# W103_OFFLINE_PROOF=${JSON.stringify(fixtureProof(failedCheck))}`;
  return `TAP version 13\n# Subtest: accepted fixture\nok 1 - accepted fixture\n${marker}\n# tests 1\n# pass 1\n# fail 0\n# duration_ms 1.2\n`;
}

function greenRunner(failedCheck = null) {
  return (_args, {label}) => ({status: 0, stdout: acceptanceOutput(label, failedCheck), stderr: ""});
}

test("publisher publishes only after both acceptance processes attest the frozen proofs", async () => {
  const root = createRoot();
  try {
    const result = publishMediaFlowGate({root, runCommand: greenRunner()});
    const config = JSON.parse(fs.readFileSync(path.join(root, CONFIG), "utf8"));
    const gate = config.poolFirst.cutoverGate;
    assert.equal(result.status, "passed");
    assert.equal(config.poolFirst.selectable, true);
    assert.equal(gate.status, "passed");
    assert.match(gate.evidenceSha256, /^[a-f0-9]{64}$/);
    assert.equal(gate.evidenceSha256, hashCanonical(gate.evidenceBundle));
    assert.equal(gate.evidenceBundle.fixtureProofSha256, gate.evidenceBundle.fixtureProof.evidenceSha256);
    assert.doesNotMatch(JSON.stringify(gate.evidenceBundle), /"episode":"EP900"/, "published proof omits the synthetic fixture episode identity");
    assert.equal(gate.canonicalS10S16Gate.status, "passed");
    assert.match(gate.canonicalS10S16Gate.evidenceSha256, /^[a-f0-9]{64}$/);
    assert.equal(gate.evidenceBundle.authorization.workOrderAuthorization.workOrderId, "W188-W103-GATE-PUBLISHER");
    assert.equal(gate.evidenceBundle.authorization.workOrderAuthorization.userInstructionSha256, sha(gate.evidenceBundle.authorization.workOrderAuthorization.userInstruction));
    const selector = await selectorForRoot(root);
    const channelProfile = {channel_id: "titanic-works"};
    const first = selector.resolveEpisodeMediaFlow({root, episode: episodeForOrdinal(1), channelProfile});
    assert.equal(first.ok, true);
    assert.equal(first.flowId, FLOW_IDS.POOL_FIRST);
    const second = selector.resolveEpisodeMediaFlow({root, episode: episodeForOrdinal(2), channelProfile});
    assert.equal(second.ok, true);
    assert.equal(second.flowId, FLOW_IDS.POOL_FIRST);
    const third = selector.resolveEpisodeMediaFlow({root, episode: episodeForOrdinal(3), channelProfile});
    assert.equal(third.ok, true);
    assert.equal(third.flowId, FLOW_IDS.POOL_FIRST);
    assert.equal(selector.resolveMediaFlow({root, requestedFlowId: FLOW_IDS.POOL_FIRST}).ok, true);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test("publisher can refresh only an exact copied shadow gate while leaving its source gate untouched", () => {
  const root = createRoot();
  const outputRoot = createRoot();
  try {
    const sourcePath = path.join(root, CONFIG);
    const outputPath = path.join(outputRoot, CONFIG);
    const sourceBefore = fs.readFileSync(sourcePath);
    fs.writeFileSync(outputPath, sourceBefore);
    const result = publishMediaFlowGate({root, outputRoot, runCommand: greenRunner()});
    const sourceAfter = fs.readFileSync(sourcePath);
    const output = JSON.parse(fs.readFileSync(outputPath, "utf8"));
    assert.equal(result.status, "passed");
    assert.deepEqual(sourceAfter, sourceBefore, "canonical shadow publication must not touch the source gate");
    assert.equal(output.poolFirst.cutoverGate.status, "passed");
    assert.equal(output.poolFirst.cutoverGate.evidenceBundle.engineTreeSha256, result.engineTreeSha256);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
    fs.rmSync(outputRoot, {recursive: true, force: true});
  }
});

for (const check of W103_REQUIRED_CHECKS) {
  test(`publisher refuses when ${check} is not proved`, () => {
    const root = createRoot();
    try {
      const configPath = path.join(root, CONFIG);
      const original = fs.readFileSync(configPath);
      assert.throws(() => publishMediaFlowGate({root, runCommand: greenRunner(check)}), /exact six W103 checks/);
      assert.deepEqual(fs.readFileSync(configPath), original);
      assert.equal(fs.readdirSync(path.dirname(configPath)).some(name => name.endsWith(".tmp")), false);
    } finally {
      fs.rmSync(root, {recursive: true, force: true});
    }
  });
}

test("publisher leaves the gate untouched when an acceptance process exits unsuccessfully", () => {
  const root = createRoot();
  try {
    const configPath = path.join(root, CONFIG);
    const original = fs.readFileSync(configPath);
    let calls = 0;
    assert.throws(() => publishMediaFlowGate({root, runCommand: (_args, {label}) => {
      calls += 1;
      return label === "metadataLibraryRights" ? {status: 1, stdout: "", stderr: "test failure"} : {status: 0, stdout: acceptanceOutput(label), stderr: ""};
    }}), /metadataLibraryRights acceptance command failed/);
    assert.equal(calls, 1);
    assert.deepEqual(fs.readFileSync(configPath), original);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test("selector refuses W103 evidence after an engine-owned source file changes", async () => {
  const root = createRoot();
  try {
    publishMediaFlowGate({root, runCommand: greenRunner()});
    fs.writeFileSync(path.join(root, "build", "tools-source-change.mjs"), "export const changed = true;\n");
    const selector = await selectorForRoot(root);
    const result = selector.resolveMediaFlow({root, requestedFlowId: FLOW_IDS.POOL_FIRST});
    assert.equal(result.ok, false);
    assert.equal(result.code, "POOL_FIRST_NOT_SELECTABLE");
    assert.equal(result.reason.code, "W103_EVIDENCE_STALE");
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});
