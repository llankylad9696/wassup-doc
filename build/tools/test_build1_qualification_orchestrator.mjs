#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ReadableStream } from "node:stream/web";
import {
  parseQualificationCanaryOutcome,
  runCampaignEpisode,
} from "./build1_qualification_campaign.mjs";
import {runBoundedCanary} from "./autopilot.mjs";
import {
  EP905_PACKAGE_FAULT_SEQUENCE,
  MAX_QUALIFICATION_MATERIALIZATION_GENERATIONS,
  installQualificationGateBaseline,
  orchestratePhase1Qualification,
  propagateQualificationCapabilityEvidence,
  snapshotQualificationCapabilityEvidence,
  propagateQualificationProjectSkills,
  propagateQualificationYtDlp,
  provisionQualificationYtDlpSource,
  qualificationGitArgs,
  qualificationTemporalOverlapProof,
  restartStopBefore,
  seedQualificationWorkspace,
  spawnQualificationProcess,
  validateMaterializationContinuationExecution,
  validateQualificationMaterializationContinuation,
  validatePhase1QualificationPlan,
} from "./build1_qualification_orchestrator.mjs";
import { GATE_FILES, hashGateFiles } from "./lib/gate_integrity.mjs";
import {
  BUILD1_QUALIFICATION_FAULT_MODE,
  build1QualificationFaultReceiptPath,
  consumeBuild1QualificationPackageFault,
} from "./lib/build1_qualification_faults.mjs";
import { validatePhase1GoalReceipt } from "./lib/build1_goal_completion.mjs";
import {computeBatchHash} from "./lib/batch_hash.mjs";
import {MAX_EXPANSION_ROUNDS} from "./lib/review_frontier.mjs";
import {sealMaterializationFollowupDispatch} from "./lib/autopilot_supervisor.mjs";

const ROOT = process.cwd();
const campaign = JSON.parse(fs.readFileSync(path.join(ROOT, "BUILD1_QUALIFICATION_CAMPAIGN.json"), "utf8"));
const map = JSON.parse(fs.readFileSync(path.join(ROOT, "production", "EXECUTION_MAP.json"), "utf8"));
const QUAL_ROOT = path.join("build", "qualification", campaign.campaignId);
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
};

assert.equal(MAX_QUALIFICATION_MATERIALIZATION_GENERATIONS, MAX_EXPANSION_ROUNDS, "Phase1 materialization generation bound must stay tied to the semantic frontier round bound");

// After a sealed sparse materialization review is consumed, S15 may legitimately compile a
// fresh exact successor DAG. Qualification must stop at that durable same-boundary rebind so the
// successor runs in a fresh child; otherwise runBoundedCanary keeps executing in the same child
// and can collapse the exact handoff into a later generic media-review failure.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-s15-successor-handoff-"));
  try {
    let calls = 0;
    const state = {status: "claimed", lastProgressStage: "S14", marker: "before-successor"};
    const stage = {id: "S15"};
    const supervisor = {
      root: tempRoot,
      inspectBoundary: () => ({
        boundary: stage,
        stage,
        job: {jobId: "fixture-successor", episode: "EP901", state: JSON.parse(JSON.stringify(state))},
        map: {stages: [stage]},
      }),
      run: () => {
        calls += 1;
        if (calls === 1) {
          state.marker = "successor-rebound";
          state.terminalRecovery = {reason: "bounded S15 exact recovery continuation", recoveryContract: "s15-exact-recovery-continuation-v1", recoveryToken: "successor-token"};
          return {status: "progressed", stage: "S15", nextStage: "S15", reason: "typed-review-successor-rebound", recoveryToken: "successor-token"};
        }
        state.status = "failed-nonretryable";
        state.failure = {classification: "nonretryable", stage: "S15", message: "media:review:llm exit: exit 1"};
        return {status: "failed-nonretryable"};
      },
    };
    const result = runBoundedCanary({supervisor, maxStages: 30, materializationRecoveryHandoff: true});
    assert.equal(result.status, "no-progress", "qualification successor rebound must become a process handoff, not a later generic failure");
    assert.equal(result.reason, "unchanged-boundary");
    assert.equal(result.result?.reason, "typed-review-successor-rebound");
    assert.equal(result.result?.recoveryToken, "successor-token");
    assert.equal(calls, 1, "qualification handoff must stop before the successor DAG is executed in the same child");
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
}

assert.deepEqual(
  qualificationGitArgs(["worktree", "add", "--detach", "C:\\fixture", "a".repeat(40)], {platform:"win32"}),
  ["-c", "core.longpaths=true", "worktree", "add", "--detach", "C:\\fixture", "a".repeat(40)],
  "Windows qualification worktrees must opt into Git long-path checkout without changing global config",
);

// Qualification worktrees must receive one validated, byte-identical runtime capability snapshot.
// The runtime file remains outside the protected gate manifest; its freshness and provenance are
// recorded in generated qualification evidence instead of being hand-edited into policy.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-capability-propagation-"));
  const sourceRoot = path.join(tempRoot, "source"), workspaceRoot = path.join(tempRoot, "workspace");
  const capability = {
    schemaVersion: 1,
    checkedAt: new Date().toISOString(),
    maxAgeWarnDays: 7,
    maxAgeFailDays: 30,
    models: { fixture: { model: { usable: true, pricing: { inputCacheMiss: 0, inputCacheHit: 0, output: 0 } } } },
    status: "PASS",
  };
  try {
    fs.mkdirSync(path.join(sourceRoot, "build", "runtime", "maintenance"), {recursive: true});
    fs.mkdirSync(path.join(sourceRoot, "build", "config"), {recursive: true});
    fs.mkdirSync(path.join(workspaceRoot, "build", "config"), {recursive: true});
    const sourceFile = path.join(sourceRoot, "build", "runtime", "maintenance", "llm_capabilities.json");
    const sourceBytes = Buffer.from(`${JSON.stringify(capability, null, 2)}\n`, "utf8");
    fs.writeFileSync(sourceFile, sourceBytes);
    fs.writeFileSync(path.join(sourceRoot, "build", "config", "provider_capabilities.json"), JSON.stringify({checkedAt: "2020-01-01T00:00:00.000Z"}));
    fs.writeFileSync(path.join(workspaceRoot, "build", "config", "provider_capabilities.json"), JSON.stringify({checkedAt: "2020-01-01T00:00:00.000Z"}));
    const captured = snapshotQualificationCapabilityEvidence({root: sourceRoot});
    const propagated = propagateQualificationCapabilityEvidence({root: sourceRoot, workspaceRoot, snapshot: captured});
    assert.equal(propagated.sourceSha256, propagated.destinationSha256);
    assert.equal(propagated.byteLength, sourceBytes.length);
    assert.deepEqual(fs.readFileSync(path.join(workspaceRoot, "build", "runtime", "maintenance", "llm_capabilities.json")), sourceBytes);
    assert.equal(propagated.freshness.status, "ok");
    assert.throws(() => propagateQualificationCapabilityEvidence({root: sourceRoot, workspaceRoot, snapshot: captured}), /destination already exists/);
    const otherWorkspace = path.join(tempRoot, "other-workspace");
    fs.mkdirSync(otherWorkspace, {recursive: true});
    fs.writeFileSync(sourceFile, Buffer.from(`${JSON.stringify({...capability, status: "DEGRADED"}, null, 2)}\n`, "utf8"));
    assert.throws(() => propagateQualificationCapabilityEvidence({root: sourceRoot, workspaceRoot: otherWorkspace, snapshot: captured}), /changed during workspace fan-out/);
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
}

// Isolated qualification starts from an immutable Git checkout, but gate approval is intentionally
// runtime state. Copy only an exact-head manifest whose complete protected-file hash map matches the
// detached checkout; stale, incomplete, or foreign approval state must fail closed.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-gate-baseline-"));
  const sourceRoot = path.join(tempRoot, "source"), workspaceRoot = path.join(tempRoot, "workspace"), head = "d".repeat(40);
  fs.mkdirSync(sourceRoot, {recursive:true}); fs.mkdirSync(workspaceRoot, {recursive:true});
  try {
    for (const rel of GATE_FILES) {
      const source = path.join(ROOT, rel);
      if (!fs.existsSync(source) || !fs.statSync(source).isFile()) continue;
      const target = path.join(workspaceRoot, rel);
      fs.mkdirSync(path.dirname(target), {recursive:true});
      fs.copyFileSync(source, target);
    }
    const live = hashGateFiles(workspaceRoot);
    const manifest = {schemaVersion:1,commit:head,authority:"delegated-by-user",files:live};
    writeJson(path.join(sourceRoot,"build","gate_manifest.json"),manifest);
    const exactOnly = (_root, baseline, target) => baseline === target;
    const installed = installQualificationGateBaseline({root:sourceRoot,workspaceRoot,head,isAncestor:exactOnly});
    assert.equal(installed.baselineCommit,head);
    assert.equal(installed.head,head);
    assert.equal(installed.files,Object.keys(live).length);
    assert.deepEqual(installed.eolReconciled,[]);
    assert.equal(JSON.parse(fs.readFileSync(installed.path,"utf8")).commit,head);
    fs.rmSync(installed.path,{force:true});

    // Windows can leave a clean *.mjs worktree with a small number of CRLF lines even though a
    // fresh detached checkout honors `*.mjs text eol=lf`. The qualification bootstrap may restore
    // the already-approved bytes only when the two files are otherwise byte-for-byte equivalent.
    const eolFile="build/tools/test_secret_redaction.mjs";
    const approvedEol=Buffer.from("export const one = 1;\r\nexport const two = 2;\n","utf8");
    const checkoutLf=Buffer.from("export const one = 1;\nexport const two = 2;\n","utf8");
    fs.mkdirSync(path.dirname(path.join(sourceRoot,eolFile)),{recursive:true});
    fs.writeFileSync(path.join(sourceRoot,eolFile),approvedEol);
    fs.writeFileSync(path.join(workspaceRoot,eolFile),checkoutLf);
    const eolLive=hashGateFiles(workspaceRoot), approvedHash=crypto.createHash("sha256").update(approvedEol).digest("hex");
    const eolManifest={...manifest,files:{...eolLive,[eolFile]:approvedHash}};
    writeJson(path.join(sourceRoot,"build","gate_manifest.json"),eolManifest);
    const eolInstalled=installQualificationGateBaseline({root:sourceRoot,workspaceRoot,head,isAncestor:exactOnly});
    assert.deepEqual(eolInstalled.eolReconciled,[eolFile],"only CRLF/LF-equivalent approved module bytes may be restored into the detached checkout");
    assert.deepEqual(fs.readFileSync(path.join(workspaceRoot,eolFile)),approvedEol);
    fs.rmSync(eolInstalled.path,{force:true});

    fs.writeFileSync(path.join(workspaceRoot,eolFile),Buffer.from("export const one = 9;\nexport const two = 2;\n","utf8"));
    assert.throws(()=>installQualificationGateBaseline({root:sourceRoot,workspaceRoot,head,isAncestor:exactOnly}),/does not match detached exact-head checkout/,
      "semantic module drift must never be repaired by the line-ending compatibility path");

    // Protected JSON config can hit the same clean-worktree conversion under system
    // core.autocrlf=true. Accept only the identical JSON bytes modulo CRLF/LF materialization.
    const jsonEolFile="build/config/provider_contracts.json";
    const approvedJsonEol=Buffer.from("{\r\n  \"schemaVersion\": 1,\r\n  \"value\": \"fixture\"\n}\r\n","utf8");
    const checkoutJsonLf=Buffer.from("{\n  \"schemaVersion\": 1,\n  \"value\": \"fixture\"\n}\n","utf8");
    fs.mkdirSync(path.dirname(path.join(sourceRoot,jsonEolFile)),{recursive:true});
    fs.writeFileSync(path.join(sourceRoot,jsonEolFile),approvedJsonEol);
    fs.writeFileSync(path.join(workspaceRoot,jsonEolFile),checkoutJsonLf);
    const jsonLive=hashGateFiles(workspaceRoot), approvedJsonHash=crypto.createHash("sha256").update(approvedJsonEol).digest("hex");
    writeJson(path.join(sourceRoot,"build","gate_manifest.json"),{...manifest,files:{...jsonLive,[jsonEolFile]:approvedJsonHash}});
    const jsonEolInstalled=installQualificationGateBaseline({root:sourceRoot,workspaceRoot,head,isAncestor:exactOnly});
    assert.deepEqual(jsonEolInstalled.eolReconciled,[jsonEolFile],"CRLF/LF-equivalent approved JSON config bytes may be restored into the detached checkout");
    assert.deepEqual(fs.readFileSync(path.join(workspaceRoot,jsonEolFile)),approvedJsonEol);
    fs.rmSync(jsonEolInstalled.path,{force:true});
    fs.writeFileSync(path.join(workspaceRoot,jsonEolFile),Buffer.from("{\n  \"schemaVersion\": 1,\n  \"value\": \"drift\"\n}\n","utf8"));
    assert.throws(()=>installQualificationGateBaseline({root:sourceRoot,workspaceRoot,head,isAncestor:exactOnly}),/does not match detached exact-head checkout/,
      "semantic JSON drift must never be repaired by the line-ending compatibility path");

    // Protected policy markdown can also materialize with different line endings between the
    // canonical checkout and a detached Windows worktree. The compatibility path may restore
    // only the already-approved markdown bytes; semantic policy drift remains fail-closed.
    const mdEolFile="AGENTS.md";
    const approvedMdEol=Buffer.from("# approved policy\r\n\r\nKeep the gate closed.\n","utf8");
    const checkoutMdLf=Buffer.from("# approved policy\n\nKeep the gate closed.\n","utf8");
    fs.writeFileSync(path.join(sourceRoot,mdEolFile),approvedMdEol);
    fs.writeFileSync(path.join(workspaceRoot,mdEolFile),checkoutMdLf);
    const mdLive=hashGateFiles(workspaceRoot), approvedMdHash=crypto.createHash("sha256").update(approvedMdEol).digest("hex");
    writeJson(path.join(sourceRoot,"build","gate_manifest.json"),{...manifest,files:{...mdLive,[mdEolFile]:approvedMdHash}});
    const mdEolInstalled=installQualificationGateBaseline({root:sourceRoot,workspaceRoot,head,isAncestor:exactOnly});
    assert.deepEqual(mdEolInstalled.eolReconciled,[mdEolFile],"CRLF/LF-equivalent approved policy markdown may be restored into the detached checkout");
    assert.deepEqual(fs.readFileSync(path.join(workspaceRoot,mdEolFile)),approvedMdEol);
    fs.rmSync(mdEolInstalled.path,{force:true});
    fs.writeFileSync(path.join(workspaceRoot,mdEolFile),Buffer.from("# altered policy\n\nKeep the gate closed.\n","utf8"));
    assert.throws(()=>installQualificationGateBaseline({root:sourceRoot,workspaceRoot,head,isAncestor:exactOnly}),/does not match detached exact-head checkout/,
      "semantic policy markdown drift must never be repaired by the line-ending compatibility path");

    fs.writeFileSync(path.join(workspaceRoot,eolFile),approvedEol);
    writeJson(path.join(sourceRoot,"build","gate_manifest.json"),{...manifest,commit:"e".repeat(40)});
    assert.throws(()=>installQualificationGateBaseline({root:sourceRoot,workspaceRoot,head,isAncestor:exactOnly}),/not an approved ancestor baseline of exact HEAD/);
    writeJson(path.join(sourceRoot,"build","gate_manifest.json"),{...manifest,files:{...live,"package.json":"0".repeat(64)}});
    assert.throws(()=>installQualificationGateBaseline({root:sourceRoot,workspaceRoot,head,isAncestor:exactOnly}),/does not match detached exact-head checkout/);
  } finally { fs.rmSync(tempRoot,{recursive:true,force:true}); }
}
assert.deepEqual(
  qualificationGitArgs(["worktree", "remove", "--force", "/tmp/fixture"], {platform:"linux"}),
  ["worktree", "remove", "--force", "/tmp/fixture"],
  "non-Windows qualification worktrees retain the normal Git invocation",
);

