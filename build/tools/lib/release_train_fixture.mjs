import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import {createTestRuntime} from "./contained_temp.mjs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {runEngineRelease} from "../engine_release.mjs";
import {discoverHardeningTests} from "./hardening_test_catalog.mjs";
import {affectedTestArguments, recordCanonicalTestResults, selectAffectedTests} from "../affected_tests.mjs";
import {CRITICAL_TESTS, STRESS_TESTS, planHardeningSuite} from "./hardening_test_catalog.mjs";
import {computeEngineTreeHash, engineTreeEntries, isChannelOwnedPath, isEngineOwnedPath, isRuntimeStatePath} from "./engine_tree.mjs";
import {ensureRuntimeIgnored, quiesceRuntimeState, statusEntries} from "./channel_runtime_state.mjs";
import {GATE_FILES, GATE_FILES_HARDCODED, hashGateFiles} from "./gate_integrity.mjs";

const ENGINE_SOURCE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
import {activateBuildDelegation, readBuildDelegation} from "./build_delegation.mjs";
import {adoptedEngineRelease} from "./automatic_repair.mjs";
import {resolveGateEvidence} from "./gate_evidence.mjs";
import {sha256, validateProtectedValidationEvidence} from "../protected_validation_evidence.mjs";
import {resolveExactHead} from "../../../engine/tests/support/exact_head.mjs";
import {releaseMarkerStatus} from "./release_marker.mjs";
import {runEngineOnly} from "./director_tooling.mjs";
import {snapshotBytes, inventoryBindings, makeQualificationSuccessor, exactDigest, canonicalQualificationBytes, qualificationDomainDigest, acceptedQualificationIdentity, acceptedQualificationIdentityDigest} from "./provider_qualification_release.mjs";
import {sha256 as providerContractSha256} from "./provider_contracts.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./fixture_episode.mjs";

