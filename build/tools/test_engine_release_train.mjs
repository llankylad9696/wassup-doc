#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {runEngineRelease} from "./engine_release.mjs";
import {discoverHardeningTests} from "./lib/hardening_test_catalog.mjs";
import {affectedTestArguments, recordCanonicalTestResults, selectAffectedTests} from "./affected_tests.mjs";
import {CRITICAL_TESTS, STRESS_TESTS, planHardeningSuite} from "./lib/hardening_test_catalog.mjs";
import {computeEngineTreeHash, engineTreeEntries, isChannelOwnedPath, isEngineOwnedPath, isRuntimeStatePath} from "./lib/engine_tree.mjs";
import {ensureRuntimeIgnored, quiesceRuntimeState, statusEntries} from "./lib/channel_runtime_state.mjs";
import {GATE_FILES, GATE_FILES_HARDCODED, hashGateFiles} from "./lib/gate_integrity.mjs";
import {activateBuildDelegation, readBuildDelegation} from "./lib/build_delegation.mjs";
import {adoptedEngineRelease} from "./lib/automatic_repair.mjs";
import {resolveGateEvidence} from "./lib/gate_evidence.mjs";
import {sha256, validateProtectedValidationEvidence} from "./protected_validation_evidence.mjs";
import {resolveExactHead} from "../../engine/tests/support/exact_head.mjs";
import {releaseMarkerStatus} from "./lib/release_marker.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";
import {snapshotBytes, inventoryBindings, makeQualificationSuccessor, exactDigest, canonicalQualificationBytes, qualificationDomainDigest, acceptedQualificationIdentity, acceptedQualificationIdentityDigest} from "./lib/provider_qualification_release.mjs";
import {sha256 as providerContractSha256} from "./lib/provider_contracts.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {createReleaseTrainFixture} from "./lib/release_train_fixture.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const suiteStartedAt = Date.now();
const tempRoot = makeTestTempDir("engine-release-train-");
const {setAdoptedQualification, preserveQualificationFixtureBytes, engineRoot, channelRoot, testsRun, qualificationInputPaths, fixtureEpisode, priorFixtureEpisode, git, gitBytes, write, commit, tagRelease, commitRelease, fetchExactReleaseTag, seedSyntheticQualificationGenesis, recordRun, adoptReleaseWithStageContext: adoptReleaseWithStageContextRaw, runRelease: runReleaseRaw, seedEngineRepo} = createReleaseTrainFixture({repoRoot, tempRoot});

let runReleaseCount = 0;
function runRelease(options) {
  const started = Date.now();
  try { return runReleaseRaw(options); } finally { console.log(`SECTION runRelease:${++runReleaseCount} ${Date.now() - started}`); }
}
function inlineReleaseTraceSets(root, evidence) {
  const legacy = structuredClone(evidence);
  const {planSha256: _oldPlanSha256, ...planBody} = legacy.testPlan;
  const results = planBody.results.map(row => {
    const identity = row.inputIdentity;
    if (!identity || !Object.hasOwn(identity, "traceSetSha256")) return row;
    const traceSet = JSON.parse(fs.readFileSync(path.join(root, "build/releases/tracesets", `${identity.traceSetSha256}.json`), "utf8"));
    const {traceSetSha256: _traceSetSha256, ...legacyIdentity} = identity;
    return {...row, inputIdentity: {...legacyIdentity, inputPaths: traceSet.inputPaths}};
  });
  const inlinePlanBody = {...planBody, results};
  legacy.testPlan = {...inlinePlanBody, planSha256: sha256(inlinePlanBody)};
  return legacy;
}
let adoptionCount = 0;
function adoptReleaseWithStageContext(...args) {
  const started = Date.now();
  try { return adoptReleaseWithStageContextRaw(...args); } finally { console.log(`SECTION adoptReleaseWithStageContext:${++adoptionCount} ${Date.now() - started}`); }
}