// Qualification children are deliberately zero-provisioning. The parent must pass one explicit
// absolute source path (or rely on its own root-local pinned runtime artifact), and the detached
// checkout's lock remains authoritative for the exact bytes that may cross into the child.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-ytdlp-propagation-"));
  const sourceRoot = path.join(tempRoot,"source"), workspaceRoot = path.join(tempRoot,"workspace"), externalRoot = path.join(tempRoot,"external");
  const goodBytes = Buffer.from("checksum-pinned qualification yt-dlp fixture\n"), badBytes = Buffer.from("wrong yt-dlp bytes\n");
  const expectedSha256 = crypto.createHash("sha256").update(goodBytes).digest("hex");
  const lock = {schemaVersion:1,ytDlp:{version:"fixture-version",releaseBaseUrl:"https://example.invalid/never-used",downloadTimeoutMs:1,maxBytes:1024,artifacts:{"win32-x64":{file:"yt-dlp.exe",sha256:expectedSha256}}}};
  fs.mkdirSync(path.join(sourceRoot,"build","config"),{recursive:true});
  fs.mkdirSync(path.join(workspaceRoot,"build","config"),{recursive:true});
  fs.writeFileSync(path.join(sourceRoot,"build","config","media_toolchain.json"),JSON.stringify(lock));
  fs.writeFileSync(path.join(workspaceRoot,"build","config","media_toolchain.json"),JSON.stringify(lock));
  const localSource = path.join(sourceRoot,"build","runtime","bin","yt-dlp.exe");
  const explicitSource = path.join(externalRoot,"approved","yt-dlp.exe"), badSource = path.join(externalRoot,"bad","yt-dlp.exe");
  for (const file of [localSource,explicitSource,badSource]) fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(localSource,goodBytes); fs.writeFileSync(explicitSource,goodBytes); fs.writeFileSync(badSource,badBytes);
  let fetchCalls = 0;
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetchCalls += 1; throw new Error("network must not be used by qualification tool propagation"); };
  try {
    assert.throws(
      ()=>propagateQualificationYtDlp({root:sourceRoot,workspaceRoot,platform:"win32",arch:"x64",env:{BUILD1_QUALIFICATION_YT_DLP_SOURCE:"relative/yt-dlp.exe"}}),
      /must be an absolute file path/,
      "the explicit qualification tool-source contract must never reinterpret a relative path",
    );
    assert.throws(
      ()=>propagateQualificationYtDlp({root:sourceRoot,workspaceRoot,platform:"win32",arch:"x64",env:{BUILD1_QUALIFICATION_YT_DLP_SOURCE:badSource}}),
      /source checksum mismatch/,
      "an explicit corrupt source must fail closed rather than silently fall back to another local file",
    );
    const propagated = propagateQualificationYtDlp({root:sourceRoot,workspaceRoot,platform:"win32",arch:"x64",env:{BUILD1_QUALIFICATION_YT_DLP_SOURCE:explicitSource}});
    assert.equal(propagated.installed,true);
    assert.equal(propagated.source,path.resolve(explicitSource));
    assert.equal(propagated.sha256,expectedSha256);
    assert.deepEqual(fs.readFileSync(path.join(workspaceRoot,"build","runtime","bin","yt-dlp.exe")),goodBytes);
    assert.equal(fetchCalls,0,"explicit checksum-pinned child propagation must perform zero network calls");

    fs.rmSync(path.join(workspaceRoot,"build","runtime"),{recursive:true,force:true});
    const rootLocal = propagateQualificationYtDlp({root:sourceRoot,workspaceRoot,platform:"win32",arch:"x64",env:{}});
    assert.equal(rootLocal.source,path.resolve(localSource),"the only implicit fallback is the current root's pinned runtime artifact");
    assert.equal(fetchCalls,0,"root-local child propagation must also remain zero-network");

    const hostedOutput = path.join(externalRoot,"hosted-parent","yt-dlp.exe");
    let parentFetchCalls = 0;
    const parentProvision = await provisionQualificationYtDlpSource({
      root:sourceRoot, outputPath:hostedOutput, platform:"win32", arch:"x64", spawn:()=>({status:0,stdout:"fixture-version\n",stderr:""}),
      fetchImpl:async()=>{
        parentFetchCalls+=1;
        return {ok:true,status:200,headers:{get:()=>String(goodBytes.length)},body:new ReadableStream({start(controller){controller.enqueue(goodBytes);controller.close();}})};
      },
    });
    assert.equal(parentProvision.path,path.resolve(hostedOutput));
    assert.equal(parentProvision.sha256,expectedSha256);
    assert.equal(parentProvision.provisioned,true,"hosted parent provisioning may fetch before no-egress child execution");
    assert.equal(parentFetchCalls,1);
    assert.deepEqual(fs.readFileSync(hostedOutput),goodBytes);
    await assert.rejects(
      ()=>provisionQualificationYtDlpSource({root:sourceRoot,outputPath:path.join(sourceRoot,"build","hosted-tool.exe"),platform:"win32",arch:"x64"}),
      /output must be outside the repository/,
      "hosted parent provisioning must not dirty the checkout",
    );
  } finally {
    globalThis.fetch = previousFetch;
    fs.rmSync(tempRoot,{recursive:true,force:true});
  }
}

// Detached Git worktrees intentionally exclude .agents/skills. Qualification still executes the
// real production preflight, so the parent must copy the exact locally-installed routed skills into
// each child without network access, symlinks, or silently accepting partial trees.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-skill-propagation-"));
  const sourceRoot = path.join(tempRoot, "source"), workspaceRoot = path.join(tempRoot, "workspace");
  const routing = {schemaVersion:1, stages:{composition:["skill-a","skill-b:variant"], review:["skill-c"]}};
  fs.mkdirSync(path.join(sourceRoot,"build","config"),{recursive:true});
  fs.mkdirSync(path.join(workspaceRoot,"build","config"),{recursive:true});
  fs.writeFileSync(path.join(sourceRoot,"build","config","skill_routing.json"),JSON.stringify(routing));
  fs.writeFileSync(path.join(workspaceRoot,"build","config","skill_routing.json"),JSON.stringify(routing));
  const putSkill = (name, files = {"SKILL.md":`# ${name}\n`,"assets/example.txt":`${name}-asset\n`}) => {
    for (const [rel, content] of Object.entries(files)) {
      const file = path.join(sourceRoot,".agents","skills",name,...rel.split("/"));
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,content);
    }
  };
  putSkill("skill-a"); putSkill("skill-b"); putSkill("skill-c");
  try {
    const copied = propagateQualificationProjectSkills({root:sourceRoot,workspaceRoot});
    assert.deepEqual(copied.skills.map(row=>row.name),["skill-a","skill-b","skill-c"]);
    for (const row of copied.skills) {
      assert.match(row.sha256,/^[a-f0-9]{64}$/);
      assert.equal(row.source,path.join(sourceRoot,".agents","skills",row.name));
      assert.equal(row.target,path.join(workspaceRoot,".agents","skills",row.name));
      assert.deepEqual(
        fs.readFileSync(path.join(row.target,"SKILL.md")),
        fs.readFileSync(path.join(row.source,"SKILL.md")),
        `${row.name} SKILL.md bytes must be copied exactly`,
      );
      assert.deepEqual(
        fs.readFileSync(path.join(row.target,"assets","example.txt")),
        fs.readFileSync(path.join(row.source,"assets","example.txt")),
        `${row.name} nested asset bytes must be copied exactly`,
      );
    }
    fs.rmSync(path.join(sourceRoot,".agents","skills","skill-c"),{recursive:true,force:true});
    const missingWorkspace = path.join(tempRoot,"missing-workspace");
    fs.mkdirSync(path.join(missingWorkspace,"build","config"),{recursive:true});
    fs.writeFileSync(path.join(missingWorkspace,"build","config","skill_routing.json"),JSON.stringify(routing));
    assert.throws(
      ()=>propagateQualificationProjectSkills({root:sourceRoot,workspaceRoot:missingWorkspace}),
      /qualification project skill is missing: skill-c/,
      "a missing routed skill must fail closed rather than allowing production preflight to degrade later",
    );
  } finally {
    fs.rmSync(tempRoot,{recursive:true,force:true});
  }
}

