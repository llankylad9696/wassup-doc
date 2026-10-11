#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import {createTestRuntime} from "./lib/contained_temp.mjs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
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

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const suiteStartedAt = Date.now();
const trainRuntime = createTestRuntime(repoRoot, "engine-release-train");
const tempRoot = trainRuntime.directory;
const engineRoot = path.join(tempRoot, "engine");
const channelRoot = path.join(tempRoot, "channels", "fixture");
const testsRun = [];
let adoptedQualification = null;
const qualificationCandidatesByTree = new Map();
const qualificationInputPaths = [
  "build/config/provider_registry.json",
  "build/config/provider_contracts.json",
  "build/config/provider_docs_audit.json",
  "build/config/provider_qualification_policy.json",
];
const firstFixtureEpisode = FIXTURE_RANGE_LABEL.split("-")[0];
const fixtureEpisode = assertFixtureEpisode(`EP${Number(firstFixtureEpisode.slice(2)) + 1}`);
const priorFixtureEpisode = assertFixtureEpisode(firstFixtureEpisode);
assert.ok(GATE_FILES_HARDCODED.includes(".gitattributes"), "checkout byte-normalization rules are protected engine inputs");

// This suite intentionally replays several release/adoption cases against the
// same fixture repositories. Read-only Git queries are deterministic until a
// mutating command runs; memoising them removes thousands of repeated process
// launches while the epoch bump keeps every assertion tied to current state.
const gitReadCache=new Map(),gitEpoch=new Map();
const gitMutators=new Set(["add","apply","branch","checkout","clean","commit","config","fetch","init","merge","mv","reset","rm","tag","update-index","update-ref","worktree"]);
const gitKey=(root,args)=>`${path.resolve(root)}\0${args.join("\0")}`;
const gitStateToken=root=>{
  const base=path.resolve(root),gitPath=path.join(base,".git"),head=path.join(gitPath,"HEAD"),index=path.join(gitPath,"index"),config=path.join(gitPath,"config"),packed=path.join(gitPath,"packed-refs"),refs=path.join(gitPath,"refs"),tags=path.join(refs,"tags");
  let ref="";try{const value=fs.readFileSync(head,"utf8").trim();if(value.startsWith("ref: "))ref=path.join(gitPath,value.slice(5));}catch{}
  return [head,index,config,packed,refs,tags,ref].map(file=>{try{const stat=fs.statSync(file);return `${file}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;}catch{return `${file}:missing`;}}).join("|");
};

function git(root, ...args) {
  const command=String(args[0]||""),mutating=gitMutators.has(command)&&!(command==="config"&&args.includes("--get"))&&!(command==="branch"&&args.includes("--show-current"));
  const cacheable=!mutating&&(command==="rev-parse"||command==="config"&&args.includes("--get"));
  if(cacheable){const key=gitKey(root,args),entry=gitReadCache.get(key),token=gitStateToken(root);if(entry?.epoch===gitEpoch.get(path.resolve(root))&&entry.token===token)return entry.value;}
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  const value=String(result.stdout || "").trim(),resolved=path.resolve(root);
  if(mutating){gitEpoch.set(resolved,(gitEpoch.get(resolved)||0)+1);for(const key of gitReadCache.keys())if(key.startsWith(`${resolved}\0`))gitReadCache.delete(key);}
  else if(cacheable)gitReadCache.set(gitKey(root,args),{epoch:gitEpoch.get(resolved),token:gitStateToken(root),value});
  return value;
}

function gitBytes(root, ...args) {
  const result=spawnSync("git",args,{cwd:root,encoding:null,windowsHide:true,shell:false,maxBuffer:32*1024*1024});
  if(result.error||result.status!==0)throw new Error(`git ${args.join(" ")} failed: ${result.error?.message||result.status}`);
  return Buffer.from(result.stdout||[]);
}

function write(root, relative, value) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, value);
}

function preserveQualificationFixtureBytes(root) {
  const attributesFile = path.resolve(root, git(root, "rev-parse", "--git-path", "info/attributes"));
  fs.mkdirSync(path.dirname(attributesFile), {recursive: true});
  const existing = fs.existsSync(attributesFile) ? fs.readFileSync(attributesFile) : Buffer.alloc(0);
  const separator = existing.length && existing.at(-1) !== 0x0a ? Buffer.from("\n") : Buffer.alloc(0);
  const rules = Buffer.from(qualificationInputPaths.map(relative => `/${relative} -text\n`).join(""), "utf8");
  fs.writeFileSync(attributesFile, Buffer.concat([existing, separator, rules]));
}

function commit(root, message) {
  git(root, "add", "-A");
  git(root, "commit", "-m", message);
  return git(root, "rev-parse", "HEAD");
}

function tagRelease(root, release) {
  git(root, "tag", "-a", release.tagName, "-m", `engineTreeHash=${release.engineTreeHash}`, "-m", `qualificationProjectionDigest=${release.evidence.qualificationBinding.projectionDigest}`);
}

function commitRelease(root,release,message) {
  const projection="build/audit/provider_qualification_release.json";
  git(root,"add","-f","--",projection,release.releaseFile);
  git(root,"commit","-m",message,"--",projection,release.releaseFile);
}

function fetchExactReleaseTag(root, sourceRoot, tagName) {
  git(root, "fetch", "--no-tags", sourceRoot, `refs/tags/${tagName}:refs/tags/${tagName}`);
  assert.equal(git(root, "rev-parse", `${tagName}^{commit}`), git(sourceRoot, "rev-parse", `${tagName}^{commit}`), `only the exact immutable release tag ${tagName} is fetched`);
}

function seedSyntheticQualificationGenesis(root, release, peeledCommit) {
  const target = {slug: "fixture", episodeId: fixtureEpisode};
  const identity = acceptedQualificationIdentity({binding: release.evidence.qualificationBinding, releaseEvidence: release.evidence});
  const body = {
    schemaVersion: 1,
    sequence: 0,
    target,
    generation: 0,
    acceptedIdentity: identity,
    acceptedIdentityDigest: acceptedQualificationIdentityDigest(identity),
    previousEntryDigest: null,
    releaseEvidence: {
      releaseIdentityHash: release.evidence.releaseIdentityHash,
      tag: release.tagName,
      peeledCommit,
      evidencePath: release.releaseFile,
      projectionPath: "build/audit/provider_qualification_release.json",
    },
  };
  const row = {...body, entryDigest: qualificationDomainDigest("wassup-doc:provider-qualification-ledger-entry:v1", body)};
  const ledgerBytes = Buffer.concat([canonicalQualificationBytes(row), Buffer.from("\n")]);
  const ledgerPath = path.join(root, "research/channel/provider-qualification", `${fixtureEpisode}`, "lineage.jsonl");
  fs.mkdirSync(path.dirname(ledgerPath), {recursive: true});
  fs.writeFileSync(ledgerPath, ledgerBytes);
  const anchor = {
    schemaVersion: 1,
    target,
    sequence: 0,
    entryDigest: row.entryDigest,
    acceptedIdentityDigest: row.acceptedIdentityDigest,
    ledgerByteLength: ledgerBytes.length,
    ledgerSha256: exactDigest(ledgerBytes),
  };
  const anchorBytes = Buffer.concat([Buffer.from("wassup-doc:provider-qualification-anchor:v1\n"), canonicalQualificationBytes(anchor), Buffer.from("\n")]);
  const written = spawnSync("git", ["hash-object", "-w", "--stdin"], {cwd: root, input: anchorBytes, encoding: "utf8", windowsHide: true, shell: false});
  if (written.error || written.status !== 0) throw new Error(`git hash-object qualification fixture anchor failed: ${written.error?.message || written.stderr || written.status}`);
  const oid = String(written.stdout || "").trim();
  const objectFormat = git(root, "rev-parse", "--show-object-format");
  const zeroOid = "0".repeat(objectFormat === "sha256" ? 64 : 40);
  git(root, "update-ref", `refs/wassup-doc/provider-qualification/${target.slug}/${target.episodeId}`, oid, zeroOid);
  git(root, "add", "--", path.relative(root, ledgerPath).replaceAll("\\", "/"));
  commit(root, "seed synthetic qualification lineage genesis");
}

function recordRun(executable, args, options) {
  assert.ok(String(options?.cwd || "").startsWith(tempRoot), `release validation escaped its temporary fixture root: ${options?.cwd}`);
  assert.equal(releaseMarkerStatus(options.cwd).active, true, "engine:release keeps its PID marker active while tests run");
  const result = spawnSync(executable, args, options);
  testsRun.push({executable, args, cwd: options?.cwd || null, exitCode: result.status, error: result.error?.message || null});
  if (result.status === 0 && path.basename(String(args[0] || "")) === "verify_project_hardening.mjs") {
    const root = options.cwd, mode = args.includes("--critical") ? "critical" : args.includes("--stress") ? "stress" : "all";
    const candidateTreeHash = computeEngineTreeHash(root, "HEAD").hash, sourceCommit = git(root, "rev-parse", "HEAD");
    const rows = planHardeningSuite(root, mode).map(name => {
      const test = name.includes("/") ? name.replaceAll("\\", "/") : "build/tools/" + name;
      return {test, candidateTreeHash, sourceCommit, status: "passed",
        outputSha256: crypto.createHash("sha256").update(mode + ":" + test).digest("hex"), sourceIsolation: true};
    });
    recordCanonicalTestResults(root, rows);
  }
  return result;
}

function adoptReleaseWithStageContext(root, {criticalRunMarker = null} = {}) {
  const token = crypto.randomBytes(32).toString("hex");
  const runId = `w383-${crypto.randomBytes(16).toString("hex")}`;
  const journalPath = path.join(root, "build/stage_journal.json");
  const journalExisted = fs.existsSync(journalPath);
  const previousJournal = journalExisted ? fs.readFileSync(journalPath) : null;
  try {
    write(root, "build/stage_journal.json", JSON.stringify({
      schemaVersion: 1,
      active: {
        [runId]: {
          runId,
          updatedAt: new Date().toISOString(),
          pid: process.pid,
          details: {internalTokenHash: sha256(token)},
        },
      },
      history: [],
    }) + "\n");
    return spawnSync(process.execPath, [path.join(repoRoot, "build/tools/production_mode.mjs"), "--adopt-release", "--episode", fixtureEpisode], {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      shell: false,
      env: {
        ...process.env,
        PRODUCTION_AGENT: "agent",
        STAGE_RUN_ID: runId,
        PIPELINE_INTERNAL_TOKEN: token,
        CI: "1",
        NODE_NO_WARNINGS: "1",
        ...(criticalRunMarker ? {CRITICAL_RUN_MARKER: criticalRunMarker} : {}),
      },
    });
  } finally {
    if (journalExisted) fs.writeFileSync(journalPath, previousJournal);
    else fs.rmSync(journalPath, {force: true});
  }
}

function runRelease({root = engineRoot, run = recordRun, runTest = recordRun, beforeRelease = null, successor = false, qualificationProjectionBytes = null, qualificationGeneration = null, qualificationValidatorEngineTreeHash = null, qualificationPredecessor = null} = {}) {
  const tree=computeEngineTreeHash(root,"HEAD").hash;
  const digest=value=>crypto.createHash("sha256").update(value).digest("hex");
  const registryBytes=fs.readFileSync(path.join(root,"build/config/provider_registry.json"));
  const contractsBytes=fs.readFileSync(path.join(root,"build/config/provider_contracts.json"));
  const docsBytes=fs.readFileSync(path.join(root,"build/config/provider_docs_audit.json"));
  const policyBytes=fs.readFileSync(path.join(root,"build/config/provider_qualification_policy.json"));
  const registry=JSON.parse(registryBytes.toString("utf8")),contracts=JSON.parse(contractsBytes.toString("utf8")),inventory=inventoryBindings(registry,contracts);
  const receiptByteHashes=inventory.map(({providerId})=>({providerId,hash:null})).sort((a,b)=>a.providerId.localeCompare(b.providerId));
  const snapshot={schemaVersion:2,sourceKind:"W287",target:{slug:"fixture",episodeId:fixtureEpisode},generation:0,predecessor:{generation:null,digest:null,adoptionDigest:null},inventoryHash:digest(JSON.stringify(inventory)),sourceHashes:{registry:digest(registryBytes),contracts:digest(contractsBytes),docs:digest(docsBytes),receipts:digest(Buffer.from(JSON.stringify(receiptByteHashes)))},policyHash:digest(policyBytes),validatorEngineTreeHash:tree,issuedAt:new Date("2026-09-25T12:00:00Z").toISOString(),rows:inventory.map(row=>({providerId:row.providerId,status:"absent",contractHash:row.contractHash,reason:"missing"}))};
  const adoptionPath=path.join(root,"build/runtime/engine_release_adoption.json");
  if(successor&&fs.existsSync(adoptionPath)){
    const oldBytes=fs.readFileSync(adoptionPath),old=JSON.parse(oldBytes.toString("utf8")),binding=old.qualificationBinding;
    const predecessor={generation:binding?.generation??old.highestAcceptedQualificationGeneration,digest:binding?.projectionDigest??null,adoptionDigest:old.acceptedIdentityDigest};
    Object.assign(snapshot,makeQualificationSuccessor({snapshot,predecessor,target:snapshot.target}));
  }
  if(qualificationGeneration!==null)snapshot.generation=qualificationGeneration;
  if(qualificationValidatorEngineTreeHash!==null)snapshot.validatorEngineTreeHash=qualificationValidatorEngineTreeHash;
  if(qualificationPredecessor!==null)snapshot.predecessor=qualificationPredecessor;
  let candidateBytes=qualificationProjectionBytes ?? snapshotBytes(snapshot);
  if(root===engineRoot&&adoptedQualification&&qualificationProjectionBytes===null&&qualificationGeneration===null&&qualificationValidatorEngineTreeHash===null&&qualificationPredecessor===null){
    if(tree===adoptedQualification.engineTreeHash){
      candidateBytes=adoptedQualification.projectionBytes;
    }else{
      candidateBytes=qualificationCandidatesByTree.get(tree);
      if(!candidateBytes){
        const successorSnapshot=JSON.parse(adoptedQualification.projectionBytes.toString("utf8"));
        successorSnapshot.generation=adoptedQualification.binding.generation+1;
        successorSnapshot.validatorEngineTreeHash=tree;
        successorSnapshot.predecessor={generation:adoptedQualification.binding.generation,digest:adoptedQualification.binding.projectionDigest,adoptionDigest:adoptedQualification.adoptionDigest};
        candidateBytes=snapshotBytes(successorSnapshot);
        qualificationCandidatesByTree.set(tree,candidateBytes);
      }
    }
  }
  const qfile=path.join(root,"build/audit/provider_qualification_release.json");fs.mkdirSync(path.dirname(qfile),{recursive:true});fs.writeFileSync(qfile,candidateBytes);
  beforeRelease?.(root,qfile);
  return runEngineRelease(root, {run, runTest, now: () => new Date("2026-09-25T12:00:00.000Z")});
}

function seedEngineRepo(root = engineRoot, {testPath = "build/tools/test_fixture.mjs", testSource = "process.exit(0);\n"} = {}) {
  fs.mkdirSync(root, {recursive: true});
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  // Like the engine, fixture repos ignore .tmp/: contained test runtime and baseline checkouts live there (W474B).
  fs.writeFileSync(path.join(root, ".gitignore"), ".tmp/\n");
  fs.copyFileSync(path.join(repoRoot, "build/config/engine_tree_policy.json"), path.join(root, "build/config/engine_tree_policy.json"));
  fs.copyFileSync(path.join(repoRoot, "build/config/engine_release_policy.json"), path.join(root, "build/config/engine_release_policy.json"));
  fs.copyFileSync(path.join(repoRoot, "build/config/provider_qualification_policy.json"), path.join(root, "build/config/provider_qualification_policy.json"));
  fs.copyFileSync(path.join(repoRoot, "build/config/provider_docs_audit.json"), path.join(root, "build/config/provider_docs_audit.json"));
  const sourceRegistry = JSON.parse(fs.readFileSync(path.join(repoRoot, "build/config/provider_registry.json"), "utf8"));
  const sourceContracts = JSON.parse(fs.readFileSync(path.join(repoRoot, "build/config/provider_contracts.json"), "utf8"));
  const wikimediaProviders = sourceRegistry.providers.filter(provider => provider?.id === "wikimedia");
  assert.equal(wikimediaProviders.length, 1, "live registry has exactly one wikimedia provider for the isolated fixture");
  assert.ok(sourceContracts.providers.wikimedia.contract && typeof sourceContracts.providers.wikimedia.contract === "object" && !Array.isArray(sourceContracts.providers.wikimedia.contract), "wikimedia has a contract object for the isolated fixture");
  const fixtureRegistry = {...sourceRegistry, providers: wikimediaProviders};
  const fixtureContracts = {...sourceContracts, providers: {wikimedia: sourceContracts.providers.wikimedia}};
  write(root, "build/config/provider_registry.json", JSON.stringify(fixtureRegistry, null, 2) + "\n");
  write(root, "build/config/provider_contracts.json", JSON.stringify(fixtureContracts, null, 2) + "\n");
  assert.deepEqual(
    inventoryBindings(fixtureRegistry, fixtureContracts),
    [{
      providerId: "wikimedia",
      contractHash: providerContractSha256(sourceContracts.providers.wikimedia.contract),
    }],
  );
  fs.copyFileSync(path.join(repoRoot, "build/config/duration_budgets.json"), path.join(root, "build/config/duration_budgets.json"));
  fs.copyFileSync(path.join(repoRoot, ".gitattributes"), path.join(root, ".gitattributes"));
  write(root, ".gitignore", "/.tmp/\n/build/runtime/\n/build/audit/provider_qualification_release.json\n/build/tool_invocation_log.json\n/build/tool_invocation_log.segments/\n/build/gate_manifest.json\n/build/stage_journal.json\n/build/episode_cursor.json\n/build/STAGE_STATUS.md\n/PIPELINE_STATE.md\n/build/intake/\n/build/preflight_result.json\n/build/preflight_pass.json\n/build/media_preflight_result.json\n/build/media_preflight_pass.json\n/production/jobs/\n/production/reservations/\n/production/completed/\n");
  write(root, "build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: [
    {path: "src/**", tests: [testPath]},
    {path: "build/config/**", tests: [testPath]},
  ]}, null, 2));
  write(root, testPath, testSource);
  write(root, "build/tools/verify_project_hardening.mjs", [
    'import fs from "node:fs";',
    'import path from "node:path";',
    'const mode = process.argv.includes("--critical") ? "critical" : process.argv.includes("--stress") ? "stress" : "all";',
    'if (mode === "critical") { const file = process.env.CRITICAL_RUN_MARKER || path.join(process.cwd(), "build/runtime/critical-runs.txt"); fs.mkdirSync(path.dirname(file), {recursive:true}); fs.appendFileSync(file, "run\\n"); }',
    'console.log("PASS build/tools/test_fixture.mjs 1ms");',
    "",
  ].join("\n"));
  write(root, "build/tools/autopilot.mjs", "export const supervisorEntrypoint = true;\n");
  write(root, "build/tools/lib/autopilot_supervisor.mjs", "export const leaseState = 1;\n");
  write(root, "build/tools/lib/gate_integrity.mjs", "export const protectedFixture = 1;\n");
  write(root, "src/core.mjs", "export const engine = 1;\n");
  write(root, "production/CHANNEL_PROFILE.md", "# Fixture channel\n");
  write(root, `build/intake/${fixtureEpisode}.json`, "{\"topic\":\"fixture\"}\n");
  write(root, "build/stage_journal.json", "{\"history\":[]}\n");
  git(root, "init", "-b", "main");
  git(root, "config", "core.longpaths", "true");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  git(root, "config", "core.autocrlf", "true");
  assert.equal(git(root, "config", "--get", "core.autocrlf"), "true");
  assert.equal(git(root, "config", "--get", "core.longpaths"), "true");
  preserveQualificationFixtureBytes(root);
  if(root===engineRoot){
    write(root,"build/channel_project.json",JSON.stringify({schemaVersion:1,slug:"fixture",engineRoot:root},null,2)+"\n");
    const registryFile=path.join(path.dirname(root),"channels","registry.json");
    fs.mkdirSync(path.dirname(registryFile),{recursive:true});
    fs.writeFileSync(registryFile,JSON.stringify({schemaVersion:1,engine:{root,branch:"engine"},channels:{fixture:{slug:"fixture",root,engineRoot:root,branch:"engine"}}},null,2)+"\n");
  }
  for (const relative of GATE_FILES_HARDCODED) {
    if (fs.existsSync(path.join(root, relative))) continue;
    const fixture = /(^|\/)test_[^/]+\.mjs$/i.test(relative) ? "// fixture test stub\n" : "# fixture protected file\n";
    write(root, relative, fixture);
  }
  for (const relative of [...CRITICAL_TESTS, ...STRESS_TESTS]) {
    const testPath = relative.includes("/") ? relative : "build/tools/" + relative;
    if (!fs.existsSync(path.join(root, testPath))) write(root, testPath, "// canonical suite fixture test stub\n");
  }
  const hashes = hashGateFiles(root);
  write(root, "build/gate_manifest.json", JSON.stringify({pinnedBy: "user", delegatedApprovals: [], files: Object.fromEntries(GATE_FILES.map(relative => [relative, hashes[relative]]))}, null, 2));
  git(root, "add", "-f", "build/stage_journal.json");
  commit(root, "fixture engine baseline");
  git(root, "checkout", "-b", "engine");
}

function testRuntimeStateUntracking() {
  const root = path.join(tempRoot, "runtime-fixture");
  fs.mkdirSync(root, {recursive: true});
  write(root, "build/config/engine_tree_policy.json", fs.readFileSync(path.join(repoRoot, "build/config/engine_tree_policy.json"), "utf8"));
  write(root, "production/CHANNEL_PROFILE.md", "# channel\n");
  write(root, "build/stage_journal.json", "{\"version\":1}\n");
  write(root, "build/episode_cursor.json", "{\"stage\":\"idle\"}\n");
  write(root, "build/preflight_result.json", "{\"status\":\"passed\"}\n");
  write(root, `build/intake/${fixtureEpisode}.json`, "{\"topic\":\"fixture\"}\n");
  write(root, "production/jobs/job-1/job.json", "{\"status\":\"running\"}\n");
  write(root, `production/reservations/${fixtureEpisode}.json`, JSON.stringify({episode: fixtureEpisode}) + "\n");
  write(root, `production/completed/${priorFixtureEpisode}.json`, "{\"status\":\"closed\"}\n");
  git(root, "init", "-b", "channel/fixture");
  git(root, "config", "user.name", "Fixture"); git(root, "config", "user.email", "fixture@example.invalid");
  commit(root, "fixture channel state baseline");
  ensureRuntimeIgnored(root);
  write(root, "build/stage_journal.json", JSON.stringify({schemaVersion: 1, version: 2, active: {}, history: []}) + "\n");
  write(root, "build/runtime/provider_watch/latest.json", "{\"status\":\"PASS\"}\n");
  const snapshot = quiesceRuntimeState(root);
  assert.ok(!fs.existsSync(path.join(root, "build/runtime/provider_watch/latest.json")), "runtime untracked outputs are parked during merge");
  snapshot.finish();
  const tracked = git(root, "ls-files", "-z").split("\0").filter(Boolean);
  assert.ok(!tracked.some(relative => isRuntimeStatePath(relative, root)), "runtime paths are removed from the channel Git index");
  assert.equal(fs.readFileSync(path.join(root, "build/stage_journal.json"), "utf8"), JSON.stringify({schemaVersion: 1, version: 2, active: {}, history: []}) + "\n", "runtime journal bytes survive index cleanup");
  assert.equal(fs.readFileSync(path.join(root, "build/runtime/provider_watch/latest.json"), "utf8"), "{\"status\":\"PASS\"}\n", "runtime provider-watch output survives index cleanup");
  assert.ok(statusEntries(root).every(item => item.runtime), "the remaining channel dirt is runtime-only");
  write(root, "build/stage_journal.json", JSON.stringify({schemaVersion: 1, active: {"live-stage": {runId: "live-stage", pid: process.pid, status: "running"}}, history: []}) + "\n");
  const journalBeforeActiveSync = fs.readFileSync(path.join(root, "build/stage_journal.json"), "utf8");
  assert.throws(() => quiesceRuntimeState(root), /active stage|runtime sync lock/i, "runtime sync must refuse to snapshot or clear an active stage journal");
  assert.equal(fs.readFileSync(path.join(root, "build/stage_journal.json"), "utf8"), journalBeforeActiveSync, "a refused active sync leaves the live journal byte-identical");
  fs.writeFileSync(path.join(root, "build/stage_journal.json.lock"), JSON.stringify({kind: "channel-runtime-sync", pid: process.pid}) + "\n");
  assert.throws(() => quiesceRuntimeState(root), /lock|ownership/i, "runtime sync must honor exclusive stage-journal ownership");
  fs.rmSync(path.join(root, "build/stage_journal.json.lock"), {force: true});
  write(root, "build/stage_journal.json", JSON.stringify({schemaVersion: 1, active: {}, history: []}) + "\n");
  write(root, "production/CHANNEL_PROFILE.md", "# unreviewed channel edit\n");
  assert.throws(() => quiesceRuntimeState(root), /dirty channel-owned or engine files/, "dirty channel-owned config still blocks channel sync");

  const junctionRoot = path.join(tempRoot, "runtime-junction-fixture"), outsideRoot = path.join(tempRoot, "runtime-junction-outside");
  fs.mkdirSync(junctionRoot, {recursive: true}); fs.mkdirSync(outsideRoot, {recursive: true});
  write(junctionRoot, "build/config/engine_tree_policy.json", fs.readFileSync(path.join(repoRoot, "build/config/engine_tree_policy.json"), "utf8"));
  write(junctionRoot, "build/runtime/provider_watch/state.json", "tracked fixture\n");
  git(junctionRoot, "init", "-b", "channel/junction-fixture");
  git(junctionRoot, "config", "user.name", "Fixture"); git(junctionRoot, "config", "user.email", "fixture@example.invalid");
  git(junctionRoot, "add", "-f", "build/runtime/provider_watch/state.json"); commit(junctionRoot, "runtime junction baseline");
  fs.rmSync(path.join(junctionRoot, "build/runtime"), {recursive: true, force: true});
  write(outsideRoot, "provider_watch/state.json", "outside secret fixture\n");
  fs.symlinkSync(outsideRoot, path.join(junctionRoot, "build/runtime"), "junction");
  assert.throws(() => quiesceRuntimeState(junctionRoot), /junction|symlink|reparse|unsafe runtime path/i, "runtime paths must reject junction ancestors before copying or restoring them");
  assert.equal(fs.readFileSync(path.join(outsideRoot, "provider_watch/state.json"), "utf8"), "outside secret fixture\n", "junction refusal never overwrites an outside target");
}

function testHardeningTestCatalog() {
  const root = path.join(tempRoot, "hardening-catalog");
  for (const relative of [
    "build/tools/test_tool.mjs",
    "engine/tests/test_engine.mjs",
    "engine/tests/support/helper.mjs",
    "engine-tests/test_foundation.mjs",
    "engine-tests-archive/w06/test_historical.mjs",
  ]) write(root, relative, "// catalog fixture\n");
  assert.deepEqual(discoverHardeningTests(root), [
    "engine-tests/test_foundation.mjs",
    "engine/tests/test_engine.mjs",
    "test_tool.mjs",
  ], "protected --all includes engine suites and leaves the historical archive out");
}

function testGitlinkEngineIdentity() {
  const root = path.join(tempRoot, "gitlink-engine-fixture");
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  write(root, "build/config/engine_tree_policy.json", fs.readFileSync(path.join(repoRoot, "build/config/engine_tree_policy.json"), "utf8"));
  write(root, "src/core.mjs", "export const engine = true;\n");
  git(root, "init", "-b", "main"); git(root, "config", "user.name", "Fixture"); git(root, "config", "user.email", "fixture@example.invalid");
  commit(root, "gitlink identity baseline");
  const before = computeEngineTreeHash(root, "HEAD").hash;
  const firstCommit = git(root, "rev-parse", "HEAD");
  git(root, "update-index", "--add", "--cacheinfo", "160000", firstCommit, "vendor/nested-engine");
  git(root, "commit", "-m", "add gitlink dependency");
  const first = computeEngineTreeHash(root, "HEAD");
  assert.notEqual(first.hash, before, "a committed gitlink changes engine identity");
  assert.ok(engineTreeEntries(root, "HEAD").some(row => row.path === "vendor/nested-engine" && row.mode === "160000" && row.objectId === firstCommit), "engine tree identity retains nested repository commit identity");
  const secondCommit = git(root, "commit-tree", git(root, "rev-parse", "HEAD^{tree}"), "-m", "second gitlink target");
  git(root, "update-index", "--cacheinfo", "160000", secondCommit, "vendor/nested-engine");
  git(root, "commit", "-m", "change gitlink dependency");
  assert.notEqual(computeEngineTreeHash(root, "HEAD").hash, first.hash, "changing only a gitlink commit changes engine identity");
}

function testScriptGateBytesAreExact() {
  runEngineOnly(repoRoot, "test_engine_release_train.mjs director gate target assertions", () => {
  const root = path.join(tempRoot, "script-byte-gate-fixture");
  const attributes = fs.readFileSync(path.join(repoRoot, ".gitattributes"), "utf8");
  assert.match(attributes, /^\*\.sh -text$/m, "Git checkout must preserve shell script bytes before exact gate hashing");
  for (const relative of ["plan/tools/lane.sh", "build/tools/lib/autopilot_supervisor.mjs"]) {
    write(root, relative, Buffer.from("#!/bin/sh\r\nexport const gate = 1;\r\n"));
    const crlf = hashGateFiles(root)[relative];
    write(root, relative, Buffer.from("#!/bin/sh\nexport const gate = 1;\n"));
    const lf = hashGateFiles(root)[relative];
    assert.notEqual(crlf, lf, `${relative} gate identity preserves exact CRLF versus LF script bytes`);
  }
  });
}

function testAffectedTestDiscovery() {
  const root = path.join(tempRoot, "affected-test-discovery");
  write(root, "build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: []}));
  write(root, "engine/tests/support/helper.mjs", "export const fixture = true;\n");
  write(root, "engine/tests/test_engine.mjs", 'import "./support/helper.mjs";\n');
  write(root, "engine-tests/support/helper.mjs", "export const fixture = true;\n");
  write(root, "engine-tests/test_foundation.mjs", 'import "./support/helper.mjs";\n');
  const selection = selectAffectedTests(root, ["engine/tests/support/helper.mjs", "engine-tests/support/helper.mjs"]);
  assert.deepEqual(selection.tests, ["engine-tests/test_foundation.mjs", "engine/tests/test_engine.mjs"]);
  assert.deepEqual(selection.unmappedFiles, [], "support modules select importing tests without becoming test entrypoints");
}

function testExactHeadInWorktree() {
  const root = path.join(tempRoot, "exact-head-repo");
  const checkout = path.join(tempRoot, "exact-head-worktree");
  fs.mkdirSync(root, {recursive: true});
  write(root, "fixture.txt", "worktree HEAD fixture\n");
  git(root, "init", "-b", "main");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  const expectedHead = commit(root, "exact head fixture");
  git(root, "worktree", "add", "--detach", checkout, expectedHead);
  try {
    assert.equal(fs.statSync(path.join(checkout, ".git")).isFile(), true, "a linked checkout stores .git as a pointer file");
    assert.deepEqual(resolveExactHead(checkout), {exactHead: expectedHead, exactHeadSource: "git-rev-parse"});
  } finally {
    git(root, "worktree", "remove", "--force", checkout);
    git(root, "worktree", "prune");
  }
}

function testFailureClassification() {
  const preExistingRoot = path.join(tempRoot, "pre-existing-engine");
  seedEngineRepo(preExistingRoot, {testPath: "src/test_fixture.mjs", testSource: "process.exit(1);\n"});
  write(preExistingRoot, "src/core.mjs", "export const engine = 2;\n");
  commit(preExistingRoot, "engine change with pre-existing test failure");
  const preExistingRelease = runRelease({root: preExistingRoot, runTest: spawnSync});
  const preExistingReportPath = path.join(preExistingRoot, "build/runtime/engine_release_reports", `${preExistingRelease.engineTreeHash}.json`);
  const preExistingReport = JSON.parse(fs.readFileSync(preExistingReportPath, "utf8"));
  assert.equal(preExistingReport.status, "passed", "pre-existing failure outside protected suites does not block release");
  assert.equal(preExistingReport.comparison.kind, "merge-base", "unreleased branch uses its configured merge-base");
  assert.equal(preExistingReport.comparison.ref, "main");
  assert.equal(preExistingReport.testFailures.preExisting[0].test, "src/test_fixture.mjs");
  assert.equal(preExistingReport.testFailures.preExisting[0].blocking, false);
  assert.ok(fs.existsSync(path.join(preExistingRoot, preExistingReport.queuedRepairOrders[0].path)), "pre-existing failures get a local automatic repair order");
  assert.ok(git(preExistingRoot, "status", "--porcelain=v1", "--untracked-files=all").split(/\r?\n/).includes(`?? ${preExistingReport.queuedRepairOrders[0].path}`), "the invocation-created repair order remains untracked");

  const protectedRoot = path.join(tempRoot, "protected-pre-existing-engine");
  seedEngineRepo(protectedRoot, {testPath: "build/tools/test_fixture.mjs", testSource: "process.exit(1);\n"});
  write(protectedRoot, "src/core.mjs", "export const engine = 2;\n");
  commit(protectedRoot, "engine change with protected pre-existing test failure");
  assert.throws(() => runRelease({root: protectedRoot, runTest: spawnSync}), /PRE-EXISTING build\/tools\/test_fixture\.mjs \(protected all suite\)/);
  assert.equal(releaseMarkerStatus(protectedRoot).active, false, "a failed engine:release also removes its marker");
  const protectedHash = computeEngineTreeHash(protectedRoot, "HEAD").hash;
  const protectedReport = JSON.parse(fs.readFileSync(path.join(protectedRoot, "build/runtime/engine_release_reports", `${protectedHash}.json`), "utf8"));
  assert.equal(protectedReport.testFailures.preExisting[0].blocking, true, "protected all-suite failures block even when pre-existing");
  assert.deepEqual(protectedReport.testFailures.preExisting[0].protectedSuites, ["all"]);
  assert.equal(protectedReport.queuedRepairOrders[0].blocking, true);

  const newRoot = path.join(tempRoot, "new-failure-engine");
  seedEngineRepo(newRoot, {testPath: "src/test_fixture.mjs", testSource: "process.exit(0);\n"});
  const baselineRelease = runRelease({root: newRoot, runTest: spawnSync});
  commitRelease(newRoot, baselineRelease, "record passing fixture release evidence");
  tagRelease(newRoot, baselineRelease);
  write(newRoot, "src/test_fixture.mjs", "process.exit(1);\n");
  write(newRoot, "src/core.mjs", "export const engine = 2;\n");
  commit(newRoot, "introduce test regression after annotated release");
  assert.throws(() => runRelease({root: newRoot, runTest: spawnSync}), /NEW src\/test_fixture\.mjs/);
  const currentHash = computeEngineTreeHash(newRoot, "HEAD").hash;
  const newReport = JSON.parse(fs.readFileSync(path.join(newRoot, "build/runtime/engine_release_reports", `${currentHash}.json`), "utf8"));
  assert.equal(newReport.status, "blocked");
  assert.equal(newReport.comparison.kind, "previous-annotated-release");
  assert.equal(newReport.comparison.ref, baselineRelease.tagName);
  assert.equal(newReport.testFailures.new[0].test, "src/test_fixture.mjs");
  assert.equal(newReport.testFailures.new[0].blocking, true);
  assert.deepEqual(newReport.queuedRepairOrders, [], "new failures do not get mislabeled as pre-existing repair debt");

  for (const mode of ["critical", "stress"]) {
    const protectedSuiteRoot = path.join(tempRoot, `protected-pre-existing-${mode}-engine`);
    const testPath = "src/test_fixture.mjs";
    seedEngineRepo(protectedSuiteRoot, {testPath, testSource: "process.exit(1);\n"});
    write(protectedSuiteRoot, "src/core.mjs", "export const engine = 2;\n");
    commit(protectedSuiteRoot, `engine change with pre-existing ${mode} failure`);
    const failingSuiteRun = (executable, args, options) => {
      assert.ok(String(options?.cwd || "").startsWith(tempRoot), `release suite escaped its temporary fixture root: ${options?.cwd}`);
      const failed = args.includes(`--${mode}`);
      return {
        status: failed ? 1 : 0,
        stdout: Buffer.from(failed ? `FAILED_TESTS=${testPath}\n` : ""),
        stderr: Buffer.alloc(0),
        error: null,
      };
    };
    assert.throws(
      () => runRelease({root: protectedSuiteRoot, run: failingSuiteRun, runTest: spawnSync}),
      new RegExp(`PRE-EXISTING ${testPath.replaceAll("/", "\\/")} \\(protected ${mode} suite\\)`),
    );
    const protectedSuiteHash = computeEngineTreeHash(protectedSuiteRoot, "HEAD").hash;
    const protectedSuiteReport = JSON.parse(fs.readFileSync(path.join(protectedSuiteRoot, "build/runtime/engine_release_reports", `${protectedSuiteHash}.json`), "utf8"));
    const failure = protectedSuiteReport.testFailures.preExisting.find(row => row.test === testPath);
    assert.ok(failure, `${mode} suite failures remain classified as pre-existing when they fail on the comparison base`);
    assert.equal(failure.blocking, true, `pre-existing failures in ${mode} always block release`);
    assert.ok(failure.protectedSuites.includes(mode));
    assert.equal(protectedSuiteReport.queuedRepairOrders.find(row => row.test === testPath)?.blocking, true);
  }
}

try {
  testHardeningTestCatalog();
  seedEngineRepo();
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
  adoptedQualification={
    engineTreeHash:computeEngineTreeHash(engineRoot,"HEAD").hash,
    projectionBytes:adoptedQualificationBytes,
    binding:sameEngineSuccessor.evidence.qualificationBinding,
    adoptionDigest:JSON.parse(adoptedQualificationRecordBytes.toString("utf8")).acceptedIdentityDigest,
  };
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
  assert.throws(() => validateProtectedValidationEvidence(first.evidence, {engineTreeHash: changedHash}), /engine tree hash does not match/);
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
  for (const relative of [sameEngineSuccessor.releaseFile, "build/audit/provider_qualification_release.json"]) {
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
  testRuntimeStateUntracking();
  testGitlinkEngineIdentity();
  testScriptGateBytesAreExact();
  testAffectedTestDiscovery();
  testExactHeadInWorktree();
  testFailureClassification();
  console.log(`test_engine_release_train: PASS (wallMs=${Date.now() - suiteStartedAt}; content-addressed reuse, validate-once adoption, stress gating, release tag sync, runtime isolation, affected tests)`);
} finally {
  trainRuntime.finish(true);
}