try {
  seedEngineRepo();
  console.log(`SECTION seedEngineRepo ${Date.now() - suiteStartedAt}`);
  const first = runRelease();
  assert.equal(first.status, "created");
  assert.equal(releaseMarkerStatus(engineRoot).active, false, "successful engine:release removes its marker on exit");
  assert.equal(first.evidence.stressRequired, true, "the first release exercises stress coverage as the baseline");
  assert.deepEqual(first.evidence.suites.map(row => row.mode), ["critical", "all", "stress"]);
  assert.match(first.evidence.suites.find(row => row.mode === "critical")?.outputSha256 || "", /^[a-f0-9]{64}$/,
    "release evidence must bind a normalized digest of the actual critical-suite output");
  assert.match(first.tagCommand, /^git tag -a engine-release-[0-9a-f]{64}-[0-9a-f]{64} -m/);
  assert.ok(testsRun.some(row => row.args.some(value => value.endsWith("test_fixture.mjs"))), "change-targeted tests run before protected suites");
  assert.ok(testsRun.some(row => row.args.includes("--stress")), "the initial release runs the baseline stress suite");
  const firstTraceSetDigests = [...new Set(first.evidence.testPlan.results.map(row => row.inputIdentity?.traceSetSha256).filter(Boolean))];
  first.evidence = inlineReleaseTraceSets(engineRoot, first.evidence);
  for (const digest of firstTraceSetDigests) fs.rmSync(path.join(engineRoot, "build/releases/tracesets", `${digest}.json`), {force: true});
  write(engineRoot, first.releaseFile, `${JSON.stringify(first.evidence, null, 2)}\n`);
  assert(first.evidence.testPlan.results.every(row => Array.isArray(row.inputIdentity.inputPaths) && !Object.hasOwn(row.inputIdentity, "traceSetSha256")),
    "the generation-zero channel release exercises legacy inline test input paths");
  commitRelease(engineRoot, first, "record fixture release evidence");
  assert.throws(() => runRelease(), /release tag .* is missing or is not annotated/, "committed suite-shaped evidence is not reusable until its annotated tag validates it");
  tagRelease(engineRoot, first);
  const firstTagCommit=git(engineRoot,"rev-parse",`refs/tags/${first.tagName}^{commit}`);
  const taggedProjection=gitBytes(engineRoot,"show",`${firstTagCommit}:build/audit/provider_qualification_release.json`),packagedProjection=Buffer.from(first.evidence.qualificationProjection,"base64");
  assert.deepEqual(taggedProjection,packagedProjection,"tagged projection preserves the exact protected evidence bytes");
  assert.equal(crypto.createHash("sha256").update(taggedProjection).digest("hex"),first.evidence.qualificationBinding.projectionDigest);
  assert.equal(computeEngineTreeHash(engineRoot,`${first.tagName}^{commit}`).hash,first.engineTreeHash,"projection packaging does not change engine-tree identity");
  assert.equal(first.evidence.qualificationProjection.includes("synthetic-raw-receipt-sentinel"),false,"protected evidence contains no raw receipt sentinel");
  activateBuildDelegation({root: engineRoot, actor: "agent", authorizedBy: "user", userStatement: "The user authorizes adopting this released engine baseline.", episode: fixtureEpisode, reason: "Fixture authorization covers adoption of this released engine baseline.", capabilities: ["protected-gate-repin"]});
  const releaseEvidenceFile = path.join(engineRoot, first.releaseFile);
  const forgedEvidence = structuredClone(first.evidence);
  forgedEvidence.suites.find(row => row.mode === "critical").outputSha256 = "0".repeat(64);
  forgedEvidence.suiteResultsHash = sha256(forgedEvidence.suites);
  write(engineRoot, path.relative(engineRoot, releaseEvidenceFile), `${JSON.stringify(forgedEvidence, null, 2)}\n`);
  commitRelease(engineRoot, first, "fixture forged release evidence");
  git(engineRoot, "tag", "-d", first.tagName);
  tagRelease(engineRoot, {...first, evidence: forgedEvidence});
  const forgedAdoption = adoptReleaseWithStageContext(engineRoot);
  assert.notEqual(forgedAdoption.status, 0, "a lane-created passing JSON record and unsigned annotated tag cannot substitute for a matching rerun of the protected critical suite");
  assert.match(`${forgedAdoption.stdout}\n${forgedAdoption.stderr}`, /critical.*(digest|output)|suite.*(digest|output)/i);
  write(engineRoot, path.relative(engineRoot, releaseEvidenceFile), `${JSON.stringify(first.evidence, null, 2)}\n`);
  commitRelease(engineRoot, first, "restore fixture release evidence");
  git(engineRoot, "tag", "-d", first.tagName);
  tagRelease(engineRoot, first);
  seedSyntheticQualificationGenesis(engineRoot, first, git(engineRoot, "rev-parse", `${first.tagName}^{commit}`));
  const criticalRunMarker = path.join(engineRoot, "build/runtime/critical-runs.txt");
  const criticalRunsBeforeAdopt = fs.readFileSync(criticalRunMarker, "utf8").trim().split(/\r?\n/).filter(Boolean).length;
  const adoption = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/production_mode.mjs"), "--adopt-release", "--episode", fixtureEpisode], {cwd: engineRoot, encoding: "utf8", windowsHide: true, shell: false, env: {...process.env, CRITICAL_RUN_MARKER: criticalRunMarker, PRODUCTION_AGENT: "agent", CI: "1", NODE_NO_WARNINGS: "1"}});
  assert.equal(adoption.status, 0, `${adoption.stdout}\n${adoption.stderr}`);
  assert.match(adoption.stdout, /no re-pin needed/, "an already-pinned fixture release uses delegated adoption after independently replaying the critical suite");
  assert.equal(fs.readFileSync(criticalRunMarker, "utf8").trim().split(/\r?\n/).filter(Boolean).length, criticalRunsBeforeAdopt + 1, "release adoption independently reruns the protected critical suite");

  const adoptionPath=path.join(engineRoot,"build/runtime/engine_release_adoption.json"),adoptionBeforeTamper=fs.readFileSync(adoptionPath),installedProjectionPath=path.join(engineRoot,"build/audit/provider_qualification_release.json"),installedProjection=fs.readFileSync(installedProjectionPath);
  fs.writeFileSync(installedProjectionPath,Buffer.concat([installedProjection,Buffer.from("tamper")]));
  const tamperedAdoption=spawnSync(process.execPath,[path.join(repoRoot,"build/tools/production_mode.mjs"),"--adopt-release","--episode",fixtureEpisode],{cwd:engineRoot,encoding:"utf8",windowsHide:true,shell:false,env:{...process.env,PRODUCTION_AGENT:"agent",CI:"1",NODE_NO_WARNINGS:"1"}});
  assert.notEqual(tamperedAdoption.status,0,"installed projection tampering is refused");
  assert.deepEqual(fs.readFileSync(adoptionPath),adoptionBeforeTamper,"failed adoption preserves the prior adoption record");
  fs.writeFileSync(installedProjectionPath,installedProjection);

  testsRun.length = 0;
  const reused = runRelease();
  assert.equal(reused.status, "reused", "an identical engine tree reuses the release evidence without rerunning suites");
  assert.equal(reused.evidence.sourceCommit, first.sourceCommit, "reuse retains the original release commit as provenance");
  assert.equal(testsRun.length, 0);
  write(engineRoot, "src/uncommitted.mjs", "export const dirty = true;\n");
  assert.throws(() => runRelease(), /permits only the qualification projection candidate/, "release validation refuses unrelated uncommitted source changes");
  fs.rmSync(path.join(engineRoot, "src/uncommitted.mjs"), {force: true});

  const baselineHash = first.engineTreeHash;
  write(engineRoot, "production/CHANNEL_PROFILE.md", "# channel-owned customization\n");
  commit(engineRoot, "channel-owned file update");
  assert.equal(computeEngineTreeHash(engineRoot, "HEAD").hash, baselineHash, "channel-owned changes do not invalidate engine evidence");
  assert.equal(runRelease().status, "reused");
  const sameEngineSuccessor=runRelease({successor:true});
  assert.equal(sameEngineSuccessor.status,"created","a valid qualification successor creates a distinct release for the unchanged engine tree");
  assert.equal(sameEngineSuccessor.engineTreeHash,first.engineTreeHash);
  assert.notEqual(sameEngineSuccessor.evidence.qualificationBinding.projectionDigest,first.evidence.qualificationBinding.projectionDigest);
  commitRelease(engineRoot,sameEngineSuccessor,"record same-engine qualification successor");
  tagRelease(engineRoot,sameEngineSuccessor);
  const successorCriticalRunMarker = path.join(engineRoot, "build/runtime/successor-critical-runs.txt");
  const successorCriticalRunsBeforeAdopt = fs.existsSync(successorCriticalRunMarker)
    ? fs.readFileSync(successorCriticalRunMarker, "utf8").trim().split(/\r?\n/).filter(Boolean).length
    : 0;
  const successorGateManifestBefore = JSON.parse(fs.readFileSync(path.join(engineRoot, "build/gate_manifest.json"), "utf8"));
  const sameEngineAdoption=adoptReleaseWithStageContext(engineRoot, {criticalRunMarker: successorCriticalRunMarker});
  assert.equal(sameEngineAdoption.status,0,`${sameEngineAdoption.stdout}\n${sameEngineAdoption.stderr}`);
  const adoptedQualificationBytes=fs.readFileSync(path.join(engineRoot,"build/audit/provider_qualification_release.json"));
  const adoptedQualificationRecordBytes=fs.readFileSync(path.join(engineRoot,"build/runtime/engine_release_adoption.json"));
  setAdoptedQualification({
    engineTreeHash:computeEngineTreeHash(engineRoot,"HEAD").hash,
    projectionBytes:adoptedQualificationBytes,
    binding:sameEngineSuccessor.evidence.qualificationBinding,
    adoptionDigest:JSON.parse(adoptedQualificationRecordBytes.toString("utf8")).acceptedIdentityDigest,
  });
  assert.match(sameEngineAdoption.stdout, /1 protected file\(s\) re-pinned/, "same-engine successor adoption re-pins the changed protected channel profile");
  const successorGateManifestAfter = JSON.parse(fs.readFileSync(path.join(engineRoot, "build/gate_manifest.json"), "utf8"));
  const repinnedPaths = GATE_FILES_HARDCODED.filter(relative => successorGateManifestBefore.files[relative] !== successorGateManifestAfter.files[relative]);
  assert.deepEqual(repinnedPaths, ["production/CHANNEL_PROFILE.md"], "same-engine successor re-pins exactly the deliberately changed protected profile");
  assert.notEqual(successorGateManifestBefore.files["production/CHANNEL_PROFILE.md"], successorGateManifestAfter.files["production/CHANNEL_PROFILE.md"]);
  assert.equal(successorGateManifestAfter.files["production/CHANNEL_PROFILE.md"], hashGateFiles(engineRoot)["production/CHANNEL_PROFILE.md"]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(engineRoot,"build/runtime/engine_release_adoption.json"),"utf8")).highestAcceptedQualificationGeneration,1);
  assert.equal(fs.readFileSync(successorCriticalRunMarker, "utf8").trim().split(/\r?\n/).filter(Boolean).length, successorCriticalRunsBeforeAdopt + 1, "same-engine successor adoption independently reruns the protected critical suite exactly once");
  write(engineRoot, "production/CHANNEL_PROFILE.md", "# Fixture channel\n");
  commit(engineRoot, "restore engine channel input after reuse check");

  write(engineRoot, "build/stage_journal.json", "{\"history\":[{\"stage\":\"S01\"}]}\n");
  commit(engineRoot, "runtime journal update");
  assert.equal(computeEngineTreeHash(engineRoot, "HEAD").hash, baselineHash, "runtime state changes do not alter the engine tree hash");
  assert.equal(isRuntimeStatePath("build/stage_journal.json", engineRoot), true);
  assert.equal(isEngineOwnedPath("build/stage_journal.json", engineRoot), false);
  const adoptedProjectionBytes=Buffer.from(sameEngineSuccessor.evidence.qualificationProjection,"base64");
  const qualificationProjectionPath=path.join(engineRoot,"build/audit/provider_qualification_release.json");
  fs.writeFileSync(qualificationProjectionPath,adoptedProjectionBytes);
  assert.deepEqual(fs.readFileSync(qualificationProjectionPath),adoptedProjectionBytes,"reuse fixture presents the exact adopted generation-one projection bytes");
  assert.equal(exactDigest(adoptedProjectionBytes),sameEngineSuccessor.evidence.qualificationBinding.projectionDigest,"reuse fixture projection digest matches the adopted generation-one binding");
  testsRun.length = 0;
  assert.equal(runRelease({qualificationProjectionBytes:adoptedProjectionBytes}).status, "reused");
  assert.equal(testsRun.length, 0, "generation-one release reuse does not rerun validation suites");

  write(engineRoot, "src/core.mjs", "export const engine = 2;\n");
  commit(engineRoot, "engine source update");
  const changedHash = computeEngineTreeHash(engineRoot, "HEAD").hash;
  assert.notEqual(changedHash, baselineHash);
  assert.throws(() => validateProtectedValidationEvidence(first.evidence, {root: engineRoot, engineTreeHash: changedHash}), /engine tree hash does not match/);
  testsRun.length = 0;
  write(engineRoot, "build/runtime/provider_watch/conflict.json", "engine runtime value\n");
  git(engineRoot, "add", "-f", "build/runtime/provider_watch/conflict.json");
  write(engineRoot, "build/runtime/provider_watch/incoming-only.json", "must not enter channel runtime\n");
  git(engineRoot, "add", "-f", "build/runtime/provider_watch/incoming-only.json");
  commit(engineRoot, "track legacy runtime fixture path");
  assert.throws(() => runRelease({beforeRelease: (_root, candidate) => git(engineRoot, "add", "-f", "--", "build/audit/provider_qualification_release.json")}), /staged changes/, "a staged qualification candidate is refused");
  git(engineRoot, "reset", "--", "build/audit/provider_qualification_release.json");
  const generationOneAdoptionBytes=fs.readFileSync(adoptionPath),generationOneAdoption=JSON.parse(generationOneAdoptionBytes.toString("utf8"));
  assert.match(generationOneAdoption.acceptedIdentityDigest,/^[a-f0-9]{64}$/,"generation-one predecessor uses the canonical accepted-identity digest");
  const generationTwoSnapshot=JSON.parse(adoptedProjectionBytes.toString("utf8"));
  generationTwoSnapshot.generation=2;
  generationTwoSnapshot.validatorEngineTreeHash=changedHash;
  generationTwoSnapshot.predecessor={generation:1,digest:sameEngineSuccessor.evidence.qualificationBinding.projectionDigest,adoptionDigest:generationOneAdoption.acceptedIdentityDigest};
  const generationTwoProjectionBytes=snapshotBytes(generationTwoSnapshot);
  let frozenCandidate = null, tamperedOnce = false;
  assert.throws(() => runRelease({successor:true, qualificationGeneration:2, qualificationValidatorEngineTreeHash:changedHash, qualificationPredecessor:generationTwoSnapshot.predecessor, qualificationProjectionBytes:generationTwoProjectionBytes, runTest: (executable, args, options) => {
    const result = recordRun(executable, args, options);
    if (!tamperedOnce) {
      const candidate = path.join(engineRoot, "build/audit/provider_qualification_release.json");
      frozenCandidate = fs.readFileSync(candidate);
      fs.appendFileSync(candidate, "tamper");
      tamperedOnce = true;
    }
    return result;
  }}), /candidate changed during validation/, "candidate bytes are frozen for the release invocation");
  assert.ok(tamperedOnce);
  fs.writeFileSync(path.join(engineRoot, "build/audit/provider_qualification_release.json"), frozenCandidate);
  const second = runRelease({successor:true});
  assert.equal(second.status, "created");
  assert.equal(second.evidence.stressRequired, false, `ordinary source changes do not force stress reruns: ${JSON.stringify({previousRelease: second.evidence.previousRelease, changedPaths: second.evidence.changedPaths, stressChangedPaths: second.evidence.stressChangedPaths})}`);
  assert.equal(second.evidence.suites.find(row => row.mode === "stress").status, "not-required");
  assert.ok(!testsRun.some(row => row.args.includes("--stress")), "stress validation runs only when the declared path set changes");
  commitRelease(engineRoot, second, "record second fixture release evidence");
  tagRelease(engineRoot, second);

  const channelBranch = "channel/fixture";
  fs.mkdirSync(path.dirname(channelRoot), {recursive: true});
  fs.mkdirSync(channelRoot, {recursive: true});
  git(channelRoot, "init", "-b", channelBranch);
  git(channelRoot, "config", "core.longpaths", "true");
  git(channelRoot, "config", "user.name", "Fixture");
  git(channelRoot, "config", "user.email", "fixture@example.invalid");
  git(channelRoot, "config", "core.autocrlf", "true");
  assert.equal(git(channelRoot, "config", "--get", "core.autocrlf"), "true");
  assert.equal(git(channelRoot, "config", "--get", "core.longpaths"), "true");
  preserveQualificationFixtureBytes(channelRoot);
  const engineCommonDir = fs.realpathSync(path.join(engineRoot, ".git"));
  const channelCommonDir = fs.realpathSync(path.join(channelRoot, ".git"));
  assert.notEqual(channelCommonDir, engineCommonDir, "channel fixture uses an independent Git common directory");
  fetchExactReleaseTag(channelRoot, engineRoot, first.tagName);
  git(channelRoot, "checkout", "-B", channelBranch, first.tagName);
  const firstCommit = git(channelRoot, "rev-parse", `${first.tagName}^{commit}`);
  for (const relative of qualificationInputPaths) {
    assert.deepEqual(fs.readFileSync(path.join(channelRoot, relative)), gitBytes(engineRoot, "show", `${firstCommit}:${relative}`), `first checkout preserves exact qualification input bytes for ${relative}`);
  }
  assert.equal(git(channelRoot, "for-each-ref", "--format=%(refname)", "refs/wassup-doc/provider-qualification"), "", "engine qualification refs are not transferred into the channel fixture");
  const channelGateHashes = hashGateFiles(channelRoot);
  const channelGateManifest = {pinnedBy: "user", delegatedApprovals: [], files: Object.fromEntries(GATE_FILES.map(relative => [relative, channelGateHashes[relative]]))};
  write(channelRoot, "build/gate_manifest.json", JSON.stringify(channelGateManifest, null, 2));
  write(channelRoot, "production/CHANNEL_PROFILE.md", "# channel-specific identity\n");
  write(channelRoot, "research/_archive/legacy-plan.md", "channel-owned archive fixture\n");
  write(channelRoot, "build/channel_project.json", JSON.stringify({schemaVersion: 1, slug: "fixture", engineRoot}, null, 2) + "\n");
  channelGateManifest.files["production/CHANNEL_PROFILE.md"] = hashGateFiles(channelRoot)["production/CHANNEL_PROFILE.md"];
  write(channelRoot, "build/gate_manifest.json", JSON.stringify(channelGateManifest, null, 2));
  commit(channelRoot, "channel profile customization");
  const channelPolicy = JSON.parse(fs.readFileSync(path.join(channelRoot, "build/config/engine_tree_policy.json"), "utf8"));
  assert(channelPolicy.channelOwnedPaths.includes("research/_archive/**"), "the archive path is declared explicitly in engine ownership policy");
  assert.equal(isChannelOwnedPath("research/_archive/legacy-plan.md", channelRoot), true, "research archive paths are explicitly channel-owned");
  assert.equal(isEngineOwnedPath("research/_archive/legacy-plan.md", channelRoot), false, "channel-owned archive paths are excluded from guards and protected-file comparisons");
  assert(channelPolicy.channelOwnedPaths.includes("build/gate_evidence/**"), "gate evidence sidecars are channel-owned with the manifest");
  assert.equal(isChannelOwnedPath("build/gate_evidence/example.json", channelRoot), true, "channel gate evidence is excluded from the engine tree");
  assert.equal(isEngineOwnedPath("build/gate_evidence/example.json", channelRoot), false, "channel gate evidence is not an engine release input");
  assert.equal(computeEngineTreeHash(channelRoot, "HEAD").hash, first.engineTreeHash, "channel archive files do not change the engine tree identity");
  write(tempRoot, "channels/registry.json", JSON.stringify({schemaVersion: 1, engine: {root: engineRoot, branch: "engine"}, channels: {fixture: {slug: "fixture", root: channelRoot, engineRoot, branch: channelBranch, engineBranch: "engine"}}}, null, 2));
  assert.notEqual(fs.realpathSync(path.join(channelRoot, ".git")), fs.realpathSync(path.join(engineRoot, ".git")), "channel registration remains in an independent Git repository");
  assert.equal(git(channelRoot, "for-each-ref", "--format=%(refname)", "refs/wassup-doc/provider-qualification"), "", "channel starts without copied qualification refs");
  fetchExactReleaseTag(channelRoot, engineRoot, first.tagName);
  const channelFirstSync = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/channel_sync.mjs"), "--channel", "fixture", "--engine-root", engineRoot, "--release", first.tagName, "--json"], {cwd: tempRoot, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(channelFirstSync.status, 0, `${channelFirstSync.stdout}\n${channelFirstSync.stderr}`);
  const channelFirstCommit = git(engineRoot, "rev-parse", `${first.tagName}^{commit}`);
  for (const relative of [first.releaseFile, "build/audit/provider_qualification_release.json"]) {
    const channelArtifact = path.join(channelRoot, relative);
    assert(fs.statSync(channelArtifact).isFile(), `first tagged artifact is installed before channel generation-zero adoption: ${relative}`);
    assert.deepEqual(fs.readFileSync(channelArtifact), gitBytes(engineRoot, "show", `${channelFirstCommit}:${relative}`), `generation-zero channel sync preserves exact tagged bytes for ${relative}`);
  }
  seedSyntheticQualificationGenesis(channelRoot, first, channelFirstCommit);
  activateBuildDelegation({root: channelRoot, actor: "agent", authorizedBy: "user", userStatement: "The user authorizes adopting this released engine baseline.", episode: fixtureEpisode, reason: "Fixture authorization covers adoption of this released engine baseline.", capabilities: ["protected-gate-repin"]});
  const engineAnchorRef=`refs/wassup-doc/provider-qualification/fixture/${fixtureEpisode}`;
  const engineAnchorOid=git(engineRoot,"rev-parse","--verify",engineAnchorRef);
  const channelGenerationZeroAdoption = adoptReleaseWithStageContext(channelRoot);
  assert.equal(channelGenerationZeroAdoption.status, 0, `${channelGenerationZeroAdoption.stdout}\n${channelGenerationZeroAdoption.stderr}`);
  assert.equal(git(engineRoot,"rev-parse","--verify",engineAnchorRef),engineAnchorOid,"channel generation-zero acceptance leaves the engine anchor unchanged");
  const channelGenerationZeroRecord = JSON.parse(fs.readFileSync(path.join(channelRoot, "build/runtime/engine_release_adoption.json"), "utf8"));
  assert.equal(channelGenerationZeroRecord.highestAcceptedQualificationGeneration, 0);
  assert.equal(channelGenerationZeroRecord.qualificationBinding.projectionDigest, first.evidence.qualificationBinding.projectionDigest);
  fetchExactReleaseTag(channelRoot, engineRoot, sameEngineSuccessor.tagName);
  const channelSuccessorSync = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/channel_sync.mjs"), "--channel", "fixture", "--engine-root", engineRoot, "--release", sameEngineSuccessor.tagName, "--json"], {cwd: tempRoot, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(channelSuccessorSync.status, 0, `${channelSuccessorSync.stdout}\n${channelSuccessorSync.stderr}`);
  const channelSuccessorCommit = git(engineRoot, "rev-parse", `${sameEngineSuccessor.tagName}^{commit}`);
  const successorTraceSets = [...new Set(sameEngineSuccessor.evidence.testPlan.results.map(row => row.inputIdentity?.traceSetSha256).filter(Boolean))]
    .map(digest => `build/releases/tracesets/${digest}.json`);
  assert(successorTraceSets.length > 0, "trace-set release contains content-addressed test input paths");
  for (const relative of [sameEngineSuccessor.releaseFile, "build/audit/provider_qualification_release.json", ...successorTraceSets]) {
    assert.deepEqual(fs.readFileSync(path.join(channelRoot, relative)), gitBytes(engineRoot, "show", `${channelSuccessorCommit}:${relative}`), `generation-one channel sync preserves exact tagged bytes for ${relative}`);
  }
  const channelGenerationOneAdoption = adoptReleaseWithStageContext(channelRoot);
  assert.equal(channelGenerationOneAdoption.status, 0, `${channelGenerationOneAdoption.stdout}\n${channelGenerationOneAdoption.stderr}`);
  assert.equal(git(engineRoot,"rev-parse","--verify",engineAnchorRef),engineAnchorOid,"channel generation-one acceptance leaves the engine anchor unchanged");
  const channelGenerationOneRecord = JSON.parse(fs.readFileSync(path.join(channelRoot, "build/runtime/engine_release_adoption.json"), "utf8"));
  assert.equal(channelGenerationOneRecord.highestAcceptedQualificationGeneration, 1);
  assert.equal(channelGenerationOneRecord.qualificationBinding.projectionDigest, sameEngineSuccessor.evidence.qualificationBinding.projectionDigest);
  assert.deepEqual(channelGenerationOneRecord.qualificationBinding.predecessor, {
    generation: channelGenerationZeroRecord.qualificationBinding.generation,
    digest: channelGenerationZeroRecord.qualificationBinding.projectionDigest,
    adoptionDigest: channelGenerationZeroRecord.acceptedIdentityDigest,
  });
  const adoptionCachePath=path.join(channelRoot,"build/runtime/engine_release_adoption.json");
  fs.rmSync(adoptionCachePath,{force:true});
  const cacheReconstruction=adoptReleaseWithStageContext(channelRoot);
  assert.equal(cacheReconstruction.status,0,`${cacheReconstruction.stdout}\n${cacheReconstruction.stderr}`);
  const reconstructedAdoption=JSON.parse(fs.readFileSync(adoptionCachePath,"utf8"));
  assert.equal(reconstructedAdoption.acceptedIdentityDigest,channelGenerationOneRecord.acceptedIdentityDigest,"exact replay reconstructs a missing cache from the authenticated lineage and installed release");
  assert.equal(reconstructedAdoption.anchorOid,channelGenerationOneRecord.anchorOid,"cache reconstruction retains the authenticated anchor");
  assert.equal(git(channelRoot,"rev-parse","--verify",`refs/wassup-doc/provider-qualification/fixture/${fixtureEpisode}`),channelGenerationOneRecord.anchorOid,"cache reconstruction does not append or move lineage");
  const engineLineagePath=path.join(engineRoot,"research/channel/provider-qualification",`${fixtureEpisode}`,"lineage.jsonl");
  const engineLineageRows=fs.readFileSync(engineLineagePath,"utf8").trimEnd().split("\n").map(line=>JSON.parse(line));
  assert.equal(channelGenerationZeroRecord.acceptedIdentityDigest,engineLineageRows[0].acceptedIdentityDigest,"independent repositories accept the same generation-zero identity");
  assert.equal(channelGenerationOneRecord.acceptedIdentityDigest,engineLineageRows[1].acceptedIdentityDigest,"independent repositories accept the same generation-one identity");
  assert.equal(git(engineRoot,"rev-parse","--verify",engineAnchorRef),engineAnchorOid,"channel generation-zero and generation-one acceptance leaves the engine anchor unchanged");
  commit(channelRoot,"record synthetic channel qualification lineage generation one");
  write(channelRoot, "build/stage_journal.json", "{\"history\":[{\"channel\":true}]}\n");
  write(channelRoot, "build/episode_cursor.json", "{\"stage\":\"S04\"}\n");
  write(channelRoot, "build/runtime/provider_watch/conflict.json", "local channel runtime value\n");
  write(channelRoot, "build/runtime/media-cache/unrelated.bin", "unrelated cache remains in place\n");
  git(channelRoot, "add", "-f", "--", "build/runtime/provider_watch/conflict.json");
  git(channelRoot, "commit", "-m", "track legacy channel runtime fixture");
  write(engineRoot, "build/tools/lib/autopilot_supervisor.mjs", "export const leaseState = 2;\n");
  commit(engineRoot, "supervisor path change without release");
  const untagged = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/channel_sync.mjs"), "--channel", "fixture", "--engine-root", engineRoot, "--json"], {cwd: tempRoot, encoding: "utf8", windowsHide: true, shell: false});
  assert.notEqual(untagged.status, 0, "channel_sync refuses an unreleased engine head by default");
  assert.match(`${untagged.stdout}\n${untagged.stderr}`, /unreleased engine tree/);

  fetchExactReleaseTag(channelRoot, engineRoot, second.tagName);
  const bareTreeSync = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/channel_sync.mjs"), "--channel", "fixture", "--engine-root", engineRoot, "--release", second.engineTreeHash, "--json"], {cwd: tempRoot, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(bareTreeSync.status, 0, `a unique bare tree resolves to its fully verified qualification-bound release: ${bareTreeSync.stdout}\n${bareTreeSync.stderr}`);
  const bareTreeReport = JSON.parse(bareTreeSync.stdout);
  assert.equal(bareTreeReport.status, "synced-overlay");
  assert.ok(bareTreeReport.runtimeStateUntracked > 0, "channel_sync untracks runtime state while applying a released engine");
  const secondTagCommit = git(engineRoot, "rev-parse", `${second.tagName}^{commit}`);
  for (const relative of [second.releaseFile, "build/audit/provider_qualification_release.json"]) {
    assert.deepEqual(fs.readFileSync(path.join(channelRoot, relative)), gitBytes(engineRoot, "show", `${secondTagCommit}:${relative}`), `bare-tree overlay preserves exact tagged bytes for ${relative}`);
  }
  const legacyTag = `engine-release-${second.engineTreeHash}`;
  git(engineRoot, "tag", "-a", legacyTag, "-m", `engineTreeHash=${second.engineTreeHash}`);
  fetchExactReleaseTag(channelRoot, engineRoot, legacyTag);
  const legacySync = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/channel_sync.mjs"), "--channel", "fixture", "--engine-root", engineRoot, "--release", legacyTag, "--json"], {cwd: tempRoot, encoding: "utf8", windowsHide: true, shell: false});
  assert.notEqual(legacySync.status, 0, "legacy single-digest tags are rejected without fallback");
  const treeOnlyTag = `engine-release-${second.engineTreeHash}-${"f".repeat(64)}`;
  git(engineRoot, "tag", "-a", treeOnlyTag, "-m", `engineTreeHash=${second.engineTreeHash}`);
  fetchExactReleaseTag(channelRoot, engineRoot, treeOnlyTag);
  const treeOnlySync = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/channel_sync.mjs"), "--channel", "fixture", "--engine-root", engineRoot, "--release", treeOnlyTag, "--json"], {cwd: tempRoot, encoding: "utf8", windowsHide: true, shell: false});
  assert.notEqual(treeOnlySync.status, 0, "tree-only legacy evidence is rejected without fallback");

  fetchExactReleaseTag(channelRoot, engineRoot, second.tagName);
  const sync = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/channel_sync.mjs"), "--channel", "fixture", "--engine-root", engineRoot, "--release", second.tagName, "--json"], {cwd: tempRoot, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(sync.status, 0, `${sync.stdout}\n${sync.stderr}`);
  const report = JSON.parse(sync.stdout);
  assert.equal(report.status, "up-to-date");
  assert.equal(fs.readFileSync(path.join(channelRoot, "build/stage_journal.json"), "utf8"), "{\"history\":[{\"channel\":true}]}\n", "channel_sync preserves local stage journal state");
  assert.equal(fs.readFileSync(path.join(channelRoot, "build/episode_cursor.json"), "utf8"), "{\"stage\":\"S04\"}\n", "channel_sync preserves the local episode cursor");
  assert.equal(fs.readFileSync(path.join(channelRoot, "research/_archive/legacy-plan.md"), "utf8"), "channel-owned archive fixture\n", "channel_sync preserves archived channel evidence during engine overlay");
  assert.equal(fs.readFileSync(path.join(channelRoot, "build/runtime/provider_watch/conflict.json"), "utf8"), "local channel runtime value\n", "channel_sync preserves an ignored runtime path that collides with a newly tracked release path");
  assert.equal(fs.existsSync(path.join(channelRoot, "build/runtime/provider_watch/incoming-only.json")), false, "channel_sync removes engine runtime files that had no local channel state");
  assert.equal(fs.readFileSync(path.join(channelRoot, "build/runtime/media-cache/unrelated.bin"), "utf8"), "unrelated cache remains in place\n", "channel_sync leaves unrelated ignored runtime data in place without copying it");
  assert.equal(git(channelRoot, "ls-files", "build/runtime/provider_watch/conflict.json"), "", "the incoming colliding runtime path is removed from the channel index");
  assert.equal(git(channelRoot, "ls-files", "build/runtime/provider_watch/incoming-only.json"), "", "incoming-only runtime paths are removed from the channel index");
  assert.ok(statusEntries(channelRoot).every(item => item.runtime), "channel_sync leaves only expected runtime index removals");
  assert.equal(git(channelRoot, "branch", "--show-current"), channelBranch);

  testsRun.length = 0;
  const third = runRelease();
  assert.equal(third.status, "created");
  assert.equal(third.evidence.stressRequired, true, "a supervisor path change from the previous release requires stress validation");
  assert.deepEqual(third.evidence.stressChangedPaths, ["build/tools/lib/autopilot_supervisor.mjs"]);
  assert.ok(testsRun.some(row => row.args.includes("--stress")), "a declared supervisor-path change runs stress validation");
  commitRelease(engineRoot, third, "record supervisor release evidence");
  tagRelease(engineRoot, third);
  write(engineRoot, "build/tools/lib/gate_integrity.mjs", "export const protectedFixture = 2;\n");
  commit(engineRoot, "change protected engine gate implementation");
  const runCountBeforeFourth = testsRun.length;
  const fourth = runRelease();
  assert.equal(fourth.status, "created");
  assert.equal(fourth.evidence.stressRequired, false, `a gate implementation change outside the declared stress frontier avoids stress reruns: ${JSON.stringify({previousRelease: fourth.evidence.previousRelease, changedPaths: fourth.evidence.changedPaths, stressChangedPaths: fourth.evidence.stressChangedPaths})}`);
  assert.equal(testsRun.slice(runCountBeforeFourth).some(row => row.args.includes("--stress")), false, "changes outside the declared stress set do not rerun stress validation");
  commitRelease(engineRoot, fourth, "record protected gate release evidence");
  tagRelease(engineRoot, fourth);

  fetchExactReleaseTag(channelRoot, engineRoot, fourth.tagName);
  const finalSync = spawnSync(process.execPath, [path.join(repoRoot, "build/tools/channel_sync.mjs"), "--channel", "fixture", "--engine-root", engineRoot, "--release", fourth.tagName, "--json"], {cwd: tempRoot, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(finalSync.status, 0, `${finalSync.stdout}\n${finalSync.stderr}`);
  assert.equal(JSON.parse(finalSync.stdout).status, "synced-overlay");
  const fourthCommit = git(engineRoot, "rev-parse", `${fourth.tagName}^{commit}`);
  for (const relative of [fourth.releaseFile, "build/audit/provider_qualification_release.json"]) {
    const channelArtifact = path.join(channelRoot, relative);
    assert.equal(fs.statSync(channelArtifact).isFile(), true, `final overlay restores ${relative}`);
    assert.deepEqual(fs.readFileSync(channelArtifact), gitBytes(engineRoot, "show", `${fourthCommit}:${relative}`), `final overlay preserves exact tagged bytes for ${relative}`);
  }
  for (const relative of qualificationInputPaths) {
    assert.deepEqual(fs.readFileSync(path.join(channelRoot, relative)), gitBytes(engineRoot, "show", `${fourthCommit}:${relative}`), `final sync preserves exact qualification input bytes for ${relative}`);
  }
  const digest = value => crypto.createHash("sha256").update(value).digest("hex");
  const finalQualificationProjection = JSON.parse(fs.readFileSync(path.join(channelRoot, "build/audit/provider_qualification_release.json"), "utf8"));
  const rawRegistryBytes = fs.readFileSync(path.join(channelRoot, qualificationInputPaths[0]));
  const rawContractsBytes = fs.readFileSync(path.join(channelRoot, qualificationInputPaths[1]));
  const rawDocsBytes = fs.readFileSync(path.join(channelRoot, qualificationInputPaths[2]));
  const rawPolicyBytes = fs.readFileSync(path.join(channelRoot, qualificationInputPaths[3]));
  assert.equal(finalQualificationProjection.sourceHashes.registry, digest(rawRegistryBytes));
  assert.equal(finalQualificationProjection.sourceHashes.contracts, digest(rawContractsBytes));
  assert.equal(finalQualificationProjection.sourceHashes.docs, digest(rawDocsBytes));
  assert.equal(finalQualificationProjection.policyHash, digest(rawPolicyBytes));
  assert.notEqual(git(channelRoot, "rev-parse", "HEAD"), fourth.evidence.sourceCommit, "channel adoption targets a merge commit with a different SHA");

  assert.equal(computeEngineTreeHash(channelRoot, "HEAD").hash, fourth.engineTreeHash, "channel-owned customization and runtime state leave the release engine tree hash unchanged");
  const channelProtectedHashes = hashGateFiles(channelRoot);
  const protectedHashMismatches = GATE_FILES_HARDCODED.filter(relative => isEngineOwnedPath(relative, channelRoot) && fourth.evidence.protectedFiles[relative] !== channelProtectedHashes[relative]);
  assert.deepEqual(protectedHashMismatches, [], `channel engine-owned protected files should match release evidence: ${JSON.stringify(protectedHashMismatches.slice(0, 5).map(relative => ({relative, release: fourth.evidence.protectedFiles[relative], channel: channelProtectedHashes[relative]})))}`);
  const runCountBeforeAdopt = testsRun.length;
  const gateAdoption = adoptReleaseWithStageContext(channelRoot);
  assert.equal(gateAdoption.status, 0, `${gateAdoption.stdout}\n${gateAdoption.stderr}`);
  assert.equal(git(engineRoot,"rev-parse","--verify",engineAnchorRef),engineAnchorOid,"later channel acceptance leaves the engine qualification anchor unchanged");
  assert.match(gateAdoption.stdout, /2 protected file\(s\) re-pinned/);
  assert.equal(testsRun.length, runCountBeforeAdopt, "release adoption reuses validation results without invoking suites again");
  const adoptedManifest = JSON.parse(fs.readFileSync(path.join(channelRoot, "build/gate_manifest.json"), "utf8"));
  assert.equal(adoptedManifest.pinnedBy, "agent");
  assert.equal(adoptedManifest.authority, "delegated-by-user");
  assert.equal(adoptedManifest.delegationId, readBuildDelegation(channelRoot).delegationId);
  assert.equal(resolveGateEvidence(channelRoot, adoptedManifest.delegatedApprovals.at(-1).validationEvidenceHash).engineTreeHash, fourth.engineTreeHash);
  assert.deepEqual(adoptedManifest.delegatedApprovals.at(-1).affectedProtectedState.map(row => row.file).sort(), ["build/tools/lib/autopilot_supervisor.mjs", "build/tools/lib/gate_integrity.mjs"]);
  // The channel's own protected files (CHANNEL_PROFILE.md above) differ from the engine's copies; adoption is still
  // recognized, otherwise no engine-defect repair retry can ever fire in a real channel (2026-09-26).
  write(channelRoot, "build/production_mode.json", JSON.stringify({episode: fixtureEpisode}, null, 2) + "\n");
  assert.equal(adoptedEngineRelease(channelRoot)?.engineTreeHash, fourth.engineTreeHash, "an adopted release is recognized despite channel-owned protected files");

  const selectedPath = fourth.releaseFile;
  const projectionPath = "build/audit/provider_qualification_release.json";
  const gatePath = "build/gate_manifest.json";
  const ledgerPath = `research/channel/provider-qualification/${fixtureEpisode}/lineage.jsonl`;
  const legacyPath = `build/releases/${fourth.engineTreeHash}.json`;
  const flipHash = value => (value[0] === "0" ? "1" : "0") + value.slice(1);
  const assertRecognized = () => {
    const recognized = adoptedEngineRelease(channelRoot);
    assert.equal(recognized?.engineTreeHash, fourth.engineTreeHash);
    assert.equal(recognized?.sourceCommit, fourth.evidence.sourceCommit);
    assert.equal(recognized?.tagName, fourth.tagName);
    assert.equal(recognized?.evidencePath, fourth.releaseFile);
  };
  assertRecognized();

  const productionModeFile = path.join(channelRoot, "build/production_mode.json");
  const originalProductionModeBytes = fs.readFileSync(productionModeFile);
  try {
    fs.rmSync(productionModeFile);
    assert.equal(adoptedEngineRelease(channelRoot), null);
  } finally {
    write(channelRoot, "build/production_mode.json", originalProductionModeBytes);
  }
  assertRecognized();

  const docsAuditPath = "build/config/provider_docs_audit.json";
  const docsAuditFile = path.join(channelRoot, docsAuditPath);
  const originalDocsAuditBytes = fs.readFileSync(docsAuditFile);
  try {
    write(channelRoot, docsAuditPath, Buffer.concat([originalDocsAuditBytes, Buffer.from(" ", "ascii")]));
    assert.equal(adoptedEngineRelease(channelRoot), null);
  } finally {
    write(channelRoot, docsAuditPath, originalDocsAuditBytes);
  }
  assertRecognized();

  const selectedEvidenceBytes = fs.readFileSync(path.join(channelRoot, selectedPath));
  const selectedEvidence = JSON.parse(selectedEvidenceBytes.toString("utf8"));
  const actualProjectionDigest = fourth.evidence.qualificationBinding.projectionDigest;
  const decoyPath = `build/releases/${fourth.engineTreeHash}.${flipHash(actualProjectionDigest)}.json`;
  const decoyFile = path.join(channelRoot, decoyPath);
  const priorDecoyBytes = fs.existsSync(decoyFile) ? fs.readFileSync(decoyFile) : null;
  try {
    const decoyEvidence = {...selectedEvidence, qualificationBinding: {...selectedEvidence.qualificationBinding, projectionDigest: flipHash(actualProjectionDigest)}};
    write(channelRoot, decoyPath, `${JSON.stringify(decoyEvidence, null, 2)}\n`);
    assertRecognized();
  } finally {
    if (priorDecoyBytes) write(channelRoot, decoyPath, priorDecoyBytes);
    else fs.rmSync(decoyFile, {force: true});
  }
  assertRecognized();

  const selectedFile = path.join(channelRoot, selectedPath);
  const legacyFile = path.join(channelRoot, legacyPath);
  const priorLegacyBytes = fs.existsSync(legacyFile) ? fs.readFileSync(legacyFile) : null;
  try {
    write(channelRoot, legacyPath, selectedEvidenceBytes);
    fs.rmSync(selectedFile);
    assert.equal(adoptedEngineRelease(channelRoot), null);
  } finally {
    write(channelRoot, selectedPath, selectedEvidenceBytes);
    if (priorLegacyBytes) write(channelRoot, legacyPath, priorLegacyBytes);
    else fs.rmSync(legacyFile, {force: true});
  }
  assertRecognized();

  const projectionFile = path.join(channelRoot, projectionPath);
  const originalProjectionBytes = fs.readFileSync(projectionFile);
  try {
    write(channelRoot, projectionPath, Buffer.concat([originalProjectionBytes, Buffer.from(" ", "ascii")]));
    assert.equal(adoptedEngineRelease(channelRoot), null);
  } finally {
    write(channelRoot, projectionPath, originalProjectionBytes);
  }
  assertRecognized();

  const originalDigest = selectedEvidence.qualificationBinding.projectionDigest;
  try {
    const changed = {...selectedEvidence, qualificationBinding: {...selectedEvidence.qualificationBinding, projectionDigest: flipHash(originalDigest)}};
    write(channelRoot, selectedPath, `${JSON.stringify(changed, null, 2)}\n`);
    assert.equal(adoptedEngineRelease(channelRoot), null);
  } finally {
    write(channelRoot, selectedPath, selectedEvidenceBytes);
  }
  assertRecognized();

  const originalReleaseIdentityHash = selectedEvidence.releaseIdentityHash;
  try {
    const changed = {...selectedEvidence, releaseIdentityHash: flipHash(originalReleaseIdentityHash)};
    write(channelRoot, selectedPath, `${JSON.stringify(changed, null, 2)}\n`);
    assert.equal(adoptedEngineRelease(channelRoot), null);
  } finally {
    write(channelRoot, selectedPath, selectedEvidenceBytes);
  }
  assertRecognized();

  const tagRef = `refs/tags/${fourth.tagName}`;
  const savedTagOid = git(channelRoot, "rev-parse", "--verify", tagRef);
  const objectFormat = git(channelRoot, "rev-parse", "--show-object-format");
  const zeroOid = "0".repeat(objectFormat === "sha256" ? 64 : 40);
  try {
    git(channelRoot, "update-ref", "-d", tagRef, savedTagOid);
    assert.equal(adoptedEngineRelease(channelRoot), null);
  } finally {
    git(channelRoot, "update-ref", tagRef, savedTagOid, zeroOid);
    assert.equal(git(channelRoot, "rev-parse", "--verify", tagRef), savedTagOid);
  }
  assertRecognized();

  const ledgerFile = path.join(channelRoot, ledgerPath);
  const originalLedgerBytes = fs.readFileSync(ledgerFile);
  try {
    fs.rmSync(ledgerFile);
    assert.equal(adoptedEngineRelease(channelRoot), null);
  } finally {
    write(channelRoot, ledgerPath, originalLedgerBytes);
  }
  assertRecognized();

  try {
    const rows = originalLedgerBytes.toString("utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    const last = rows.at(-1);
    last.acceptedIdentity.projectionDigest = flipHash(last.acceptedIdentity.projectionDigest);
    write(channelRoot, ledgerPath, `${rows.map(row => JSON.stringify(row)).join("\n")}\n`);
    assert.equal(adoptedEngineRelease(channelRoot), null);
  } finally {
    write(channelRoot, ledgerPath, originalLedgerBytes);
  }
  assertRecognized();

  const engineOwnedPath = "build/tools/lib/autopilot_supervisor.mjs";
  assert.ok(fourth.evidence.protectedFiles[engineOwnedPath]);
  assert.equal(isEngineOwnedPath(engineOwnedPath, channelRoot), true);
  const gateFile = path.join(channelRoot, gatePath);
  const originalGateBytes = fs.readFileSync(gateFile);
  try {
    const manifest = JSON.parse(originalGateBytes.toString("utf8"));
    manifest.files[engineOwnedPath] = flipHash(manifest.files[engineOwnedPath]);
    write(channelRoot, gatePath, `${JSON.stringify(manifest, null, 2)}\n`);
    assert.equal(adoptedEngineRelease(channelRoot), null);
  } finally {
    write(channelRoot, gatePath, originalGateBytes);
  }
  assertRecognized();

  const channelOwnedPath = "production/CHANNEL_PROFILE.md";
  const currentManifest = JSON.parse(fs.readFileSync(gateFile, "utf8"));
  assert.equal(isChannelOwnedPath(channelOwnedPath, channelRoot), true);
  assert.notEqual(currentManifest.files[channelOwnedPath], fourth.evidence.protectedFiles[channelOwnedPath]);
  assert.equal(git(engineRoot, "rev-parse", "--verify", engineAnchorRef), engineAnchorOid);
  assertRecognized();

  const selection = selectAffectedTests(engineRoot, ["src/core.mjs"]);
  assert.deepEqual(selection.tests, ["build/tools/test_fixture.mjs"], "affected test selection combines path overrides with import discovery");
  // Adoption replays this suite in a channel checkout, which carries no plan/ director tests; scope
  // the real override map to tests present in this root so the build/ fixture mappings stay checked.
  const repoMap = JSON.parse(fs.readFileSync(path.join(repoRoot, "build/config/affected_tests.json"), "utf8"));
  repoMap.mappings = repoMap.mappings.map(row => ({...row, tests: row.tests.filter(test => fs.existsSync(path.join(repoRoot, test)))}));
  for (const [fixture, test] of [
    ["build/fixtures/orders/W37/W37-ADAPT.report.md", "build/tools/test_channel_standards.mjs"],
    ["build/fixtures/orders/W63/catalog_inventory.json", "build/tools/test_hyperframes_catalog.mjs"],
    ["build/tools/test_capability_lease_fingerprint.mjs", "build/tools/test_capability_lease_fingerprint.mjs"],
    ["build/tools/test_release_marker.mjs", "build/tools/test_release_marker.mjs"],
  ]) assert(selectAffectedTests(repoRoot, [fixture], {map: repoMap}).tests.includes(test), `${fixture} selects its owning regression ${test}`);
  assert.deepEqual(affectedTestArguments("build/tools/test_execution_blueprint.mjs"), ["--temp-map-projection"], "targeted blueprint tests use an isolated map projection");
  assert.deepEqual(affectedTestArguments("build/tools/test_provider_contracts.mjs"), [], "unconfigured test entrypoints retain their ordinary invocation");
  console.log(`test_engine_release_train: PASS (wallMs=${Date.now() - suiteStartedAt}; content-addressed reuse, validate-once adoption, stress gating, release tag sync, runtime isolation, affected tests)`);
} finally {
  removeTempDirSafe(tempRoot, {allowedRoot: process.env.TQP_TEST_TEMP_ROOT || os.tmpdir()});
}