// Hosted wiring keeps the historical EP901 job identity for the durable terminal-event relay, but
// the job itself must execute the complete five-row orchestrator. Qualification identity is created
// only inside seeded child workspaces; advertising one EP901 row at job scope would contaminate
// passive/pre-seed hardening. Full-five execution is serialized through workflow_dispatch because a
// fresh runner must receive the already-approved ignored gate baseline before isolated worktrees can
// start. The checkout is exact-SHA bound and parent receipts live in runner temp.
{
  const workflow = fs.readFileSync(path.join(ROOT, ".github", "workflows", "full-project-hardening.yml"), "utf8");
  assert.match(workflow, /permissions:\s*\n\s+contents: read/);
  assert.match(workflow, /build1-ep901-qualification:\s*\n\s+name: Build-1 full-five exact-head qualification/);
  assert.match(workflow, /workflow_dispatch:\s*\n\s+inputs:\s*\n\s+gate_bundle:/);
  assert.match(workflow, /if:\s*github\.event_name == 'workflow_dispatch' && github\.ref_name == 'Build-1'/);
  assert.match(workflow, /EXPECTED_QUALIFICATION_HEAD:\s*\$\{\{ github\.sha \}\}/);
  assert.match(
    workflow,
    /build1-ep901-qualification:[\s\S]*?ONNXRUNTIME_NODE_INSTALL_CUDA:\s*skip[\s\S]*?Install locked dependencies[\s\S]*?run:\s*npm ci/,
    "CPU-only hosted qualification must suppress onnxruntime-node's unchecksummed CUDA postinstall download",
  );
  assert.match(workflow, /ref:\s*\$\{\{ github\.sha \}\}/);
  assert.match(workflow, /expected="\$EXPECTED_QUALIFICATION_HEAD"/);
  assert.match(workflow, /test "\$actual" = "\$expected"/);
  assert.match(workflow, /Provision pinned qualification yt-dlp outside checkout/);
  assert.match(workflow, /tool="\$RUNNER_TEMP\/build1-qualification-toolchain\/yt-dlp"/);
  assert.match(workflow, /build1_qualification_orchestrator\.mjs provision-yt-dlp --output "\$tool"/);
  assert.match(workflow, /BUILD1_QUALIFICATION_YT_DLP_SOURCE=\$tool/);
  assert.match(workflow, /BUILD1_HOSTED_GATE_BUNDLE:\s*\$\{\{ inputs\.gate_bundle \}\}/);
  assert.match(workflow, /hosted_exact_head_acceptance\.mjs gate-provision --episode EP901/);
  assert.match(workflow, /node build\/tools\/build1_qualification_orchestrator\.mjs run/);
  const exactHeadIndex = workflow.indexOf("- name: Record exact qualification head");
  const gateProvisionIndex = workflow.indexOf("- name: Provision approved exact-head gate baseline");
  const ytDlpProvisionIndex = workflow.indexOf("- name: Provision pinned qualification yt-dlp outside checkout");
  const orchestratorIndex = workflow.indexOf("- name: Run full-five Phase1 qualification orchestrator");
  assert.ok(
    exactHeadIndex >= 0 && exactHeadIndex < gateProvisionIndex && gateProvisionIndex < ytDlpProvisionIndex && ytDlpProvisionIndex < orchestratorIndex,
    "hosted trust order must be exact-head record -> server-sealed gate provisioning -> pinned yt-dlp provisioning -> no-egress orchestrator",
  );
  assert.match(workflow, /BUILD1_QUALIFICATION_OUTPUT_ROOT:\s*\$\{\{ runner\.temp \}\}\/build1-phase1-qualification/);
  assert.match(workflow, /node build\/tools\/hosted_exact_head_acceptance\.mjs stage/);
  assert.match(workflow, /uses: actions\/upload-artifact@[a-f0-9]{40} # v7\.0\.1/);
  assert.doesNotMatch(workflow, /BUILD1_QUALIFICATION_EPISODE_ID:/, "hosted job must not advertise a row-specific identity before seeding");
  assert.doesNotMatch(workflow, /BUILD1_QUALIFICATION_CANONICAL_EPISODE:/, "hosted job must not advertise a canonical fixture before seeding");
  assert.doesNotMatch(workflow, /seed_build1_qualification_episode\.mjs --episode-id B1Q-NEWS-001/, "hosted job must not bypass the full-five orchestrator with a hardcoded EP901 seed");
  assert.doesNotMatch(workflow, /build1_qualification_campaign\.mjs run --episode-id B1Q-NEWS-001/, "hosted job must not bypass the full-five orchestrator with a hardcoded EP901 run");
}

// Plan validation is semantic and exact: all five ordered fixture identities, the three declared
// restart boundaries, the complete EP905 typed fault set, then only EP902+EP903 concurrency.
{
  const plan = validatePhase1QualificationPlan({ campaign, map });
  assert.deepEqual(plan.rows.map(row => row.canonicalEpisode), ["EP901", "EP902", "EP903", "EP904", "EP905"]);
  assert.deepEqual(plan.concurrentRows.map(row => row.canonicalEpisode), ["EP902", "EP903"]);
  assert.equal(restartStopBefore({ map, afterStage: "S09" }), "S10");
  assert.equal(restartStopBefore({ map, afterStage: "S25" }), "S26");
  assert.equal(restartStopBefore({ map, afterStage: "S15" }), "S16");
  const bad = structuredClone(campaign);
  bad.executionOrder = [...bad.executionOrder].reverse();
  assert.deepEqual(validatePhase1QualificationPlan({ campaign: bad, map }).rows.map(row => row.canonicalEpisode), ["EP905", "EP904", "EP903", "EP902", "EP901"], "orchestrator must obey the declared executionOrder rather than sort IDs");
}

// Seeding must establish the clean detached checkout's production-mode artifact before the gated
// fixture wrapper runs. This keeps mode-first integrity intact instead of teaching the fixture
// generator a qualification bypass.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "build1-seed-mode-first-"));
  const dataDir = path.join(root, ".qualification-data"), row = campaign.episodes[0], calls = [];
  fs.mkdirSync(dataDir,{recursive:true});
  try {
    const result = await seedQualificationWorkspace({
      workspace:{root,dataDir}, row,
      env:{PRODUCTION_AGENT:"agent"},
      processRunner:async (command,args,options)=>{
        calls.push({command,args,options});
        if(calls.length===1) return {status:0,signal:null,stdout:"mode ok",stderr:"",pid:3001,timedOut:false};
        writeJson(path.join(root,QUAL_ROOT,row.id,"seed-receipt.json"),{
          schemaVersion:1,campaignId:campaign.campaignId,campaignEpisodeId:row.id,canonicalEpisode:row.canonicalEpisode,
        });
        return {status:0,signal:null,stdout:"seed ok",stderr:"",pid:3002,timedOut:false};
      },
    });
    assert.equal(result.doc.canonicalEpisode,row.canonicalEpisode);
    assert.equal(calls.length,2,"mode declaration must be a distinct process before fixture seeding");
    assert.deepEqual(calls[0].args.slice(1,8),["run","mode","--","codex-only","--episode",row.canonicalEpisode,"--switch"]);
    assert.match(calls[0].args[0],/npm-cli\.js$/i,"mode declaration remains shell-free through the npm CLI entry point");
    assert.match(calls[1].args[0].replaceAll("\\","/"),/build\/tools\/seed_build1_qualification_episode\.mjs$/);
    assert.equal(calls[0].options.env.WASSUP_DOC_DATA_DIR,dataDir);
    assert.equal(calls[1].options.env.WASSUP_DOC_DATA_DIR,dataDir);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
}

// The campaign runner must distinguish a canonical stop-before checkpoint from terminal success.
{
  const canary = {
    status: "stopped",
    reason: "stop-before",
    stagesProgressed: ["S09"],
    lastProgressStage: "S09",
    nextStage: "S10",
  };
  assert.deepEqual(parseQualificationCanaryOutcome(`npm noise\n${JSON.stringify(canary)}\n`), canary);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "build1-orchestrator-stop-"));
  const testMap = {
    schemaVersion: 1,
    stages: Array.from({ length: 30 }, (_, index) => ({
      id: `S${String(index + 1).padStart(2, "0")}`,
      name: `stage-${index + 1}`,
      script: `stage:${index + 1}`,
      evidence: [],
    })),
  };
  const testCampaign = {
    schemaVersion: 1,
    campaignId: campaign.campaignId,
    requiredContexts: 2,
    episodes: campaign.episodes.map(row => ({ ...row })),
    executionOrder: [...campaign.executionOrder],
  };
  let spawns = 0;
  try {
    const { receipt } = runCampaignEpisode({
      root,
      campaign: testCampaign,
      map: testMap,
      campaignEpisodeId: "B1Q-HISTORY-002",
      canonicalEpisode: "EP902",
      maxStages: 30,
      stopBefore: "S10",
      resolveGitHead: () => "a".repeat(40),
      spawn: (_command, args) => {
        spawns += 1;
        return spawns === 1
          ? { status: 0, signal: null, stdout: "mode ok\n", stderr: "" }
          : { status: 0, signal: null, stdout: `${JSON.stringify(canary)}\n`, stderr: "", args };
      },
      terminalValidator: () => ({ ok: false, reason: "completed-job-missing", error: null }),
    });
    assert.equal(receipt.status, "STOPPED");
    assert.equal(receipt.stopBefore, "S10");
    assert.equal(receipt.terminalCompletion.ok, false, "stop-before can never become terminal completion");
    assert.equal(receipt.canaryOutcome.lastProgressStage, "S09");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// Fixture faults are fail-closed, EP905-only and one-shot. They cannot activate in ordinary
// production merely because a similarly-named environment variable exists.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "build1-orchestrator-fault-"));
  const dataDir = path.join(root, "isolated-data");
  fs.mkdirSync(dataDir, { recursive: true });
  const env = {
    WASSUP_DOC_DATA_DIR: dataDir,
    BUILD1_QUALIFICATION_FAULT_MODE,
    BUILD1_QUALIFICATION_FAULT: "provider-429",
    BUILD1_QUALIFICATION_FAULT_TOKEN: "fault-token-ep905-429",
  };
  const resolveContext = () => ({
    campaignId: campaign.campaignId,
    episodeId: "B1Q-DEGRADE-005",
    canonicalEpisode: "EP905",
  });
  const target = {
    root,
    env,
    episode: "EP905",
    stage: { id: "S08" },
    step: { id: "probe-media-providers" },
    script: "media:preflight:s08",
    resolveContext,
    now: () => new Date("2026-09-02T10:00:00.000Z"),
  };
  try {
    const first = consumeBuild1QualificationPackageFault(target);
    assert.equal(first.classification, "provider-retryable");
    assert.equal(first.status, "deferred-rate-limit");
    const receiptFile = build1QualificationFaultReceiptPath({ env, type: "provider-429", token: env.BUILD1_QUALIFICATION_FAULT_TOKEN });
    assert.equal(fs.existsSync(receiptFile), true);
    const before = sha(receiptFile);
    assert.equal(consumeBuild1QualificationPackageFault(target), null, "same token/type fault is consumed exactly once");
    assert.equal(sha(receiptFile), before, "one-shot receipt is immutable on a duplicate attempt");
    assert.throws(() => consumeBuild1QualificationPackageFault({ ...target, episode: "EP904", env: { ...env, BUILD1_QUALIFICATION_FAULT_TOKEN: "fault-token-wrong-episode" } }), /scoped only to the EP905/);
    assert.throws(() => consumeBuild1QualificationPackageFault({ ...target, env: { ...env, BUILD1_QUALIFICATION_FAULT_MODE: "production", BUILD1_QUALIFICATION_FAULT_TOKEN: "fault-token-wrong-mode" } }), /fixture-only opt-in/);
    assert.equal(consumeBuild1QualificationPackageFault({ ...target, stage: { id: "S07" }, env: { ...env, BUILD1_QUALIFICATION_FAULT_TOKEN: "fault-token-off-target" } }), null, "off-target stages are inert");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function fakeHarness(tempRoot, { failSequentialEpisode = null, blockedInfrastructureEpisode = null, materializationEpisode = null, malformedMaterialization = false } = {}) {
  const timeline = [];
  const workspaces = [];
  let pid = 2000;
  let concurrentActive = 0;
  let maxConcurrent = 0;
  const materializationRuns = new Map();
  const phaseByRoot = new Map();
  const projectSkills = {
    routingSha256: "9".repeat(64),
    skills: [
      {name:"skill-a",sha256:"a".repeat(64),files:2,bytes:20},
      {name:"skill-b",sha256:"b".repeat(64),files:3,bytes:30},
    ],
  };
  const workspaceFactory = async ({ phase, row, index, head }) => {
    timeline.push(`workspace:${phase}:${row.canonicalEpisode}`);
    const root = path.join(tempRoot, "workspaces", `${phase}-${index}-${row.canonicalEpisode}-${workspaces.length}`);
    const dataDir = path.join(tempRoot, "data", `${phase}-${index}-${row.canonicalEpisode}-${workspaces.length}`);
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    phaseByRoot.set(root, phase);
    const workspace = { root, dataDir, head, projectSkills, cleaned: false, cleanup: async () => { workspace.cleaned = true; timeline.push(`cleanup:${phase}:${row.canonicalEpisode}`); } };
    workspaces.push(workspace);
    return workspace;
  };
  const seedWorkspace = async ({ workspace, row, env }) => {
    assert.equal(path.resolve(env.WASSUP_DOC_DATA_DIR), path.resolve(workspace.dataDir), "seed child gets the isolated data dir");
    timeline.push(`seed:${phaseByRoot.get(workspace.root)}:${row.canonicalEpisode}`);
    const file = writeJson(path.join(workspace.root, QUAL_ROOT, row.id, "seed-receipt.json"), {
      schemaVersion: 1,
      campaignId: campaign.campaignId,
      campaignEpisodeId: row.id,
      canonicalEpisode: row.canonicalEpisode,
      jobId: `fake-${row.canonicalEpisode.toLowerCase()}`,
    });
    return { file, doc: JSON.parse(fs.readFileSync(file, "utf8")), result: { status: 0, pid: ++pid } };
  };
  const campaignRunner = async ({ workspace, row, env, stopBefore = null, processToken }) => {
    const phase = phaseByRoot.get(workspace.root);
    const startedAtMs = Date.now();
    assert.equal(path.resolve(env.WASSUP_DOC_DATA_DIR), path.resolve(workspace.dataDir), "every campaign child gets the exact isolated data dir");
    const fault = env.BUILD1_QUALIFICATION_FAULT || null;
    timeline.push(`run:${phase}:${row.canonicalEpisode}:${fault || stopBefore || "terminal"}`);
    const executionFile = path.join(workspace.root, QUAL_ROOT, row.id, "execution-receipt.json");
    if (fault) {
      const faultToken = env.BUILD1_QUALIFICATION_FAULT_TOKEN;
      const faultFile = build1QualificationFaultReceiptPath({ env, type: fault, token: faultToken });
      writeJson(faultFile, {
        schemaVersion: 1,
        campaignId: campaign.campaignId,
        campaignEpisodeId: row.id,
        canonicalEpisode: row.canonicalEpisode,
        type: fault,
        token: faultToken,
      });
      writeJson(executionFile, {
        schemaVersion: 1,
        campaignId: campaign.campaignId,
        campaignEpisodeId: row.id,
        canonicalEpisode: row.canonicalEpisode,
        gitHead: workspace.head,
        processToken,
        processId: ++pid,
        status: "FAILED",
        terminalCompletion: { ok: false, reason: "runner-exit-nonzero" },
      });
      return { status: 1, signal: null, stdout: "", stderr: `fixture ${fault}`, pid, startedAtMs, finishedAtMs: Date.now() };
    }
    if (stopBefore) {
      const after = { S10: "S09", S26: "S25", S16: "S15" }[stopBefore];
      assert.ok(after, `unexpected fake stop boundary ${stopBefore}`);
      writeJson(executionFile, {
        schemaVersion: 1,
        campaignId: campaign.campaignId,
        campaignEpisodeId: row.id,
        canonicalEpisode: row.canonicalEpisode,
        gitHead: workspace.head,
        processToken,
        processId: ++pid,
        status: "STOPPED",
        stopBefore,
        canaryOutcome: { status: "stopped", reason: "stop-before", nextStage: stopBefore, lastProgressStage: after, stagesProgressed: [after] },
        terminalCompletion: { ok: false, reason: "completed-job-missing" },
      });
      return { status: 1, signal: null, stdout: "stopped", stderr: "", pid, startedAtMs, finishedAtMs: Date.now() };
    }
    if (failSequentialEpisode === row.canonicalEpisode && phase.startsWith("sequential-")) {
      timeline.push(`forced-failure:${phase}:${row.canonicalEpisode}`);
      return { status: 7, signal: null, stdout: "", stderr: "forced sequential failure", pid: ++pid, startedAtMs, finishedAtMs: Date.now() };
    }
    if (blockedInfrastructureEpisode === row.canonicalEpisode && phase.startsWith("sequential-")) {
      writeJson(executionFile, {
        schemaVersion: 1,
        campaignId: campaign.campaignId,
        campaignEpisodeId: row.id,
        canonicalEpisode: row.canonicalEpisode,
        gitHead: workspace.head,
        processToken,
        processId: ++pid,
        exitCode: 1,
        status: "FAILED",
        canaryOutcome: {status: "failed", stagesProgressed: [], lastProgressStage: null, nextStage: "S03", stopBefore: null, reason: "blocked-infrastructure", result: {status: "blocked-infrastructure"}},
        terminalCompletion: {ok: false, reason: "runner-exit-nonzero"},
      });
      timeline.push(`blocked-infrastructure:${phase}:${row.canonicalEpisode}`);
      return {status: 1, signal: null, stdout: "", stderr: "HyperFrames doctor failed: Memory", pid, startedAtMs, finishedAtMs: Date.now()};
    }
    if (materializationEpisode === row.canonicalEpisode && !stopBefore) {
      const count = materializationRuns.get(workspace.root) || 0;
      materializationRuns.set(workspace.root, count + 1);
      if (count === 0) {
        const seed = JSON.parse(fs.readFileSync(path.join(workspace.root, QUAL_ROOT, row.id, "seed-receipt.json"), "utf8"));
        const requestRel = "assets/history/_review/frontier_expansion.json", markerRel = "assets/history/_review/typed_frontier_review.json";
        const artifactRel = "assets/history/_review/orchestrator-materialization-fixture.png", artifactFile = path.join(workspace.root, artifactRel);
        fs.mkdirSync(path.dirname(artifactFile), {recursive: true});
        fs.writeFileSync(artifactFile, Buffer.from("orchestrator materialization fixture bytes\n"));
        const artifactSha256 = sha(artifactFile), candidate = {id: "fixture:one", provider: "fixture-local", providerId: "one", mediaType: "image", localPreview: artifactRel, rawRights: "cc0", license: "cc0", rightsStatus: "usable"};
        const artifactTwoRel = "assets/history/_review/orchestrator-materialization-fixture-two.png", artifactTwoFile = path.join(workspace.root, artifactTwoRel);
        fs.writeFileSync(artifactTwoFile, Buffer.from("orchestrator materialization fixture two bytes\n"));
        const artifactTwoSha256 = sha(artifactTwoFile), candidateTwo = {id: "fixture:two", provider: "fixture-local", providerId: "two", mediaType: "image", localPreview: artifactTwoRel, rawRights: "cc0", license: "cc0", rightsStatus: "usable"};
        const candidateSheet = {schemaVersion: 2, episode: row.canonicalEpisode, producerAgent: "fixture", producerRunId: "orchestrator-materialization", plan: "fixture", planSha256: "f".repeat(64), items: {
          beat_one: {beatId: "beat_one", allocationId: "beat_one", outcome: "selected", mediaType: "image", mustShow: ["fixture subject"], mustAvoid: [], actionRequirement: {mode: "none"}, candidates: [candidate]},
          beat_two: {beatId: "beat_two", allocationId: "beat_two", outcome: "selected", mediaType: "image", mustShow: ["fixture subject two"], mustAvoid: [], actionRequirement: {mode: "none"}, candidates: [candidateTwo]},
        }};
        candidateSheet.batchHash = computeBatchHash(candidateSheet);
        candidate.reviewEvidence = {batchHash: candidateSheet.batchHash, candidateId: candidate.id, artifactSha256};
        candidateTwo.reviewEvidence = {batchHash: candidateSheet.batchHash, candidateId: candidateTwo.id, artifactSha256: artifactTwoSha256};
        const batchHash = candidateSheet.batchHash;
        const s15Stage = {id: "S15", persistentSupervisor: {materializationRecovery: {stageId: "S14", requestFile: requestRel, maxAttempts: 1}, workflow: [{id: "review", packageScript: "media:review:llm"}]}};
        writeJson(path.join(workspace.root, "production", "EXECUTION_MAP.json"), {stages: [s15Stage]});
        writeJson(path.join(workspace.root, "assets/history/_review/candidates.json"), candidateSheet);
        const requestFile = writeJson(path.join(workspace.root, requestRel), {schemaVersion: 1, episode: row.canonicalEpisode, batchHash, pairs: [{name: "beat_one", candidateId: "fixture:one"}]});
        const recovery = {stageId: "S14", batchHash, pairs: [{name: "beat_one", candidateId: "fixture:one"}], requestSha256: sha(requestFile), attempts: 1, maxAttempts: 1};
        const seal = sealMaterializationFollowupDispatch({root: workspace.root, job: {jobId: seed.jobId, episode: row.canonicalEpisode, state: {}}, stage: s15Stage, recovery,
          qualification: {eligible: true, mode: "qualification-fixture-local", networkAllowed: false, providerCalls: 0, canonicalEpisode: row.canonicalEpisode, campaignId: campaign.campaignId, campaignEpisodeId: row.id}});
        assert.ok(seal, "orchestrator fixture must establish the same exact marker-bound qualification child seal as the live supervisor");
        writeJson(path.join(workspace.root, markerRel), {schemaVersion: 1, mode: "frontier", episode: row.canonicalEpisode, jobId: seed.jobId, batchHash, names: malformedMaterialization ? ["foreign-beat"] : ["beat_one"], requestedAt: new Date().toISOString(), reviewScope: "materialization-follow-up", hydrateLedger: false,
          recoveryId: seal.recoveryId, frontierDigest: seal.frontierDigest, dispatchSummaryPath: seal.summaryPath, dispatchSummarySha256: seal.summarySha256});
        writeJson(path.join(workspace.root, "production/jobs", seed.jobId, "job.json"), {jobId: seed.jobId, episode: row.canonicalEpisode, state: {status: "claimed", lastProgressStage: "S14", materializationRecovery: {stage: "S14", jobId: seed.jobId, batchHash, pairs: 1, pairSet: recovery.pairs, requestSha256: recovery.requestSha256, attempts: 1, maxAttempts: 1, sparseReviewFile: markerRel, reviewPending: true, completedAt: new Date().toISOString(), recoveryId: seal.recoveryId, recoveryToken: seal.recoveryToken, frontierDigest: seal.frontierDigest, dispatchSummaryPath: seal.summaryPath, dispatchSummarySha256: seal.summarySha256}}});
        writeJson(executionFile, {
          schemaVersion: 1,
          campaignId: campaign.campaignId,
          campaignEpisodeId: row.id,
          canonicalEpisode: row.canonicalEpisode,
          gitHead: workspace.head,
          processToken,
          processId: ++pid,
          exitCode: 1,
          status: "FAILED",
          canaryOutcome: {status: "no-progress", reason: "unchanged-boundary", nextStage: "S15", result: {status: "progressed", stage: "S14", nextStage: "S15", materializationRecovery: true, materializedPairs: 1}},
          terminalCompletion: {ok: false, reason: "runner-exit-nonzero"},
        });
        timeline.push(`materialization-boundary:${phase}:${row.canonicalEpisode}`);
        return {status: 1, signal: null, stdout: "typed materialization", stderr: "", pid, startedAtMs, finishedAtMs: Date.now()};
      }
    }
    if (materializationEpisode === row.canonicalEpisode && !stopBefore) {
      const seedFile = path.join(workspace.root, QUAL_ROOT, row.id, "seed-receipt.json");
      if (fs.existsSync(seedFile)) {
        const seed = JSON.parse(fs.readFileSync(seedFile, "utf8")), jobFile = path.join(workspace.root, "production/jobs", seed.jobId, "job.json");
        if (fs.existsSync(jobFile)) {
          const job = JSON.parse(fs.readFileSync(jobFile, "utf8"));
          if (job.state?.materializationRecovery?.reviewPending === true) {
            fs.rmSync(path.join(workspace.root, "assets/history/_review/typed_frontier_review.json"), {force: true});
            job.state.materializationRecovery = {...job.state.materializationRecovery, reviewPending: false, consumedAt: new Date().toISOString()};
            writeJson(jobFile, job);
          }
        }
      }
    }
    if (phase === "concurrency") {
      concurrentActive += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrentActive);
      await new Promise(resolve => setTimeout(resolve, 25));
      concurrentActive -= 1;
    }
    writeJson(executionFile, {
      schemaVersion: 1,
      campaignId: campaign.campaignId,
      campaignEpisodeId: row.id,
      canonicalEpisode: row.canonicalEpisode,
      gitHead: workspace.head,
      processToken,
      processId: ++pid,
      status: "COMPLETED",
      terminalCompletion: { ok: true, reason: "terminal-s30-complete" },
    });
    timeline.push(`terminal-complete:${phase}:${row.canonicalEpisode}`);
    // Sequential fixture children intentionally complete within the same millisecond tick. This
    // proves zero-width Date.now() observations are valid sequential evidence, while the concurrency
    // branch above waits and therefore still has to prove a strictly positive child lifetime/overlap.
    return { status: 0, signal: null, stdout: "complete", stderr: "", pid, startedAtMs, finishedAtMs: phase === "concurrency" ? Date.now() : startedAtMs };
  };
  return { timeline, workspaces, workspaceFactory, seedWorkspace, campaignRunner, maxConcurrent: () => maxConcurrent };
}

function fakeIncompleteMaterializationFollowup({workspace, row, processToken, processId, reason = "typed-review-frontier-exhausted", failureStage = "S15", failureClassification = "review-resourcing-exhausted"}) {
  const seed = JSON.parse(fs.readFileSync(path.join(workspace.root, QUAL_ROOT, row.id, "seed-receipt.json"), "utf8"));
  const jobFile = path.join(workspace.root, "production/jobs", seed.jobId, "job.json");
  const job = JSON.parse(fs.readFileSync(jobFile, "utf8"));
  assert.equal(job.state?.materializationRecovery?.reviewPending, true, "fixture incomplete follow-up starts from an exact pending materialization seal");
  const s15Stage = map.stages.find(stage => stage.id === "S15");
  const supervisor = {
    root: workspace.root,
    inspectBoundary: () => ({boundary: s15Stage, stage: s15Stage, job: JSON.parse(JSON.stringify(job)), map}),
    run: () => {
      fs.rmSync(path.join(workspace.root, "assets/history/_review/typed_frontier_review.json"), {force: true});
      job.state = {
        ...job.state,
        status: "failed-nonretryable",
        lastProgressStage: "S14",
        failure: {classification: failureClassification, stage: failureStage, message: "fixture exact sparse review remains incomplete"},
        materializationRecovery: {...job.state.materializationRecovery, reviewPending: false, consumedAt: new Date().toISOString()},
      };
      writeJson(jobFile, job);
      return {status: "failed-nonretryable", stage: failureStage, reason};
    },
  };
  const canaryOutcome = runBoundedCanary({supervisor, maxStages: 30, materializationRecoveryHandoff: true});
  assert.equal(canaryOutcome.status, "failed", "real bounded-canary semantics surface the terminal sparse outcome as failed");
  assert.equal(canaryOutcome.reason, reason, "real bounded-canary semantics preserve the concrete supervisor reason");
  assert.equal(canaryOutcome.nextStage, "S15", "the failed child remains bound to the canonical S15 boundary");
  assert.equal(canaryOutcome.lastProgressStage, null, "terminal failure exits before bounded-canary mutates its local progress stage");
  assert.deepEqual({status: canaryOutcome.result?.status, stage: canaryOutcome.result?.stage, reason: canaryOutcome.result?.reason},
    {status: "failed-nonretryable", stage: failureStage, reason}, "the inner supervisor failure remains available for exact classification");
  const executionFile = path.join(workspace.root, QUAL_ROOT, row.id, "execution-receipt.json");
  writeJson(executionFile, {
    schemaVersion: 1,
    campaignId: campaign.campaignId,
    campaignEpisodeId: row.id,
    canonicalEpisode: row.canonicalEpisode,
    gitHead: workspace.head,
    processToken,
    processId,
    exitCode: 1,
    status: "FAILED",
    canaryOutcome,
    terminalCompletion: {ok: false, reason: "runner-exit-nonzero"},
  });
  return {status: 1, signal: null, stdout: "exact sparse review consumed; full graph still incomplete", stderr: "", pid: processId, startedAtMs: Date.now(), finishedAtMs: Date.now()};
}

function fakeSuccessorMaterializationFollowup({workspace, row, processToken, processId, recoveryToken = "successor-recovery-token", receiptRecoveryToken = recoveryToken, successorBatchHash = null}) {
  const seed = JSON.parse(fs.readFileSync(path.join(workspace.root, QUAL_ROOT, row.id, "seed-receipt.json"), "utf8"));
  const jobFile = path.join(workspace.root, "production/jobs", seed.jobId, "job.json");
  const job = JSON.parse(fs.readFileSync(jobFile, "utf8"));
  const materialization = job.state?.materializationRecovery;
  assert.equal(materialization?.reviewPending, true, "successor fixture starts from the exact pending materialization seal");
  fs.rmSync(path.join(workspace.root, "assets/history/_review/typed_frontier_review.json"), {force: true});
  const batchHash = successorBatchHash || materialization.batchHash, recoveryId = "S15R-EP901-successor-fixture", frontierDigest = "8".repeat(64);
  const manifestRel = "assets/history/_review/typed_review_gap_recovery.successor.json";
  const manifestFile = writeJson(path.join(workspace.root, manifestRel), {
    schemaVersion: 1,
    kind: "s15-exact-recovery-continuation",
    status: "prepared",
    episode: row.canonicalEpisode,
    stage: "S15",
    recoveryId,
    recoveryToken,
    frontierDigest,
    batchHash,
  });
  const manifestSha256 = sha(manifestFile), successorCompiledAt = new Date().toISOString();
  const exhaustedFailure = {
    classification: "review-resourcing-exhausted",
    stage: "S15",
    message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",
    batchHash,
    recordedAt: successorCompiledAt,
    engineContract: {commit: workspace.head},
  };
  const failureFingerprint = crypto.createHash("sha256").update(JSON.stringify(exhaustedFailure)).digest("hex");
  job.state = {
    ...job.state,
    status: "claimed",
    failure: null,
    failureHistory: [exhaustedFailure],
    lastProgressStage: "S14",
    materializationRecovery: {...materialization, reviewPending: false, consumedAt: new Date().toISOString()},
    terminalRecovery: {
      attemptedAt: successorCompiledAt,
      stage: "S15",
      reason: "bounded S15 exact recovery continuation",
      recoveryContract: "s15-exact-recovery-continuation-v1",
      authorityCommit: workspace.head,
      failureEngineCommit: workspace.head,
      failureFingerprint,
      manifestPath: manifestRel,
      manifestSha256,
      recoveryId,
      recoveryToken,
      frontierDigest,
      batchHash,
    },
    terminalRecoveryProgress: {stage: "S15", successorCompiledAt, manifestPath: manifestRel, manifestSha256, recoveryId, recoveryToken, frontierDigest},
  };
  writeJson(jobFile, job);
  const executionFile = path.join(workspace.root, QUAL_ROOT, row.id, "execution-receipt.json");
  writeJson(executionFile, {
    schemaVersion: 1,
    campaignId: campaign.campaignId,
    campaignEpisodeId: row.id,
    canonicalEpisode: row.canonicalEpisode,
    gitHead: workspace.head,
    processToken,
    processId,
    exitCode: 1,
    status: "FAILED",
    canaryOutcome: {status: "no-progress", lastProgressStage: "S15", nextStage: "S15", reason: "unchanged-boundary",
      result: {status: "progressed", stage: "S15", nextStage: "S15", reason: "typed-review-successor-rebound", recoveryToken: receiptRecoveryToken}},
    terminalCompletion: {ok: false, reason: "runner-exit-nonzero"},
  });
  return {status: 1, signal: null, stdout: "exact sparse review compiled a successor S15 DAG", stderr: "", pid: processId, startedAtMs: Date.now(), finishedAtMs: Date.now()};
}

function fakeMaterializationBoundary({workspace, row, processToken, processId, name, candidateId, requestedAt}) {
  const seed = JSON.parse(fs.readFileSync(path.join(workspace.root, QUAL_ROOT, row.id, "seed-receipt.json"), "utf8"));
  const jobFile = path.join(workspace.root, "production/jobs", seed.jobId, "job.json");
  const job = JSON.parse(fs.readFileSync(jobFile, "utf8"));
  const candidates = JSON.parse(fs.readFileSync(path.join(workspace.root, "assets/history/_review/candidates.json"), "utf8"));
  const record = candidates.items?.[name], candidate = record?.candidates?.find(item => item.id === candidateId);
  assert.ok(candidate?.reviewEvidence?.artifactSha256, "fixture next materialization generation must already carry the exact S14 artifact proof");
  const requestRel = "assets/history/_review/frontier_expansion.json", markerRel = "assets/history/_review/typed_frontier_review.json";
  const requestFile = writeJson(path.join(workspace.root, requestRel), {schemaVersion: 1, episode: row.canonicalEpisode, batchHash: candidates.batchHash, requestedAt, pairs: [{name, candidateId}]});
  const recovery = {stageId: "S14", batchHash: candidates.batchHash, pairs: [{name, candidateId}], requestSha256: sha(requestFile), attempts: 1, maxAttempts: 1};
  const s15Stage = JSON.parse(fs.readFileSync(path.join(workspace.root, "production/EXECUTION_MAP.json"), "utf8")).stages.find(stage => stage.id === "S15");
  const seal = sealMaterializationFollowupDispatch({root: workspace.root, job, stage: s15Stage, recovery,
    qualification: {eligible: true, mode: "qualification-fixture-local", networkAllowed: false, providerCalls: 0, canonicalEpisode: row.canonicalEpisode, campaignId: campaign.campaignId, campaignEpisodeId: row.id}});
  assert.ok(seal, "fixture next generation must establish a new exact read-only materialization seal");
  writeJson(path.join(workspace.root, markerRel), {schemaVersion: 1, mode: "frontier", episode: row.canonicalEpisode, jobId: seed.jobId, batchHash: candidates.batchHash, names: [name], requestedAt,
    reviewScope: "materialization-follow-up", hydrateLedger: false, recoveryId: seal.recoveryId, frontierDigest: seal.frontierDigest, dispatchSummaryPath: seal.summaryPath, dispatchSummarySha256: seal.summarySha256});
  job.state = {...job.state, status: "claimed", failure: null, lastProgressStage: "S14", materializationRecovery: {stage: "S14", jobId: seed.jobId, batchHash: candidates.batchHash, pairs: 1,
    pairSet: recovery.pairs, requestSha256: recovery.requestSha256, attempts: 1, maxAttempts: 1, sparseReviewFile: markerRel, reviewPending: true, completedAt: new Date().toISOString(),
    recoveryId: seal.recoveryId, recoveryToken: seal.recoveryToken, frontierDigest: seal.frontierDigest, dispatchSummaryPath: seal.summaryPath, dispatchSummarySha256: seal.summarySha256}};
  writeJson(jobFile, job);
  writeJson(path.join(workspace.root, QUAL_ROOT, row.id, "execution-receipt.json"), {
    schemaVersion: 1, campaignId: campaign.campaignId, campaignEpisodeId: row.id, canonicalEpisode: row.canonicalEpisode, gitHead: workspace.head, processToken, processId, exitCode: 1, status: "FAILED",
    canaryOutcome: {status: "no-progress", reason: "unchanged-boundary", nextStage: "S15", result: {status: "progressed", stage: "S14", nextStage: "S15", materializationRecovery: true, materializedPairs: 1}},
    terminalCompletion: {ok: false, reason: "runner-exit-nonzero"},
  });
  return {status: 1, signal: null, stdout: "typed materialization next generation", stderr: "", pid: processId, startedAtMs: Date.now(), finishedAtMs: Date.now()};
}

// Full parent simulation: exact five-row order, EP905 fault sequence, fresh-process restart proofs,
// immutable receipt snapshots, then and only then a genuinely overlapping EP902+EP903 run in
// distinct workspaces and data directories.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-orchestrator-full-"));
  const harness = fakeHarness(tempRoot);
  const outputRoot = path.join(tempRoot, "parent-receipts");
  try {
    const result = await orchestratePhase1Qualification({
      root: ROOT,
      campaign,
      map,
      runId: "unit-full-five",
      outputRoot,
      resolveHead: () => "b".repeat(40),
      workspaceFactory: harness.workspaceFactory,
      seedWorkspace: harness.seedWorkspace,
      campaignRunner: harness.campaignRunner,
    });
    assert.equal(result.receipt.status, "PASS");
    assert.deepEqual(result.receipt.sequential.map(row => row.canonicalEpisode), ["EP901", "EP902", "EP903", "EP904", "EP905"]);
    assert.equal(result.receipt.sequential.length, 5);
    for (const row of result.receipt.sequential) {
      assert.equal(row.workspace.projectSkills.routingSha256,"9".repeat(64));
      assert.deepEqual(row.workspace.projectSkills.skills.map(skill=>skill.name),["skill-a","skill-b"]);
    }
    const restartRows = result.receipt.sequential.filter(row => row.restartProof);
    assert.deepEqual(restartRows.map(row => row.canonicalEpisode), ["EP902", "EP904", "EP905"]);
    for (const row of restartRows) {
      assert.match(row.restartProof.sha256, /^[a-f0-9]{64}$/);
      assert.equal(sha(row.restartProof.path), row.restartProof.sha256);
      const proof = JSON.parse(fs.readFileSync(row.restartProof.path, "utf8"));
      assert.equal(proof.status, "PASS");
      assert.equal(proof.freshProcessProof, true);
      assert.notEqual(proof.stopProcess.token, proof.freshResumeProcess.token);
    }
    const degrade = result.receipt.sequential.find(row => row.canonicalEpisode === "EP905");
    assert.deepEqual(degrade.faults.map(row => row.type), [...EP905_PACKAGE_FAULT_SEQUENCE, "worker-restart"]);
    assert.equal(degrade.restartProof != null, true, "EP905 worker-restart is proved by its S15 stop/fresh-process restart packet");
    assert.equal(degrade.faults.at(-1).restartProof.sha256, degrade.restartProof.sha256);
    const faultProcesses = degrade.faults.slice(0, -1);
    assert.equal(new Set(faultProcesses.map(row => row.pid)).size, faultProcesses.length, "every EP905 package fault must use a distinct child PID");
    assert.equal(new Set(faultProcesses.map(row => row.processToken)).size, faultProcesses.length, "every EP905 package fault must use a distinct process token");
    const degradeRestart = JSON.parse(fs.readFileSync(degrade.restartProof.path, "utf8"));
    const faultPids = new Set(faultProcesses.map(row => row.pid)), faultTokens = new Set(faultProcesses.map(row => row.processToken));
    assert.equal(faultPids.has(degradeRestart.stopProcess.pid), false, "EP905 restart-stop PID must be fresh relative to every package fault child");
    assert.equal(faultTokens.has(degradeRestart.stopProcess.token), false, "EP905 restart-stop token must be fresh relative to every package fault child");
    assert.equal(faultPids.has(degradeRestart.freshResumeProcess.pid), false, "EP905 restart baseline PID must be fresh relative to every package fault child");
    assert.equal(faultTokens.has(degradeRestart.freshResumeProcess.token), false, "EP905 restart baseline token must be fresh relative to every package fault child");
    const expectedMechanisms = new Map([
      ["provider-429", "provider-rate-limit-ledger"],
      ["provider-timeout", "http-abort-controller"],
      ["stale-cache", "provider-search-cache-ttl"],
      ["interrupted-checkpoint", "durable-workflow-checkpoint-resume"],
    ]);
    for (const fault of degrade.faults.slice(0, -1)) {
      assert.equal(sha(fault.fault.path), fault.fault.sha256);
      assert.equal(sha(fault.execution.path), fault.execution.sha256);
      assert.equal(fault.mechanismProof.status, "PASS", `${fault.type} must carry a machine-readable mechanism PASS`);
      assert.equal(sha(fault.mechanismProof.path), fault.mechanismProof.sha256, `${fault.type} mechanism proof must be immutable/hash-bound`);
      const proof = JSON.parse(fs.readFileSync(fault.mechanismProof.path, "utf8"));
      assert.equal(proof.type, fault.type);
      assert.equal(proof.status, "PASS");
      assert.equal(proof.mechanism, expectedMechanisms.get(fault.type));
      assert.match(proof.truthBoundary, /synthetic/i);
      assert.match(proof.truthBoundary, /never production/i);
      if (fault.type === "provider-429") {
        assert.equal(proof.retryAfterMs, 120000, "429 proof honors the synthetic Retry-After lower bound");
        assert.equal(proof.dispatchBlockedBeforeEligibility, true, "429 proof blocks a real generic dispatch admission before eligibility");
        assert.equal(proof.dispatchAdmittedAfterEligibility, true, "429 proof re-admits the generic dispatch only after eligibility");
      } else if (fault.type === "provider-timeout") {
        assert.equal(proof.requestSeen, true, "timeout proof reaches the loopback HTTP boundary");
        assert.equal(proof.aborted, true, "timeout proof must be terminated by the production AbortController path");
        assert.equal(proof.timeoutMs, 75);
      } else if (fault.type === "stale-cache") {
        assert.equal(proof.expiredEntryRemoved, true, "stale cache proof removes the expired provider-search entry");
        assert.equal(proof.freshEntryPreserved, true, "stale cache proof preserves a still-current sibling entry");
      } else if (fault.type === "interrupted-checkpoint") {
        assert.equal(proof.completedCheckpointPreserved, true, "checkpoint proof preserves already completed durable work");
        assert.equal(proof.interruptedSuccessorReclaimed, true, "checkpoint proof reclaims only the interrupted successor under the new supervisor lease");
        assert.equal(proof.successorStatusAfterRestart, "ready");
      }
    }
    assert.equal(result.receipt.concurrency.status, "PASS");
    assert.deepEqual(result.receipt.concurrency.canonicalEpisodes, ["EP902", "EP903"]);
    assert.equal(result.receipt.concurrency.isolatedWorkspaceProof, true);
    assert.deepEqual(
      result.receipt.concurrency.workspaces.map(workspace=>workspace.projectSkills.routingSha256),
      ["9".repeat(64),"9".repeat(64)],
      "concurrent workspaces must retain exact routed-skill provenance in the outer receipt",
    );
    assert.equal(new Set(result.receipt.concurrency.workspaces.map(row => path.resolve(row.root).toLowerCase())).size, 2);
    assert.equal(new Set(result.receipt.concurrency.workspaces.map(row => path.resolve(row.dataDir).toLowerCase())).size, 2);
    assert.equal(harness.maxConcurrent(), 2, "both concurrency children must overlap rather than run serially");
    assert.equal(result.receipt.concurrency.temporalOverlapProof.status, "PASS", "concurrency receipt must machine-prove overlapping child lifetimes");
    assert.ok(result.receipt.concurrency.temporalOverlapProof.overlapMs > 0, "concurrency overlap interval must be strictly positive");
    assert.deepEqual(result.receipt.concurrency.temporalOverlapProof.rows.map(row => row.canonicalEpisode), ["EP902", "EP903"]);
    assert.equal(result.receipt.concurrency.temporalOverlapProof.rows.every(row => row.observedChildWindow === true && row.finishedAtMs > row.startedAtMs), true);
    const goalAdmission = validatePhase1GoalReceipt(result.receipt, {head: "b".repeat(40)});
    assert.equal(goalAdmission.ok, true, `an actual orchestrator PASS receipt must be admissible by exact-head Phase1 acceptance: ${goalAdmission.failures.join("; ")}`);
    const firstConcurrency = harness.timeline.findIndex(event => event.startsWith("workspace:concurrency:"));
    const lastSequentialTerminal = harness.timeline.lastIndexOf("terminal-complete:sequential-05:EP905");
    assert.ok(firstConcurrency > lastSequentialTerminal, "concurrency must be suppressed until the entire sequential baseline succeeds");
    assert.deepEqual(harness.timeline.filter(event => event.startsWith("workspace:sequential-")).map(event => event.split(":").at(-1)), ["EP901", "EP902", "EP903", "EP904", "EP905"]);
    assert.equal(fs.existsSync(result.receiptFile), true);
    assert.equal(JSON.parse(fs.readFileSync(result.receiptFile, "utf8")).status, "PASS");
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

// EP905 is one continuous child-identity generation. Package faults, restart-stop, and the fresh
// restart baseline must never recycle a PID from any earlier fault child. Fault tokens are likewise
// carried forward as prior identities even though the normal token generator should make collisions
// impossible; admission must fail closed rather than depend on randomness for freshness.
for (const variant of ["fault-fault", "fault-restart-stop", "fault-baseline"]) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `build1-orchestrator-ep905-identity-${variant}-`));
  const harness = fakeHarness(tempRoot);
  let firstFaultPid = null, faultCount = 0, mutated = false;
  const runner = async args => {
    const result = await harness.campaignRunner(args);
    if (args.row.canonicalEpisode !== "EP905") return result;
    const executionFile = path.join(args.workspace.root, QUAL_ROOT, args.row.id, "execution-receipt.json");
    if (args.env.BUILD1_QUALIFICATION_FAULT) {
      faultCount += 1;
      if (faultCount === 1) firstFaultPid = Number(result.pid);
      if (variant === "fault-fault" && faultCount === 2) {
        const execution = JSON.parse(fs.readFileSync(executionFile, "utf8"));
        execution.processId = firstFaultPid;
        writeJson(executionFile, execution);
        result.pid = firstFaultPid;
        mutated = true;
      }
      return result;
    }
    if (firstFaultPid && variant === "fault-restart-stop" && args.stopBefore && !mutated) {
      const execution = JSON.parse(fs.readFileSync(executionFile, "utf8"));
      execution.processId = firstFaultPid;
      writeJson(executionFile, execution);
      result.pid = firstFaultPid;
      mutated = true;
    } else if (firstFaultPid && variant === "fault-baseline" && !args.stopBefore && !mutated) {
      const execution = JSON.parse(fs.readFileSync(executionFile, "utf8"));
      execution.processId = firstFaultPid;
      writeJson(executionFile, execution);
      result.pid = firstFaultPid;
      mutated = true;
    }
    return result;
  };
  try {
    await assert.rejects(() => orchestratePhase1Qualification({
      root: ROOT, campaign, map, runId: `unit-ep905-identity-${variant}`, outputRoot: path.join(tempRoot, "receipts"),
      resolveHead: () => "b".repeat(40), workspaceFactory: harness.workspaceFactory, seedWorkspace: harness.seedWorkspace, campaignRunner: runner,
    }), /EP905.*(?:reused|distinct|fresh).*PID|restart stop reused a prior qualification child PID|reused a prior qualification child PID\/process token identity/i, `${variant} must fail closed when EP905 reuses an earlier fault child PID`);
    assert.equal(mutated, true, `${variant} adversary must actually inject the duplicate PID`);
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
}

