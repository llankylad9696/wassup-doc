import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {W103_REQUIRED_CHECKS, FLOW_CONTRACTS, FLOW_IDS, hashCanonical} from "./lib/media_flow_identity.mjs";
import {computeCurrentEngineTreeHash} from "./lib/engine_tree.mjs";
import {writeJsonAtomic} from "./lib/candidate_batch_integrity.mjs";

export const W103_PUBLISHER_ID = "publish_media_flow_gate.v1";
export const W103_WORK_ORDER_ID = "W188-W103-GATE-PUBLISHER";
export const W103_AUTHORIZATION_PHRASE = "Everything that needs to be approved for full channels and episodes going forward is appproved";
export const W103_WORK_ORDER_AUTHORIZATION = "Protected edits authorized; this order authorizes publishing the W103 gate ONLY through the new publisher after its checks pass.";
export const S10_S16_IDENTITY_PROOF = Object.freeze({
  s10InventoryHash: "bcafe67a656ef6ff95c07f17b60016fb6e793dedbfa23b3f1fb97df558b1ab34",
  s10OutputHash: "5b4211e3109b0609f88d5c94879aa09d0aeb0db4df2b9ca88740468cef794088",
  s16ManifestHash: "af5af2b3465e9a4885c8e5a0cda82cd8e66b977fca2cf6f0dc960a6af9534b50",
  s16OutputHash: "fe6282fd84b00f3605e1b7c7df7d8f3e6bd59df261a3d9aebe8580bf041f4ce2",
});