function resolveExecutable(name) {
  const suffixes = process.platform === "win32" ? [".exe", ".com", ".bat", ".cmd", ""] : [""];
  for (const directory of (process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
    for (const suffix of suffixes) {
      const candidate = path.resolve(directory, `${name}${suffix}`);
      try {
        if (!fs.statSync(candidate).isFile()) continue;
        if (process.platform !== "win32") fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {}
    }
  }
  throw new Error(`required fixture tool is unavailable: ${name}`);
}

const gitExecutable = resolveExecutable("git");

export function createReleaseTrainFixture({repoRoot, tempRoot}) {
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
  const result = spawnSync(gitExecutable, args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  const value=String(result.stdout || "").trim(),resolved=path.resolve(root);
  if(mutating){gitEpoch.set(resolved,(gitEpoch.get(resolved)||0)+1);for(const key of gitReadCache.keys())if(key.startsWith(`${resolved}\0`))gitReadCache.delete(key);}
  else if(cacheable)gitReadCache.set(gitKey(root,args),{epoch:gitEpoch.get(resolved),token:gitStateToken(root),value});
  return value;
}

function gitBytes(root, ...args) {
  const result=spawnSync(gitExecutable,args,{cwd:root,encoding:null,windowsHide:true,shell:false,maxBuffer:32*1024*1024});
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
  const traceSets=[...new Set((release.evidence.testPlan?.results||[]).map(row=>row?.inputIdentity?.traceSetSha256).filter(Boolean))]
    .map(digest=>`build/releases/tracesets/${digest}.json`);
  git(root,"add","-f","--",projection,release.releaseFile,...traceSets);
  git(root,"commit","-m",message,"--",projection,release.releaseFile,...traceSets);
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
  const written = spawnSync(gitExecutable, ["hash-object", "-w", "--stdin"], {cwd: root, input: anchorBytes, encoding: "utf8", windowsHide: true, shell: false});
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
  // The release fixture installs hundreds of gate-name placeholders so the
  // real selector can enumerate them. Their entire executable body is a
  // literal no-op; starting a Node process for every one dominated this test.
  // Keep all selection, ordering, receipt and failure assertions in the real
  // release path, and execute any non-placeholder test normally.
  const testArg = args.find(value => typeof value === "string" && /(?:^|[\\/])test_[^\\/]+\.mjs$/.test(value));
  let placeholder = false;
  if (testArg && path.resolve(options.cwd, testArg).startsWith(path.resolve(options.cwd) + path.sep)) {
    try { placeholder = ["// canonical suite fixture test stub\n", "// fixture test stub\n", "process.exit(0);\n"].includes(fs.readFileSync(path.resolve(options.cwd, testArg), "utf8")); }
    catch {}
  }
  const result = placeholder ? {status: 0, signal: null, stdout: "", stderr: ""} : spawnSync(executable, args, options);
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
    // Protected JSON configs are read by real code during the fixture (channel_sync loads the engine freshness policy, W767b):
    // they carry the engine's real bytes; a "# fixture" placeholder is not JSON.
    const engineFile = path.join(ENGINE_SOURCE_ROOT, relative);
    if (/\.json$/i.test(relative) && fs.existsSync(engineFile)) { write(root, relative, fs.readFileSync(engineFile, "utf8")); continue; }
    const fixture = /(^|\/)test_[^/]+\.mjs$/i.test(relative) ? "// fixture test stub\n" : "# fixture protected file\n";
    write(root, relative, fixture);
  }
  for (const relative of [...CRITICAL_TESTS, ...STRESS_TESTS]) {
    const testPath = relative.includes("/") ? relative : "build/tools/" + relative;
    if (!fs.existsSync(path.join(root, testPath))) write(root, testPath, "// canonical suite fixture test stub\n");
  }
  // Some protected-file placeholders have no assertions of their own. Omit
  // only those outside the required critical/stress inventories; the latter
  // must also appear in the all-suite plan for protected evidence validation.
  const affectedMapPath = path.join(root, "build/config/affected_tests.json");
  const affectedMap = JSON.parse(fs.readFileSync(affectedMapPath, "utf8"));
  const requiredSuiteTests = new Set([...CRITICAL_TESTS, ...STRESS_TESTS]
    .map(relative => relative.includes("/") ? relative : `build/tools/${relative}`));
  affectedMap.excludedTests = [...new Set([...GATE_FILES_HARDCODED, ...CRITICAL_TESTS, ...STRESS_TESTS]
    .map(relative => relative.includes("/") ? relative : `build/tools/${relative}`))]
    .filter(relative => /^build\/tools\/test_[^/]+\.mjs$/.test(relative) && relative !== testPath && !requiredSuiteTests.has(relative))
    .filter(relative => {
      try { return ["// canonical suite fixture test stub\n", "// fixture test stub\n"].includes(fs.readFileSync(path.join(root, relative), "utf8")); }
      catch { return false; }
    })
    .map(test => ({test, reason: "This fixture file is a literal assertion-free suite placeholder."}));
  fs.writeFileSync(affectedMapPath, `${JSON.stringify(affectedMap, null, 2)}\n`);
  const hashes = hashGateFiles(root);
  write(root, "build/gate_manifest.json", JSON.stringify({pinnedBy: "user", delegatedApprovals: [], files: Object.fromEntries(GATE_FILES.map(relative => [relative, hashes[relative]]))}, null, 2));
  git(root, "add", "-f", "build/stage_journal.json");
  commit(root, "fixture engine baseline");
  git(root, "checkout", "-b", "engine");
}

  // The main shard records the adopted qualification after its successor adoption; runRelease reads it.
  const setAdoptedQualification = value => { adoptedQualification = value; };
  return {setAdoptedQualification, preserveQualificationFixtureBytes, engineRoot, channelRoot, testsRun, qualificationInputPaths, fixtureEpisode, priorFixtureEpisode, git, gitBytes, write, commit, tagRelease, commitRelease, fetchExactReleaseTag, seedSyntheticQualificationGenesis, recordRun, adoptReleaseWithStageContext, runRelease, seedEngineRepo};
}