assert.throws(() => qualificationTemporalOverlapProof([
  {canonicalEpisode:"EP902",pid:9002,token:"serial-902",processWindow:{startedAtMs:1000,finishedAtMs:2000,observedChildWindow:true}},
  {canonicalEpisode:"EP903",pid:9003,token:"serial-903",processWindow:{startedAtMs:2000,finishedAtMs:3000,observedChildWindow:true}},
]), /did not prove real temporal overlap/, "back-to-back children must never satisfy the concurrency proof merely because both launched successfully");
assert.throws(() => qualificationTemporalOverlapProof([
  {canonicalEpisode:"EP902",pid:9002,token:"wrapper-902",processWindow:{startedAtMs:1000,finishedAtMs:2200,observedChildWindow:false}},
  {canonicalEpisode:"EP903",pid:9003,token:"wrapper-903",processWindow:{startedAtMs:1100,finishedAtMs:2100,observedChildWindow:true}},
]), /directly observed process lifetime window/, "parent wrapper timing is not accepted as proof of child-process overlap");assert.throws(() => qualificationTemporalOverlapProof([
  {canonicalEpisode:"EP902",pid:9002,token:"same-token",processWindow:{startedAtMs:1000,finishedAtMs:2200,observedChildWindow:true}},
  {canonicalEpisode:"EP903",pid:9002,token:"same-token",processWindow:{startedAtMs:1100,finishedAtMs:2100,observedChildWindow:true}},
]), /distinct.*PID.*process token|distinct.*process.*identit/i, "overlap proof must reject duplicate child PID/processToken identity even when windows overlap");