const CONFIG_RELATIVE = "build/config/media_flow.json";
const AUTH_RELATIVE = "build/config/standing_user_authorizations.json";
const SHA256 = /^[a-f0-9]{64}$/;
const ACCEPTANCE_COMMANDS = Object.freeze([
  {key: "metadataLibraryRights", args: ["--test", "--test-reporter=tap", "engine/tests/metadata_library_rights.test.mjs"], marker: "S10_S16_IDENTITY_PROOF"},
  {key: "w103OfflineFixture", args: ["--test", "--test-reporter=tap", "engine/tests/pool_first_w103_offline.test.mjs"], marker: "W103_OFFLINE_PROOF"},
]);

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function redactOutput(value) {
  return String(value || "")
    .replace(/(\b(?:api[_-]?key|authorization|cookie|access[_-]?token|refresh[_-]?token|password|client[_-]?secret|secret)\b\s*[:=]\s*["']?)([^\s,"'}]+)(["']?)/gi, "$1[REDACTED]$3")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/([?&](?:token|key|signature|sig|access_token|api_key)=)[^&\s"']+/gi, "$1[REDACTED]")
    .replace(/\b(?:sk|rk)-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED]");
}

function normalizedOutput(value) {
  return redactOutput(value).replace(/^# duration_ms\s+\d+(?:\.\d+)?\s*$/gm, "# duration_ms <normalized>").replace(/\r\n?/g, "\n");
}

function parseMarker(output, marker) {
  const match = String(output).match(new RegExp(`(?:^|\\n)#\\s*${marker}=(.+?)(?:\\r?\\n|$)`));
  if (!match) throw new Error(`acceptance output is missing ${marker}`);
  return JSON.parse(match[1]);
}

function passedTAP(output) {
  const tests = output.match(/(?:^|\n)#\s*tests\s+(\d+)(?:\r?\n|$)/)?.[1];
  const passed = output.match(/(?:^|\n)#\s*pass\s+(\d+)(?:\r?\n|$)/)?.[1];
  const failed = output.match(/(?:^|\n)#\s*fail\s+(\d+)(?:\r?\n|$)/)?.[1];
  return Number(tests) > 0 && Number(passed) === Number(tests) && failed === "0";
}

function readAuthorization(root) {
  const config = JSON.parse(fs.readFileSync(path.join(root, AUTH_RELATIVE), "utf8"));
  const grants = [...(config?.boundedProviderRefresh || []), ...(config?.mediaReviewTransmission || [])];
  const grant = grants.find(row => row?.authorizedBy === "user" && typeof row.userStatement === "string" && row.userStatement.includes(W103_AUTHORIZATION_PHRASE));
  if (!grant || !SHA256.test(String(grant.userStatementSha256 || "")) || sha256(grant.userStatement) !== grant.userStatementSha256) {
    throw new Error("the named standing user authorization is missing or its verbatim statement hash is invalid");
  }
  return {
    standingAuthorization: {
      name: "2026-09-28 standing full-channel and episode approval",
      grantId: grant.id,
      recordPath: AUTH_RELATIVE,
      userStatement: grant.userStatement,
      userStatementSha256: grant.userStatementSha256,
    },
    workOrderAuthorization: {
      workOrderId: W103_WORK_ORDER_ID,
      userInstruction: W103_WORK_ORDER_AUTHORIZATION,
      userInstructionSha256: sha256(W103_WORK_ORDER_AUTHORIZATION),
    },
  };
}

function validateFixtureProof(proof) {
  if (proof?.schemaVersion !== 1 || proof.status !== "passed" || proof.syntheticFixture !== true
    || !/^EP[0-9]{3}$/.test(String(proof.episode || ""))) throw new Error("the W185 offline fixture proof is missing or malformed");
  const stageIds = ["S09", "S10", "S11", "S12", "S13", "S14", "S15", "S16", "S17", "S18"];
  if (JSON.stringify(proof.stageIds) !== JSON.stringify(stageIds)
    || JSON.stringify(proof.passedStages) !== JSON.stringify(stageIds.map(() => "succeeded"))) throw new Error("the W185 offline fixture did not pass every S09-S18 stage");
  const defaultFlowResolutions = proof.defaultFlowSelection?.resolutions;
  const expectedEpisodes = Array.from({length: 3}, (_row, index) => `EP${String(index + 1).padStart(3, "0")}`);
  const expectedContractSha256 = hashCanonical(FLOW_CONTRACTS[FLOW_IDS.POOL_FIRST]);
  if (!Array.isArray(defaultFlowResolutions) || defaultFlowResolutions.length !== expectedEpisodes.length
    || defaultFlowResolutions.some((row, index) => row?.ok !== true || row.episode !== expectedEpisodes[index]
      || row.flowId !== FLOW_IDS.POOL_FIRST || row.flowContractSha256 !== expectedContractSha256
      || !SHA256.test(String(row.cutoverGateSha256 || "")) || !SHA256.test(String(row.engineTreeSha256 || "")))
    || new Set(defaultFlowResolutions.map(row => row.cutoverGateSha256)).size !== 1
    || new Set(defaultFlowResolutions.map(row => row.engineTreeSha256)).size !== 1
    || proof.defaultFlowSelection?.allConfiguredEpisodesSelectable !== true) {
    throw new Error("the W185 offline fixture did not prove pool-first selection for the first, second, and third episode ordinals");
  }
  if (!proof.w103Checks || JSON.stringify(Object.keys(proof.w103Checks)) !== JSON.stringify(W103_REQUIRED_CHECKS)
    || W103_REQUIRED_CHECKS.some(check => proof.w103Checks[check] !== "passed")) {
    throw new Error("the W185 offline fixture did not pass the exact six W103 checks");
  }
  for (const mediaType of ["image", "video"]) if (!proof.returnedMediaTypes?.includes(mediaType)) throw new Error(`the W185 offline fixture is missing ${mediaType} media coverage`);
  if (proof.unavailableLibraryRowsExcluded !== true || proof.unverifiedPoolCandidateNotSelected !== true
    || proof.appliedCandidateBytesPersisted !== false || proof.otherChannelReadRefused !== true
    || !Number.isInteger(proof.providerStubCallCount) || proof.providerStubCallCount < 1) {
    throw new Error("the W185 offline fixture is missing a required metadata, rights, isolation, or stub-provider proof");
  }
  const {evidenceSha256, ...body} = proof;
  if (!SHA256.test(String(evidenceSha256 || "")) || hashCanonical(body) !== evidenceSha256) throw new Error("the W185 offline fixture proof hash is invalid");
  return proof;
}

function cleanCommand(args, {cwd}) {
  const env = {};
  for (const key of ["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "HOME"]) if (process.env[key]) env[key] = process.env[key];
  Object.assign(env, {CI: "1", NO_COLOR: "1", TZ: "UTC"});
  return spawnSync(process.execPath, args, {cwd, env, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 12 * 1024 * 1024});
}

function validateConfig(config) {
  const gate = config?.poolFirst?.cutoverGate;
  if (config?.schemaVersion !== 1 || config.interfaceId !== "pool-flow-interface.v1" || config.defaultFlowId !== FLOW_IDS.LEGACY
    || config.poolFirst?.flowId !== FLOW_IDS.POOL_FIRST || gate?.id !== "W103"
    || JSON.stringify(gate.requiredChecks) !== JSON.stringify(W103_REQUIRED_CHECKS)
    || !gate.canonicalS10S16Gate || typeof gate.canonicalS10S16Gate !== "object") {
    throw new Error("media_flow.json does not match the frozen W103 selector contract");
  }
}

function runAcceptance(root, runCommand) {
  const outputs = {};
  const identityProofs = [];
  let fixtureProof = null;
  for (const command of ACCEPTANCE_COMMANDS) {
    const result = runCommand(command.args, {cwd: root, label: command.key});
    if (result?.error || result?.status !== 0) throw new Error(`${command.key} acceptance command failed (status ${result?.status ?? "unavailable"})`);
    const cleanStdout = redactOutput(result.stdout).replace(/^# duration_ms\s+\d+(?:\.\d+)?\s*$/gm, "# duration_ms <normalized>").replace(/\r\n?/g, "\n");
    if (!passedTAP(cleanStdout)) throw new Error(`${command.key} acceptance output does not attest one passing test`);
    const artifact = parseMarker(cleanStdout, command.marker);
    if (command.key === "metadataLibraryRights") {
      if (JSON.stringify(artifact) !== JSON.stringify(S10_S16_IDENTITY_PROOF)) throw new Error("the unchanged S10/S16 identity proof differs from its frozen baseline");
      identityProofs.push(artifact);
    } else fixtureProof = validateFixtureProof(artifact);
    outputs[command.key] = {
      command: ["node", ...command.args],
      exitCode: result.status,
      stdoutSha256: sha256(normalizedOutput(result.stdout)),
      stderrSha256: sha256(normalizedOutput(result.stderr)),
    };
  }
  if (identityProofs.length !== 1 || !fixtureProof) throw new Error("the required W103 acceptance evidence is incomplete");
  return {outputs, fixtureProof, identityProof: identityProofs[0]};
}

export function publishMediaFlowGate({root = process.cwd(), outputRoot = root, runCommand = cleanCommand} = {}) {
  const absoluteRoot = path.resolve(root);
  const absoluteOutputRoot = path.resolve(outputRoot);
  if (fs.existsSync(path.join(absoluteRoot, "build", "channel_project.json"))) throw new Error("W103 publication is engine-only; channel projects are refused");
  const configPath = path.join(absoluteRoot, CONFIG_RELATIVE);
  const outputConfigPath = path.join(absoluteOutputRoot, CONFIG_RELATIVE);
  const originalBytes = fs.readFileSync(configPath);
  const config = JSON.parse(originalBytes.toString("utf8"));
  validateConfig(config);
  const authorization = readAuthorization(absoluteRoot);
  const treeBefore = computeCurrentEngineTreeHash(absoluteRoot);
  const accepted = runAcceptance(absoluteRoot, runCommand);
  const treeAfter = computeCurrentEngineTreeHash(absoluteRoot);
  if (treeBefore.hash !== treeAfter.hash) throw new Error("the engine source tree changed while W103 acceptance was running");

  const evidenceBundle = {
    schemaVersion: 1,
    publisher: W103_PUBLISHER_ID,
    workOrderId: W103_WORK_ORDER_ID,
    sourceEngineTree: {algorithm: treeAfter.algorithm, sha256: treeAfter.hash, fileCount: treeAfter.fileCount},
    engineTreeSha256: treeAfter.hash,
    testOutputs: accepted.outputs,
    fixtureProof: {
      schemaVersion: accepted.fixtureProof.schemaVersion,
      status: accepted.fixtureProof.status,
      syntheticFixture: accepted.fixtureProof.syntheticFixture,
      evidenceSha256: accepted.fixtureProof.evidenceSha256,
      stageIds: accepted.fixtureProof.stageIds,
      passedStages: accepted.fixtureProof.passedStages,
      // Persist episode ordinals, not EP### literals: engine config must stay episode-neutral (the full proof stays hash-bound via evidenceSha256).
      defaultFlowSelection: {
        ...accepted.fixtureProof.defaultFlowSelection,
        resolutions: accepted.fixtureProof.defaultFlowSelection.resolutions.map(({episode, ...row}) => ({...row, episodeOrdinal: Number(String(episode).slice(2))})),
      },
      w103Checks: accepted.fixtureProof.w103Checks,
      returnedMediaTypes: accepted.fixtureProof.returnedMediaTypes,
      unavailableLibraryRowsExcluded: accepted.fixtureProof.unavailableLibraryRowsExcluded,
      unverifiedPoolCandidateNotSelected: accepted.fixtureProof.unverifiedPoolCandidateNotSelected,
      appliedCandidateBytesPersisted: accepted.fixtureProof.appliedCandidateBytesPersisted,
      otherChannelReadRefused: accepted.fixtureProof.otherChannelReadRefused,
      providerStubCallCount: accepted.fixtureProof.providerStubCallCount,
      poolCandidateCount: accepted.fixtureProof.poolCandidateCount,
      censusHash: accepted.fixtureProof.censusHash,
    },
    fixtureProofSha256: accepted.fixtureProof.evidenceSha256,
    s10S16IdentityProof: accepted.identityProof,
    authorization,
  };
  const metadataRightsOutputSha256 = accepted.outputs.metadataLibraryRights.stdoutSha256;
  const canonicalS10S16Evidence = {
    engineTreeSha256: treeAfter.hash,
    identityProof: accepted.identityProof,
    metadataRightsOutputSha256,
  };
  const gate = config.poolFirst.cutoverGate;
  config.poolFirst.selectable = true;
  gate.status = "passed";
  gate.evidenceBundle = evidenceBundle;
  gate.evidenceSha256 = hashCanonical(evidenceBundle);
  gate.canonicalS10S16Gate.status = "passed";
  gate.canonicalS10S16Gate.engineTreeSha256 = treeAfter.hash;
  gate.canonicalS10S16Gate.evidenceSha256 = hashCanonical(canonicalS10S16Evidence);

  if (!SHA256.test(gate.evidenceSha256) || gate.evidenceBundle.engineTreeSha256 !== treeAfter.hash
    || gate.canonicalS10S16Gate.evidenceSha256 !== hashCanonical(canonicalS10S16Evidence)
    || hashCanonical(gate.evidenceBundle) !== gate.evidenceSha256) throw new Error("W103 evidence did not validate before publication");
  if (!fs.readFileSync(configPath).equals(originalBytes)) throw new Error("media_flow.json changed during acceptance; refusing to overwrite it");
  if (absoluteOutputRoot !== absoluteRoot && !fs.readFileSync(outputConfigPath).equals(originalBytes)) throw new Error("shadow media_flow.json does not exactly match the accepted source pins");
  // Engine config is episode-neutral (test_execution_blueprint / test_architecture_regressions run only at release, after this step).
  const episodeLiteral = JSON.stringify(config).match(/EP\d{3}/);
  if (episodeLiteral) throw new Error(`refusing to publish media_flow.json containing the episode literal ${episodeLiteral[0]}`);
  writeJsonAtomic(outputConfigPath, config, {root: absoluteOutputRoot});
  return {status: "passed", selectable: true, evidenceSha256: gate.evidenceSha256, canonicalS10S16EvidenceSha256: gate.canonicalS10S16Gate.evidenceSha256,
    engineTreeSha256: treeAfter.hash, fixtureProofSha256: accepted.fixtureProof.evidenceSha256};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const result = publishMediaFlowGate();
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    process.stderr.write(`W103 publication refused: ${error?.message || "unknown failure"}\n`);
    process.exitCode = 1;
  }
}