{
  const [ep902, ep903] = await Promise.all([
    spawnQualificationProcess(process.execPath, ["-e", "setTimeout(() => process.exit(0), 120)"], {cwd: ROOT, timeoutMs: 5000}),
    spawnQualificationProcess(process.execPath, ["-e", "setTimeout(() => process.exit(0), 120)"], {cwd: ROOT, timeoutMs: 5000}),
  ]);
  assert.equal(ep902.status, 0);
  assert.equal(ep903.status, 0);
  assert.notEqual(ep902.pid, ep903.pid, "temporal-overlap proof uses two distinct observed child processes");
  const overlap = qualificationTemporalOverlapProof([
    {canonicalEpisode:"EP902",pid:ep902.pid,token:"real-child-902",processWindow:{startedAtMs:ep902.startedAtMs,finishedAtMs:ep902.finishedAtMs,observedChildWindow:true}},
    {canonicalEpisode:"EP903",pid:ep903.pid,token:"real-child-903",processWindow:{startedAtMs:ep903.startedAtMs,finishedAtMs:ep903.finishedAtMs,observedChildWindow:true}},
  ]);
  assert.equal(overlap.status, "PASS");
  assert.ok(overlap.overlapMs > 0, "two real child-process lifetimes must overlap before concurrency can pass");
}

// The parent may cross one nonzero boundary only when the execution receipt and the live seeded
// job prove the exact one-shot S15 materialization continuation. The continuation must be a fresh
// child with a fresh process token; the final terminal receipt remains the ordinary completion
// authority and concurrency still uses directly observed final-child windows.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-orchestrator-materialization-"));
  const harness = fakeHarness(tempRoot, {materializationEpisode: "EP901"});
  try {
    const result = await orchestratePhase1Qualification({
      root: ROOT,
      campaign,
      map,
      runId: "unit-materialization-continuation",
      outputRoot: path.join(tempRoot, "receipts"),
      resolveHead: () => "d".repeat(40),
      workspaceFactory: harness.workspaceFactory,
      seedWorkspace: harness.seedWorkspace,
      campaignRunner: harness.campaignRunner,
    });
    assert.equal(result.receipt.status, "PASS");
    const ep901 = result.receipt.sequential.find(row => row.canonicalEpisode === "EP901");
    assert.ok(ep901.materializationContinuation, "typed materialization continuation is retained in the parent receipt");
    assert.notEqual(ep901.materializationContinuation.initialProcessToken, ep901.materializationContinuation.continuationProcessToken, "materialization continuation must mint a fresh process token");
    assert.notEqual(ep901.materializationContinuation.initialProcessId, ep901.materializationContinuation.continuationProcessId, "materialization continuation must launch a fresh child PID");
    assert.match(ep901.materializationContinuation.workflowToken, /^s15-materialization-followup-[a-f0-9]{48}$/);
    assert.equal(ep901.materializationContinuation.materializedPairs, 1);
    assert.equal(sha(ep901.materializationContinuation.receipt.path), ep901.materializationContinuation.receipt.sha256, "typed boundary receipt is immutably snapshotted before the final child overwrites it");
    assert.equal(harness.timeline.filter(event => event === "materialization-boundary:sequential-01:EP901").length, 1, "materialization continuation is one-shot rather than recursive");
    assert.equal(harness.timeline.filter(event => event === "run:sequential-01:EP901:terminal").length, 2, "EP901 runs exactly the typed boundary child plus one fresh continuation child");
    assert.equal(result.receipt.concurrency.temporalOverlapProof.status, "PASS", "materialization handling does not weaken EP902+EP903 temporal-overlap proof");
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
}

// Live-style materialization continuation: the sealed sparse child may truthfully consume its exact
// unit(s) yet leave the global S15 graph incomplete. The parent must then launch a third, ordinary
// bounded S15 child with a fresh process identity; it must not treat sparse incompleteness as terminal.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-orchestrator-materialization-normal-resume-"));
  const harness = fakeHarness(tempRoot, {materializationEpisode: "EP901"});
  let ep901Runs = 0;
  const tokens = [];
  const runner = async args => {
    if (args.row.canonicalEpisode === "EP901" && !args.stopBefore && !args.env.BUILD1_QUALIFICATION_FAULT) {
      ep901Runs += 1;
      tokens.push(args.processToken);
      if (ep901Runs === 2) return fakeIncompleteMaterializationFollowup({...args, processId: 8802});
    }
    return harness.campaignRunner(args);
  };
  try {
    const result = await orchestratePhase1Qualification({root: ROOT, campaign, map, runId: "unit-materialization-normal-resume", outputRoot: path.join(tempRoot, "receipts"),
      resolveHead: () => "1".repeat(40), workspaceFactory: harness.workspaceFactory, seedWorkspace: harness.seedWorkspace, campaignRunner: runner});
    assert.equal(result.receipt.status, "PASS");
    assert.equal(ep901Runs, 3, "materialize -> exact sparse review -> fresh ordinary S15 completion requires three distinct children");
    assert.equal(new Set(tokens).size, 3, "every continuation boundary mints a fresh process token");
    const continuation = result.receipt.sequential[0].materializationContinuation;
    assert.equal(continuation.generations.length, 1);
    assert.notEqual(continuation.generations[0].continuationProcessToken, continuation.generations[0].ordinaryResumeProcessToken);
  } finally { fs.rmSync(tempRoot, {recursive: true, force: true}); }
}

// A consumed sparse review can also compile a fresh exact S15 successor DAG instead of becoming
// immediately failed-nonretryable. That durable rebound is itself the qualification process
// boundary: the successor DAG must execute only in a third, ordinary fresh child.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-orchestrator-materialization-successor-resume-"));
  const harness = fakeHarness(tempRoot, {materializationEpisode: "EP901"});
  let ep901Runs = 0;
  const tokens = [];
  const runner = async args => {
    if (args.row.canonicalEpisode === "EP901" && !args.stopBefore && !args.env.BUILD1_QUALIFICATION_FAULT) {
      ep901Runs += 1;
      tokens.push(args.processToken);
      if (ep901Runs === 2) return fakeSuccessorMaterializationFollowup({...args, processId: 8892});
    }
    return harness.campaignRunner(args);
  };
  try {
    const result = await orchestratePhase1Qualification({root: ROOT, campaign, map, runId: "unit-materialization-successor-resume", outputRoot: path.join(tempRoot, "receipts"),
      resolveHead: () => "a".repeat(40), workspaceFactory: harness.workspaceFactory, seedWorkspace: harness.seedWorkspace, campaignRunner: runner});
    assert.equal(result.receipt.status, "PASS");
    assert.equal(ep901Runs, 3, "materialize -> exact successor rebound -> fresh ordinary S15 completion requires three distinct children");
    assert.equal(new Set(tokens).size, 3, "successor rebound and ordinary resume must each receive a fresh process token");
    const generation = result.receipt.sequential[0].materializationContinuation.generations[0];
    assert.notEqual(generation.continuationProcessToken, generation.ordinaryResumeProcessToken);
    assert.equal(generation.sparseIncompleteReceipt != null, true, "successor rebound receipt is immutably retained before ordinary resume overwrites it");
  } finally { fs.rmSync(tempRoot, {recursive: true, force: true}); }
}

// The successor branch is not a reason-string exception. A receipt whose rebound token does not
// match the durable exact continuation identity must fail closed before the ordinary child starts.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-orchestrator-materialization-successor-forged-"));
  const harness = fakeHarness(tempRoot, {materializationEpisode: "EP901"});
  let ep901Runs = 0;
  const runner = async args => {
    if (args.row.canonicalEpisode === "EP901" && !args.stopBefore && !args.env.BUILD1_QUALIFICATION_FAULT) {
      ep901Runs += 1;
      if (ep901Runs === 2) return fakeSuccessorMaterializationFollowup({...args, processId: 8893, receiptRecoveryToken: "forged-successor-token"});
    }
    return harness.campaignRunner(args);
  };
  try {
    await assert.rejects(() => orchestratePhase1Qualification({root: ROOT, campaign, map, runId: "unit-materialization-successor-forged",
      outputRoot: path.join(tempRoot, "receipts"), resolveHead: () => "a".repeat(40), workspaceFactory: harness.workspaceFactory,
      seedWorkspace: harness.seedWorkspace, campaignRunner: runner}), /materialization sparse successor did not preserve the exact S15 continuation identity/);
    assert.equal(ep901Runs, 2, "forged successor identity is rejected before an ordinary S15 resume child launches");
  } finally { fs.rmSync(tempRoot, {recursive: true, force: true}); }
}

// The successor continuation is not a separate self-consistent island: it must remain bound to
// the exact candidate batch materialized by the preceding S14 handoff. A foreign successor batch
// must fail before a third ordinary-resume child can launch.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-orchestrator-materialization-successor-foreign-batch-"));
  const harness = fakeHarness(tempRoot, {materializationEpisode: "EP901"});
  let ep901Runs = 0;
  const runner = async args => {
    if (args.row.canonicalEpisode === "EP901" && !args.stopBefore && !args.env.BUILD1_QUALIFICATION_FAULT) {
      ep901Runs += 1;
      if (ep901Runs === 2) return fakeSuccessorMaterializationFollowup({...args, processId: 8894, successorBatchHash: "9".repeat(64)});
    }
    return harness.campaignRunner(args);
  };
  try {
    await assert.rejects(() => orchestratePhase1Qualification({root: ROOT, campaign, map, runId: "unit-materialization-successor-foreign-batch",
      outputRoot: path.join(tempRoot, "receipts"), resolveHead: () => "a".repeat(40), workspaceFactory: harness.workspaceFactory,
      seedWorkspace: harness.seedWorkspace, campaignRunner: runner}), /materialization sparse successor did not preserve the exact S15 continuation identity/);
    assert.equal(ep901Runs, 2, "foreign successor batch is rejected before an ordinary S15 resume child launches");
  } finally { fs.rmSync(tempRoot, {recursive: true, force: true}); }
}

// The fresh ordinary-resume exception is narrow: it admits only the exact consumed sparse S15
// review-exhaustion boundary. A non-S15 terminal failure and an unrelated S15 classification must
// remain terminal even when they occur after the same otherwise-valid materialization seal.
for (const variant of [
  {label: "non-s15", failureStage: "S14", failureClassification: "review-resourcing-exhausted", reason: "fixture-non-s15-failure"},
  {label: "unrelated-s15", failureStage: "S15", failureClassification: "provider-timeout", reason: "provider-timeout"},
]) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `build1-orchestrator-materialization-${variant.label}-`));
  const harness = fakeHarness(tempRoot, {materializationEpisode: "EP901"});
  let ep901Runs = 0;
  const runner = async args => {
    if (args.row.canonicalEpisode === "EP901" && !args.stopBefore && !args.env.BUILD1_QUALIFICATION_FAULT) {
      ep901Runs += 1;
      if (ep901Runs === 2) return fakeIncompleteMaterializationFollowup({...args, ...variant, processId: variant.label === "non-s15" ? 8803 : 8804});
    }
    return harness.campaignRunner(args);
  };
  try {
    await assert.rejects(() => orchestratePhase1Qualification({root: ROOT, campaign, map, runId: `unit-materialization-${variant.label}`,
      outputRoot: path.join(tempRoot, "receipts"), resolveHead: () => "4".repeat(40), workspaceFactory: harness.workspaceFactory,
      seedWorkspace: harness.seedWorkspace, campaignRunner: runner}), /materialization sparse follow-up (?:is not an exact incomplete S15 boundary|did not preserve the exact incomplete S15 job boundary)/);
    assert.equal(ep901Runs, 2, `${variant.label} failure must be rejected before any fresh ordinary S15 resume child launches`);
  } finally { fs.rmSync(tempRoot, {recursive: true, force: true}); }
}

// A fresh ordinary S15 solve may discover a second minimal materialization frontier, but only under
// a new exact request/pair identity. Each generation is one-shot and the parent remains finitely bounded.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-orchestrator-materialization-two-generations-"));
  const harness = fakeHarness(tempRoot, {materializationEpisode: "EP901"});
  let ep901Runs = 0;
  const tokens = [];
  const runner = async args => {
    if (args.row.canonicalEpisode === "EP901" && !args.stopBefore && !args.env.BUILD1_QUALIFICATION_FAULT) {
      ep901Runs += 1;
      tokens.push(args.processToken);
      if (ep901Runs === 2) return fakeIncompleteMaterializationFollowup({...args, processId: 8812});
      if (ep901Runs === 3) return fakeMaterializationBoundary({...args, processId: 8813, name: "beat_two", candidateId: "fixture:two", requestedAt: "2026-09-04T18:00:03.000Z"});
      if (ep901Runs === 4) return fakeIncompleteMaterializationFollowup({...args, processId: 8814});
    }
    return harness.campaignRunner(args);
  };
  try {
    const result = await orchestratePhase1Qualification({root: ROOT, campaign, map, runId: "unit-materialization-two-generations", outputRoot: path.join(tempRoot, "receipts"),
      resolveHead: () => "2".repeat(40), workspaceFactory: harness.workspaceFactory, seedWorkspace: harness.seedWorkspace, campaignRunner: runner});
    assert.equal(result.receipt.status, "PASS");
    assert.equal(ep901Runs, 5, "two exact materialization generations each require sparse review plus a fresh ordinary resume");
    assert.equal(new Set(tokens).size, 5);
    const generations = result.receipt.sequential[0].materializationContinuation.generations;
    assert.equal(generations.length, 2);
    assert.notEqual(generations[0].requestSha256, generations[1].requestSha256, "materialization generations require new exact request bytes");
    assert.notEqual(generations[0].pairSetSha256, generations[1].pairSetSha256, "materialization generations require a new exact pair set, not timestamp-only churn");
  } finally { fs.rmSync(tempRoot, {recursive: true, force: true}); }
}

// Re-emitting the already-consumed pair under fresh timestamp bytes is stale graph state, not a new
// materialization generation. The exact pair-set identity must fail closed before another sparse child.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-orchestrator-materialization-repeat-"));
  const harness = fakeHarness(tempRoot, {materializationEpisode: "EP901"});
  let ep901Runs = 0;
  const runner = async args => {
    if (args.row.canonicalEpisode === "EP901" && !args.stopBefore && !args.env.BUILD1_QUALIFICATION_FAULT) {
      ep901Runs += 1;
      if (ep901Runs === 2) return fakeIncompleteMaterializationFollowup({...args, processId: 8822});
      if (ep901Runs === 3) return fakeMaterializationBoundary({...args, processId: 8823, name: "beat_one", candidateId: "fixture:one", requestedAt: "2026-09-04T18:00:13.000Z"});
    }
    return harness.campaignRunner(args);
  };
  try {
    await assert.rejects(() => orchestratePhase1Qualification({root: ROOT, campaign, map, runId: "unit-materialization-repeat", outputRoot: path.join(tempRoot, "receipts"),
      resolveHead: () => "3".repeat(40), workspaceFactory: harness.workspaceFactory, seedWorkspace: harness.seedWorkspace, campaignRunner: runner}), /repeated.*materialization.*pair|stale.*materialization/i);
    assert.equal(ep901Runs, 3, "repeated pair-set is rejected before launching a second exact sparse reviewer");
  } finally { fs.rmSync(tempRoot, {recursive: true, force: true}); }
}

{
  const row = campaign.episodes.find(candidate => candidate.canonicalEpisode === "EP901"), token = "typed-materialization-token";
  const base = {
    campaignId: campaign.campaignId,
    campaignEpisodeId: row.id,
    canonicalEpisode: row.canonicalEpisode,
    gitHead: "a".repeat(40),
    processToken: token,
    processId: 4001,
    exitCode: 1,
    status: "FAILED",
    canaryOutcome: {status: "no-progress", reason: "unchanged-boundary", nextStage: "S15", result: {status: "progressed", stage: "S14", nextStage: "S15", materializationRecovery: true, materializedPairs: 1}},
    terminalCompletion: {ok: false, reason: "runner-exit-nonzero"},
  };
  assert.equal(validateMaterializationContinuationExecution(base, {row, campaignId: campaign.campaignId, processToken: token, expectedHead: "a".repeat(40)}).materializedPairs, 1);
  assert.throws(() => validateMaterializationContinuationExecution({...base, canaryOutcome: {...base.canaryOutcome, result: {...base.canaryOutcome.result, materializedPairs: 0}}}, {row, campaignId: campaign.campaignId, processToken: token, expectedHead: "a".repeat(40)}), /not an exact typed S15 materialization continuation/, "zero-pair no-progress cannot be promoted into recovery");
  assert.throws(() => validateMaterializationContinuationExecution({...base, canaryOutcome: {...base.canaryOutcome, result: {status: "no-progress", stage: "S15", nextStage: "S15"}}}, {row, campaignId: campaign.campaignId, processToken: token, expectedHead: "a".repeat(40)}), /not an exact typed S15 materialization continuation/, "ordinary unchanged-boundary no-progress remains terminal to the parent");
  assert.throws(() => validateMaterializationContinuationExecution({...base, exitCode: 7}, {row, campaignId: campaign.campaignId, processToken: token, expectedHead: "a".repeat(40)}), /not an exact typed S15 materialization continuation/, "arbitrary nonzero exits are never accepted through the typed continuation path");
  assert.throws(() => validateMaterializationContinuationExecution({...base, exitCode: 0, status: "NONTERMINAL"}, {row, campaignId: campaign.campaignId, processToken: token, expectedHead: "a".repeat(40)}), /not an exact typed S15 materialization continuation/, "a zero-exit same-boundary receipt cannot mint a fresh materialization child");
}

// Even a syntactically exact nonzero receipt cannot continue when the current sparse marker is
// malformed/foreign. This validates the live request+marker identity gate, not only receipt shape.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-orchestrator-materialization-malformed-"));
  const harness = fakeHarness(tempRoot, {materializationEpisode: "EP901", malformedMaterialization: true});
  try {
    await assert.rejects(() => orchestratePhase1Qualification({
      root: ROOT,
      campaign,
      map,
      runId: "unit-materialization-malformed",
      outputRoot: path.join(tempRoot, "receipts"),
      resolveHead: () => "e".repeat(40),
      workspaceFactory: harness.workspaceFactory,
      seedWorkspace: harness.seedWorkspace,
      campaignRunner: harness.campaignRunner,
    }), /request\/marker identity is stale or malformed/);
    assert.equal(harness.timeline.filter(event => event === "run:sequential-01:EP901:terminal").length, 1, "malformed materialization evidence never launches a follow-up child");
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
}

// An ordinary exit-1 infrastructure failure must remain terminal and preserve its real child
// classification/message. It is never routed through the S14->S15 materialization validator and
// therefore cannot accidentally launch the one-use continuation child.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-orchestrator-blocked-infrastructure-"));
  const harness = fakeHarness(tempRoot, {blockedInfrastructureEpisode: "EP901"});
  const outputRoot = path.join(tempRoot, "parent-receipts");
  try {
    await assert.rejects(() => orchestratePhase1Qualification({
      root: ROOT,
      campaign,
      map,
      runId: "unit-blocked-infrastructure-s03",
      outputRoot,
      resolveHead: () => "f".repeat(40),
      workspaceFactory: harness.workspaceFactory,
      seedWorkspace: harness.seedWorkspace,
      campaignRunner: harness.campaignRunner,
    }), error => {
      assert.match(error.message, /B1Q-NEWS-001 terminal qualification process failed \(blocked-infrastructure at S03\)/);
      assert.match(error.message, /Memory/, "underlying infrastructure diagnostic remains visible");
      assert.doesNotMatch(error.message, /not an exact typed S15 materialization continuation/, "ordinary status-1 failure is not mislabeled as materialization recovery");
      return true;
    });
    assert.equal(harness.timeline.filter(event => event === "run:sequential-01:EP901:terminal").length, 1, "blocked S03 launches no follow-up child");
    assert.equal(harness.timeline.some(event => event.startsWith("materialization-boundary:")), false, "blocked S03 never enters typed materialization continuation");
    assert.equal(harness.timeline.some(event => event.startsWith("workspace:concurrency:")), false, "blocked S03 remains terminal before concurrency");
    const failure = JSON.parse(fs.readFileSync(path.join(outputRoot, "phase1-orchestration-receipt.json"), "utf8"));
    assert.equal(failure.status, "FAIL");
    assert.match(failure.failure.message, /blocked-infrastructure at S03/);
    assert.match(failure.failure.message, /Memory/);
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
}

// A sequential failure is terminal for the parent packet. It must not create, seed or launch any
// concurrency workspace, and the failure packet remains inspectable.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-orchestrator-fail-"));
  const harness = fakeHarness(tempRoot, { failSequentialEpisode: "EP903" });
  const outputRoot = path.join(tempRoot, "parent-receipts");
  try {
    await assert.rejects(() => orchestratePhase1Qualification({
      root: ROOT,
      campaign,
      map,
      runId: "unit-sequential-failure",
      outputRoot,
      resolveHead: () => "c".repeat(40),
      workspaceFactory: harness.workspaceFactory,
      seedWorkspace: harness.seedWorkspace,
      campaignRunner: harness.campaignRunner,
    }), /B1Q-FINTECH-003 terminal qualification process failed/);
    assert.equal(harness.timeline.some(event => event.startsWith("workspace:concurrency:")), false, "no concurrent workspace may exist after sequential failure");
    const failureReceipt = path.join(outputRoot, "phase1-orchestration-receipt.json");
    assert.equal(fs.existsSync(failureReceipt), true);
    const failure = JSON.parse(fs.readFileSync(failureReceipt, "utf8"));
    assert.equal(failure.status, "FAIL");
    assert.equal(failure.concurrency, null);
    assert.deepEqual(failure.sequential.map(row => row.canonicalEpisode), ["EP901", "EP902"], "failed EP903 is never recorded as a successful sequential baseline row");
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

// The original generation is captured only when the live marker and durable recovery describe the
// same exact seal; a foreign durable identity cannot be paired with an otherwise-valid marker.
{
  const tempRoot=fs.mkdtempSync(path.join(os.tmpdir(),"build1-orchestrator-live-marker-seal-drift-"));
  const harness=fakeHarness(tempRoot,{materializationEpisode:"EP901"});
  let ep901Runs=0;
  const runner=async args=>{
    const result=await harness.campaignRunner(args);
    if(args.row.canonicalEpisode==="EP901"&&!args.stopBefore&&!args.env.BUILD1_QUALIFICATION_FAULT){
      ep901Runs+=1;
      if(ep901Runs===1){
        const seed=JSON.parse(fs.readFileSync(path.join(args.workspace.root,QUAL_ROOT,args.row.id,"seed-receipt.json"),"utf8"));
        const jobFile=path.join(args.workspace.root,"production/jobs",seed.jobId,"job.json"),job=JSON.parse(fs.readFileSync(jobFile,"utf8"));
        job.state.materializationRecovery.recoveryId="S15R-EP901-foreign-durable-seal";
        writeJson(jobFile,job);
      }
    }
    return result;
  };
  try {
    await assert.rejects(()=>orchestratePhase1Qualification({root:ROOT,campaign,map,runId:"unit-live-marker-seal-drift",outputRoot:path.join(tempRoot,"receipts"),
      resolveHead:()=>"8".repeat(40),workspaceFactory:harness.workspaceFactory,seedWorkspace:harness.seedWorkspace,campaignRunner:runner}),
      /request\/marker identity is stale or malformed|durable seal differs from the exact live marker seal|dispatch summary identity is stale or foreign/i);
    assert.equal(ep901Runs,1,"foreign durable recovery seal is rejected before sparse S15 child launch");
  } finally {fs.rmSync(tempRoot,{recursive:true,force:true});}
}
// A consumed sparse-materialization receipt is admissible only while every durable field still
// names the exact original S14->S15 generation seal. Request/batch/pair equality alone is not enough.
for (const variant of [
  {label:"recovery-id", mutate:(recovery)=>{recovery.recoveryId="S15R-EP901-foreign-recovery";}},
  {label:"recovery-token", mutate:(recovery)=>{recovery.recoveryToken="";}},
  {label:"frontier-digest", mutate:(recovery)=>{recovery.frontierDigest="0".repeat(64);}},
  {label:"dispatch-path", mutate:(recovery)=>{recovery.dispatchSummaryPath="build/runtime/maintenance/foreign-materialization-summary.json";}},
  {label:"dispatch-sha", mutate:(recovery)=>{recovery.dispatchSummarySha256="0".repeat(64);}},
  {label:"sparse-review-file", mutate:(recovery)=>{recovery.sparseReviewFile="assets/history/_review/foreign_frontier.json";}},
  {label:"attempts", mutate:(recovery)=>{recovery.attempts=2;}},
  {label:"max-attempts", mutate:(recovery)=>{recovery.maxAttempts=2;}},
  {label:"pairs", mutate:(recovery)=>{recovery.pairs=2;}},
  {label:"summary-bytes", mutate:(recovery,workspace)=>{fs.appendFileSync(path.join(workspace.root,recovery.dispatchSummaryPath),"\n");}},
]) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `build1-orchestrator-consumed-seal-${variant.label}-`));
  const harness = fakeHarness(tempRoot, {materializationEpisode:"EP901"});
  let ep901Runs=0;
  const runner=async args=>{
    if(args.row.canonicalEpisode==="EP901"&&!args.stopBefore&&!args.env.BUILD1_QUALIFICATION_FAULT){
      ep901Runs+=1;
      if(ep901Runs===2){
        const result=fakeIncompleteMaterializationFollowup({...args,processId:8700+variant.label.length});
        const seed=JSON.parse(fs.readFileSync(path.join(args.workspace.root,QUAL_ROOT,args.row.id,"seed-receipt.json"),"utf8"));
        const jobFile=path.join(args.workspace.root,"production/jobs",seed.jobId,"job.json"),job=JSON.parse(fs.readFileSync(jobFile,"utf8"));
        variant.mutate(job.state.materializationRecovery,args.workspace);
        writeJson(jobFile,job);
        return result;
      }
    }
    return harness.campaignRunner(args);
  };
  try {
    await assert.rejects(()=>orchestratePhase1Qualification({root:ROOT,campaign,map,runId:`unit-consumed-seal-${variant.label}`,
      outputRoot:path.join(tempRoot,"receipts"),resolveHead:()=>"7".repeat(40),workspaceFactory:harness.workspaceFactory,
      seedWorkspace:harness.seedWorkspace,campaignRunner:runner}),/consume the exact sealed request|sealed materialization generation|materialization generation seal|dispatch summary bytes/i,
      `${variant.label} drift must invalidate the consumed sparse-materialization generation`);
    assert.equal(ep901Runs,2,`${variant.label} drift must fail before ordinary S15 resume`);
  } finally { fs.rmSync(tempRoot,{recursive:true,force:true}); }
}

// The sparse child is a distinct OS process from the materialization-boundary child, and a later
// ordinary resume may not recycle any PID/token already used by that generation.
{
  const tempRoot=fs.mkdtempSync(path.join(os.tmpdir(),"build1-orchestrator-sparse-pid-reuse-"));
  const harness=fakeHarness(tempRoot,{materializationEpisode:"EP901"});
  let runs=0,boundaryPid=null;
  const runner=async args=>{
    if(args.row.canonicalEpisode==="EP901"&&!args.stopBefore&&!args.env.BUILD1_QUALIFICATION_FAULT){
      runs+=1;
      if(runs===1){const result=await harness.campaignRunner(args);boundaryPid=result.pid;return result;}
      if(runs===2)return fakeIncompleteMaterializationFollowup({...args,processId:boundaryPid});
    }
    return harness.campaignRunner(args);
  };
  try {
    await assert.rejects(()=>orchestratePhase1Qualification({root:ROOT,campaign,map,runId:"unit-sparse-pid-reuse",outputRoot:path.join(tempRoot,"receipts"),
      resolveHead:()=>"6".repeat(40),workspaceFactory:harness.workspaceFactory,seedWorkspace:harness.seedWorkspace,campaignRunner:runner}),/fresh.*process|reused.*PID|process identity/i);
    assert.equal(runs,2,"reused sparse-child PID fails before ordinary resume");
  } finally {fs.rmSync(tempRoot,{recursive:true,force:true});}
}
{
  const tempRoot=fs.mkdtempSync(path.join(os.tmpdir(),"build1-orchestrator-ordinary-pid-reuse-"));
  const harness=fakeHarness(tempRoot,{materializationEpisode:"EP901"});
  let runs=0,boundaryPid=null;
  const runner=async args=>{
    if(args.row.canonicalEpisode==="EP901"&&!args.stopBefore&&!args.env.BUILD1_QUALIFICATION_FAULT){
      runs+=1;
      if(runs===1){const result=await harness.campaignRunner(args);boundaryPid=result.pid;return result;}
      if(runs===2)return fakeIncompleteMaterializationFollowup({...args,processId:9902});
      if(runs===3){
        const result=await harness.campaignRunner(args),executionFile=path.join(args.workspace.root,QUAL_ROOT,args.row.id,"execution-receipt.json");
        const doc=JSON.parse(fs.readFileSync(executionFile,"utf8"));doc.processId=boundaryPid;writeJson(executionFile,doc);
        return {...result,pid:boundaryPid};
      }
    }
    return harness.campaignRunner(args);
  };
  try {
    await assert.rejects(()=>orchestratePhase1Qualification({root:ROOT,campaign,map,runId:"unit-ordinary-pid-reuse",outputRoot:path.join(tempRoot,"receipts"),
      resolveHead:()=>"5".repeat(40),workspaceFactory:harness.workspaceFactory,seedWorkspace:harness.seedWorkspace,campaignRunner:runner}),/fresh.*process|reused.*PID|process identity/i);
    assert.equal(runs,3,"ordinary resume PID reuse is rejected at the reused child");
  } finally {fs.rmSync(tempRoot,{recursive:true,force:true});}
}

// Every execution child is exact-detached-HEAD evidence: ordinary terminal, restart-stop, fault,
// and materialization boundaries all fail closed if the receipt advertises another commit.
for(const variant of ["terminal","restart-stop","fault","materialization"]){
  const tempRoot=fs.mkdtempSync(path.join(os.tmpdir(),`build1-orchestrator-wrong-head-${variant}-`));
  const harness=fakeHarness(tempRoot,{...(variant==="materialization"?{materializationEpisode:"EP901"}:{})});
  let changed=false;
  const runner=async args=>{
    const result=await harness.campaignRunner(args);
    const isTarget=(variant==="terminal"&&args.row.canonicalEpisode==="EP903"&&!args.stopBefore&&!args.env.BUILD1_QUALIFICATION_FAULT)||
      (variant==="restart-stop"&&args.row.canonicalEpisode==="EP902"&&Boolean(args.stopBefore))||
      (variant==="fault"&&args.row.canonicalEpisode==="EP905"&&Boolean(args.env.BUILD1_QUALIFICATION_FAULT))||
      (variant==="materialization"&&args.row.canonicalEpisode==="EP901"&&!args.stopBefore&&!args.env.BUILD1_QUALIFICATION_FAULT&&!changed);
    if(isTarget){
      const executionFile=path.join(args.workspace.root,QUAL_ROOT,args.row.id,"execution-receipt.json"),doc=JSON.parse(fs.readFileSync(executionFile,"utf8"));
      doc.gitHead="f".repeat(40);writeJson(executionFile,doc);changed=true;
    }
    return result;
  };
  try {
    await assert.rejects(()=>orchestratePhase1Qualification({root:ROOT,campaign,map,runId:`unit-wrong-head-${variant}`,outputRoot:path.join(tempRoot,"receipts"),
      resolveHead:()=>"4".repeat(40),workspaceFactory:harness.workspaceFactory,seedWorkspace:harness.seedWorkspace,campaignRunner:runner}),/exact.*HEAD|HEAD.*mismatch/i,
      `${variant} child with foreign gitHead must fail closed`);
    assert.equal(changed,true,`${variant} wrong-head fixture reached its intended child`);
  } finally {fs.rmSync(tempRoot,{recursive:true,force:true});}
}
console.log("build1 Phase1 qualification orchestrator tests passed");
