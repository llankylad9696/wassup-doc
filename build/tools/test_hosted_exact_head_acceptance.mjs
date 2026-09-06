#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import {
  HOSTED_ACCEPTANCE_RELATIVE,
  HOSTED_GATE_BUNDLE_KIND,
  HOSTED_GATE_BUNDLE_MAX_CHARS,
  HOSTED_WORKFLOW_PATH,
  createHostedGateBundle,
  hostedArtifactEntry,
  importHostedExactHeadAcceptance,
  provisionHostedGateBaseline,
  stageHostedQualificationArtifact,
  validateHostedArtifactArchive,
  validateHostedGithubMetadata,
  verifyHostedExactHeadAcceptanceReceipt,
} from "./lib/hosted_exact_head_acceptance.mjs";
import {validatePhase1GoalReceipt} from "./lib/build1_goal_completion.mjs";

const head="a".repeat(40), repository="llankylad9696/wassup-doc", runId="123456789", artifactId="987654321";
const fixtureEpisodes=Array.from({length:5},(_,index)=>`EP${String(901+index).padStart(3,"0")}`);
const restartProof=(episode,afterStage,stopBefore,ch)=>({status:"PASS",freshProcessProof:true,afterStage,stopBefore,path:`proof/${episode}.json`,sha256:ch.repeat(64)});
const mechanismProof=(type,ch)=>({status:"PASS",path:`proof/${type}.json`,sha256:ch.repeat(64)});
const r902=restartProof(fixtureEpisodes[1],"S09","S10","2"),r904=restartProof(fixtureEpisodes[3],"S25","S26","4"),r905=restartProof(fixtureEpisodes[4],"S15","S16","5");
const phase1={schemaVersion:1,status:"PASS",gitHead:head,sequential:[
  {canonicalEpisode:fixtureEpisodes[0],status:"PASS",faults:[]},
  {canonicalEpisode:fixtureEpisodes[1],status:"PASS",restartProof:r902,faults:[]},
  {canonicalEpisode:fixtureEpisodes[2],status:"PASS",faults:[]},
  {canonicalEpisode:fixtureEpisodes[3],status:"PASS",restartProof:r904,faults:[]},
  {canonicalEpisode:fixtureEpisodes[4],status:"PASS",restartProof:r905,faults:[
    {type:"provider-429",mechanismProof:mechanismProof("provider-429","6")},
    {type:"provider-timeout",mechanismProof:mechanismProof("provider-timeout","7")},
    {type:"stale-cache",mechanismProof:mechanismProof("stale-cache","8")},
    {type:"interrupted-checkpoint",mechanismProof:mechanismProof("interrupted-checkpoint","9")},
    {type:"worker-restart",restartProof:r905},
  ]},
],concurrency:{status:"PASS",canonicalEpisodes:[fixtureEpisodes[1],fixtureEpisodes[2]],isolatedWorkspaceProof:true,
  workspaces:[{root:"C:/hosted-fixture/ep902",dataDir:"C:/hosted-fixture/ep902/data"},{root:"C:/hosted-fixture/ep903",dataDir:"C:/hosted-fixture/ep903/data"}],
  rows:[
    {canonicalEpisode:fixtureEpisodes[1],pid:9202,processToken:"hosted-ep902-token",processWindow:{startedAtMs:1000,finishedAtMs:3000,observedChildWindow:true}},
    {canonicalEpisode:fixtureEpisodes[2],pid:9203,processToken:"hosted-ep903-token",processWindow:{startedAtMs:1500,finishedAtMs:2500,observedChildWindow:true}},
  ],
  temporalOverlapProof:{status:"PASS",overlapMs:1000,rows:[
    {canonicalEpisode:fixtureEpisodes[1],pid:9202,processToken:"hosted-ep902-token",startedAtMs:1000,finishedAtMs:3000,observedChildWindow:true},
    {canonicalEpisode:fixtureEpisodes[2],pid:9203,processToken:"hosted-ep903-token",startedAtMs:1500,finishedAtMs:2500,observedChildWindow:true},
  ]}}};
const phaseValidator=receipt=>validatePhase1GoalReceipt(receipt,{head});
const digest=value=>crypto.createHash("sha256").update(value).digest("hex");

// Minimal stored-ZIP builder for deterministic artifact fixtures. Production code only reads
// GitHub's ZIP; the test writes two entries without depending on a zip CLI or package.
const crcTable=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc32=bytes=>{let c=0xffffffff;for(const value of bytes)c=crcTable[(c^value)&0xff]^(c>>>8);return (c^0xffffffff)>>>0;};
function storedZip(entries){
  const locals=[],centrals=[];let offset=0;
  for(const [name,value] of entries){
    const nameBytes=Buffer.from(name),data=Buffer.from(value),crc=crc32(data);
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0,6);local.writeUInt16LE(0,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(nameBytes.length,26);
    locals.push(local,nameBytes,data);
    const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0,8);central.writeUInt16LE(0,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(data.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(nameBytes.length,28);central.writeUInt32LE(offset,42);
    centrals.push(central,nameBytes);offset+=local.length+nameBytes.length+data.length;
  }
  const centralBytes=Buffer.concat(centrals),localBytes=Buffer.concat(locals),eocd=Buffer.alloc(22);eocd.writeUInt32LE(0x06054b50,0);eocd.writeUInt16LE(entries.length,8);eocd.writeUInt16LE(entries.length,10);eocd.writeUInt32LE(centralBytes.length,12);eocd.writeUInt32LE(localBytes.length,16);
  return Buffer.concat([localBytes,centralBytes,eocd]);
}

const root=fs.mkdtempSync(path.join(os.tmpdir(),"hosted-exact-head-")),stageRoot=fs.mkdtempSync(path.join(os.tmpdir(),"hosted-exact-head-stage-")),gateRoot=fs.mkdtempSync(path.join(os.tmpdir(),"hosted-gate-"));
try{
  // Fresh hosted checkout provisioning transports an already-approved local runtime baseline; it
  // never derives approval from the hosted source tree. Export is allowed only while the exact
  // delegated authority is active, and provisioning revalidates the exact HEAD, full protected
  // hash map, delegated capability scope, and critical/all/stress validation evidence before a
  // create-only write of the ignored gate manifest.
  {
    const gateHead="c".repeat(40), episode=fixtureEpisodes[0], liveFiles={"package.json":digest("package"),"build/tools/lib/gate_integrity.mjs":digest("gate")};
    const validationEvidence={schemaVersion:1,status:"passed",commit:gateHead,generatedAt:"2026-09-02T20:00:00.000Z",suites:[
      {mode:"critical",status:"passed",failed:0},{mode:"all",status:"passed",failed:0},{mode:"stress",status:"passed",failed:0,rounds:5},
    ],protectedFiles:{...liveFiles}};
    const approval={actor:"agent",authority:"delegated-by-user",delegationId:"build-hosted-fixture",episode,commit:gateHead,reason:"fixture exact-head protected validation and delegated gate re-pin",timestamp:"2026-09-02T20:01:00.000Z",affectedProtectedState:[{file:"package.json",before:digest("old"),after:liveFiles["package.json"]}],validationEvidence,grantedCapabilities:["protected-gate-repin","protected-validation"],recoveryCapabilities:[]};
    const manifest={pinnedAt:"2026-09-02T20:01:01.000Z",pinnedBy:"agent",authority:"delegated-by-user",delegationId:approval.delegationId,reapproval:true,reason:approval.reason,commit:gateHead,files:{...liveFiles},autoApprovals:[],delegatedApprovals:[approval],grantedCapabilities:[...approval.grantedCapabilities],recoveryCapabilities:[]};
    const delegation={delegationId:approval.delegationId,scope:{episode},capabilities:[...approval.grantedCapabilities]};
    const requireDelegation=(_root,actor,{capability,episode:requested})=>{
      assert.equal(actor,"agent");assert.equal(requested,episode);assert.ok(delegation.capabilities.includes(capability));return delegation;
    };
    const hashFiles=()=>({...liveFiles});
    const exported=createHostedGateBundle({root:gateRoot,episode,actor:"agent",head:gateHead,manifest,hashFiles,requireDelegation});
    assert.equal(HOSTED_GATE_BUNDLE_MAX_CHARS,60_000);assert.ok(exported.bundle.length>0&&exported.bundle.length<HOSTED_GATE_BUNDLE_MAX_CHARS,"approved gate bundle stays inside workflow_dispatch transport bound");
    assert.equal(exported.bundleSha256,digest(exported.bundle),"export emits the exact transport digest used for the server-side seal");
    const payload=JSON.parse(zlib.gunzipSync(Buffer.from(exported.bundle,"base64")).toString("utf8"));
    assert.equal(payload.kind,HOSTED_GATE_BUNDLE_KIND);assert.equal(payload.gitHead,gateHead);assert.equal(payload.manifest.delegatedApprovals.length,1,"hosted carrier includes only the exact current delegated approval, not mutable history");
    const gateEnv={GITHUB_ACTIONS:"true",GITHUB_EVENT_NAME:"workflow_dispatch",GITHUB_REF_NAME:"Build-1",GITHUB_SHA:gateHead,EXPECTED_QUALIFICATION_HEAD:gateHead,BUILD1_HOSTED_GATE_BUNDLE_SHA256:exported.bundleSha256};
    const provisioned=provisionHostedGateBaseline({root:gateRoot,bundle:exported.bundle,episode,env:gateEnv,head:gateHead,hashFiles});
    assert.equal(provisioned.status,"PASS");assert.equal(provisioned.gitHead,gateHead);assert.equal(provisioned.delegationId,approval.delegationId);
    const written=JSON.parse(fs.readFileSync(path.join(gateRoot,"build","gate_manifest.json"),"utf8"));
    assert.equal(written.commit,gateHead);assert.deepEqual(written.files,liveFiles);assert.equal(written.delegatedApprovals[0].validationEvidence.commit,gateHead);
    assert.throws(()=>provisionHostedGateBaseline({root:gateRoot,bundle:exported.bundle,episode,env:gateEnv,head:gateHead,hashFiles}),/refuses to overwrite/,"hosted provisioning cannot replace an existing runtime baseline");
    fs.rmSync(path.join(gateRoot,"build","gate_manifest.json"),{force:true});
    assert.throws(()=>createHostedGateBundle({root:gateRoot,episode,actor:"agent",head:gateHead,manifest,hashFiles,requireDelegation:()=>{throw new Error("no active user-delegated build authority")}}),/no active user-delegated build authority/,"bundle export cannot mint authority when the delegated build authority is absent");
    assert.throws(()=>createHostedGateBundle({root:gateRoot,episode,actor:"agent",head:gateHead,manifest:{...manifest,delegatedApprovals:[]},hashFiles,requireDelegation}),/exact-HEAD delegated approval/,"export cannot fabricate a missing delegated approval");
    assert.throws(()=>createHostedGateBundle({root:gateRoot,episode,actor:"agent",head:gateHead,manifest:{...manifest,files:{...liveFiles,"package.json":digest("forged")}},hashFiles,requireDelegation}),/protected hashes do not match/,"export refuses a manifest forged for different protected bytes");
    const staleApproval={...approval,validationEvidence:{...validationEvidence,commit:"d".repeat(40)}};
    assert.throws(()=>createHostedGateBundle({root:gateRoot,episode,actor:"agent",head:gateHead,manifest:{...manifest,delegatedApprovals:[staleApproval]},hashFiles,requireDelegation}),/validation evidence commit does not match/,"export refuses validation evidence from another commit");
    const weakApproval={...approval,grantedCapabilities:["protected-gate-repin"]};
    assert.throws(()=>createHostedGateBundle({root:gateRoot,episode,actor:"agent",head:gateHead,manifest:{...manifest,delegatedApprovals:[weakApproval]},hashFiles,requireDelegation}),/lacks protected validation\/re-pin capabilities/,"export refuses approval without protected-validation authority");
    const priorGateHead="b".repeat(40),rebindApproval={...approval,approvalKind:"exact-head-rebind",reboundFromCommit:priorGateHead,affectedProtectedState:[],reason:"fixture exact-head evidence-only descendant rebind"};
    const rebindManifest={...manifest,reason:rebindApproval.reason,delegatedApprovals:[rebindApproval]};
    const rebindExported=createHostedGateBundle({root:gateRoot,episode,actor:"agent",head:gateHead,manifest:rebindManifest,hashFiles,requireDelegation,isAncestor:(ancestor,descendant)=>ancestor===priorGateHead&&descendant===gateHead});
    assert.equal(rebindExported.payload.manifest.delegatedApprovals[0].approvalKind,"exact-head-rebind","hosted carrier preserves the truthful no-drift approval class");
    assert.equal(rebindExported.payload.manifest.delegatedApprovals[0].affectedProtectedState.length,0,"hosted exact-head rebind never fabricates protected drift");
    assert.throws(()=>createHostedGateBundle({root:gateRoot,episode,actor:"agent",head:gateHead,manifest:rebindManifest,hashFiles,requireDelegation,isAncestor:()=>false}),/prior ancestor protected baseline/,"hosted export refuses an unrelated no-drift rebind lineage");
    const rebindEnv={...gateEnv,BUILD1_HOSTED_GATE_BUNDLE_SHA256:rebindExported.bundleSha256};
    const rebindProvisioned=provisionHostedGateBaseline({root:gateRoot,bundle:rebindExported.bundle,episode,env:rebindEnv,head:gateHead,hashFiles,isAncestor:(ancestor,descendant)=>ancestor===priorGateHead&&descendant===gateHead});
    assert.equal(rebindProvisioned.status,"PASS","hosted fresh checkout accepts a full-hash validated ancestor exact-head rebind");
    fs.rmSync(path.join(gateRoot,"build","gate_manifest.json"),{force:true});
    const forgedPayload={...payload,manifest:{...payload.manifest,files:{...liveFiles,"package.json":digest("tampered")}}};
    const forgedBundle=zlib.gzipSync(Buffer.from(JSON.stringify(forgedPayload))).toString("base64");
    assert.throws(()=>provisionHostedGateBaseline({root:gateRoot,bundle:forgedBundle,episode,env:gateEnv,head:gateHead,hashFiles}),/server-side approved SHA-256 seal/,"hosted runner rejects caller-tampered approval bytes before semantic admission");
    assert.throws(()=>provisionHostedGateBaseline({root:gateRoot,bundle:exported.bundle,episode,env:{...gateEnv,BUILD1_HOSTED_GATE_BUNDLE_SHA256:""},head:gateHead,hashFiles}),/requires the server-side approved bundle SHA-256 seal/,"dispatch input alone cannot establish approval provenance");
    assert.throws(()=>provisionHostedGateBaseline({root:gateRoot,bundle:exported.bundle,episode,env:{...gateEnv,BUILD1_HOSTED_GATE_BUNDLE_SHA256:digest("another-bundle")},head:gateHead,hashFiles}),/does not match the server-side approved SHA-256 seal/,"a different repository-secret seal cannot authorize the supplied bundle");
    assert.throws(()=>provisionHostedGateBaseline({root:gateRoot,bundle:exported.bundle,episode,env:{...gateEnv,GITHUB_ACTIONS:"false"},head:gateHead,hashFiles}),/only for a Build-1 workflow_dispatch/,"local process cannot pose as hosted gate provisioning");
    assert.throws(()=>provisionHostedGateBaseline({root:gateRoot,bundle:exported.bundle,episode,env:{...gateEnv,GITHUB_EVENT_NAME:"pull_request"},head:gateHead,hashFiles}),/only for a Build-1 workflow_dispatch/,"PR execution cannot bypass the serialized gate bundle dispatch boundary");
    assert.throws(()=>provisionHostedGateBaseline({root:gateRoot,bundle:"",episode,env:gateEnv,head:gateHead,hashFiles}),/requires one bounded approved gate bundle/,"fresh checkout without transported approval fails closed");
  }

  const phaseFile=path.join(root,"phase1.json");fs.writeFileSync(phaseFile,`${JSON.stringify(phase1,null,2)}\n`);
  const env={
    GITHUB_ACTIONS:"true",GITHUB_REPOSITORY:repository,GITHUB_RUN_ID:runId,GITHUB_RUN_ATTEMPT:"2",GITHUB_EVENT_NAME:"workflow_dispatch",GITHUB_SHA:head,QUALIFICATION_HEAD:head,
    GITHUB_WORKFLOW_REF:`${repository}/${HOSTED_WORKFLOW_PATH}@refs/heads/Build-1`,
  };
  const staged=stageHostedQualificationArtifact({root,phase1File:phaseFile,outputDir:stageRoot,env,phase1Validator:phaseValidator,head,repository});
  assert.equal(staged.artifactName,`build1-phase1-${head}-attempt-2`);
  const manifestBytes=fs.readFileSync(path.join(stageRoot,"hosted-run-manifest.json")),phaseBytes=fs.readFileSync(path.join(stageRoot,"phase1-orchestration-receipt.json"));
  const archive=storedZip([["hosted-run-manifest.json",manifestBytes],["phase1-orchestration-receipt.json",phaseBytes]]),archiveSha=crypto.createHash("sha256").update(archive).digest("hex");
  assert.deepEqual(JSON.parse(hostedArtifactEntry(archive,"phase1-orchestration-receipt.json").toString("utf8")),phase1);

  const run={id:Number(runId),status:"completed",conclusion:"success",head_sha:head,repository:{id:4242,full_name:repository},path:HOSTED_WORKFLOW_PATH,event:"workflow_dispatch",run_attempt:2};
  const artifact={id:Number(artifactId),name:`build1-phase1-${head}-attempt-2`,expired:false,digest:`sha256:${archiveSha}`,workflow_run:{id:Number(runId),repository_id:4242,head_sha:head}};
  assert.equal(validateHostedGithubMetadata({run,artifact,head,repository,runId}).ok,true);
  assert.equal(validateHostedArtifactArchive(archive,{head,repository,run,artifact,phase1Validator:phaseValidator}).ok,true);

  const apiJson=async(_repo,suffix)=>suffix.startsWith(`/actions/runs/${runId}/artifacts`)?{total_count:1,artifacts:[artifact]}:run;
  const imported=await importHostedExactHeadAcceptance({root,runId,head,repository,phase1Validator:phaseValidator,apiJson,downloadArtifact:async()=>archive});
  assert.equal(imported.receipt.status,"PASS");
  assert.equal(imported.receipt.artifactDigest,artifact.digest);
  const receiptFile=path.join(root,...HOSTED_ACCEPTANCE_RELATIVE.split("/"));
  assert.equal(fs.existsSync(receiptFile),true,"verified hosted import writes the canonical runtime acceptance receipt");
  const apiJsonSync=(_repo,suffix)=>suffix===`/actions/runs/${runId}`?run:artifact;
  const verified=verifyHostedExactHeadAcceptanceReceipt(root,{doc:imported.receipt,head,repository,phase1Validator:phaseValidator,apiJsonSync});
  assert.equal(verified.ok,true,verified.failures.join("; "));

  const failedRun={...run,conclusion:"failure"};
  assert.equal(validateHostedGithubMetadata({run:failedRun,artifact,head,repository,runId}).ok,false,"a hosted artifact cannot rescue a failed workflow result");
  const staleRun={...run,head_sha:"b".repeat(40)};
  assert.equal(validateHostedGithubMetadata({run:staleRun,artifact,head,repository,runId}).ok,false,"a successful run for another commit cannot satisfy exact-HEAD acceptance");
  const prRun={...run,event:"pull_request"};
  assert.equal(validateHostedGithubMetadata({run:prRun,artifact,head,repository,runId}).ok,false,"pull_request runs cannot satisfy the dispatch-only hosted full-five acceptance contract");
  const forged={...imported.receipt,runId:"555555555"};
  const forgedCheck=verifyHostedExactHeadAcceptanceReceipt(root,{doc:forged,head,repository,phase1Validator:phaseValidator,apiJsonSync:()=>{throw new Error("GitHub API has no such run")}});
  assert.equal(forgedCheck.ok,false,"locally rewriting PASS/run metadata cannot satisfy the live GitHub verifier");
  assert.match(forgedCheck.failures.join("; "),/GitHub API has no such run/);
  const changed=Buffer.from(archive);changed[changed.length-1]^=1;
  const digestDrift=validateHostedArtifactArchive(changed,{head,repository,run,artifact,phase1Validator:phaseValidator});
  assert.equal(digestDrift.ok,false,"local archive mutation is rejected by the GitHub artifact digest");

  assert.throws(()=>stageHostedQualificationArtifact({root,phase1File:phaseFile,outputDir:stageRoot,env:{...env,GITHUB_ACTIONS:"false"},phase1Validator:phaseValidator,head,repository}),/only inside GitHub Actions/,"local staging cannot pose as a hosted run");
  assert.throws(()=>stageHostedQualificationArtifact({root,phase1File:phaseFile,outputDir:stageRoot,env:{...env,GITHUB_EVENT_NAME:"pull_request"},phase1Validator:phaseValidator,head,repository}),/workflow_dispatch/,"pull_request staging cannot pose as dispatch-only hosted full-five evidence");

  const workflow=fs.readFileSync(path.join(process.cwd(),".github/workflows/full-project-hardening.yml"),"utf8");
  assert.match(workflow,/workflow_dispatch:\s*\n\s+inputs:\s*\n\s+gate_bundle:/,"manual hosted qualification declares the serialized approved-gate input");
  assert.match(workflow,/github\.event_name == 'workflow_dispatch' && github\.ref_name == 'Build-1'/,"manual Build-1 dispatch executes the hosted full-five job without PR mutation");
  assert.doesNotMatch(workflow,/build1-ep901-qualification:[\s\S]*?if:\s*\([^\n]*pull_request/,"full-five hosted qualification may not run on a PR that cannot carry the approved runtime gate bundle");
  assert.match(workflow,/EXPECTED_QUALIFICATION_HEAD:\s*\$\{\{ github\.sha \}\}/,"manual dispatch binds qualification to the selected exact branch commit");
  assert.match(workflow,/BUILD1_HOSTED_GATE_BUNDLE:\s*\$\{\{ inputs\.gate_bundle \}\}/,"approved gate bundle is passed through environment rather than command-line/log text");
  assert.match(workflow,/BUILD1_HOSTED_GATE_BUNDLE_SHA256:\s*\$\{\{ vars\.BUILD1_HOSTED_GATE_BUNDLE_SHA256 \}\}/,"dispatch input must match a server-side repository variable seal before provisioning");
  assert.match(workflow,new RegExp(`hosted_exact_head_acceptance\\.mjs gate-provision --episode ${fixtureEpisodes[0]}`),"fresh hosted checkout provisions only through the protected gate verifier");
  assert.match(workflow,/echo "QUALIFICATION_HEAD=\$actual" >> "\$GITHUB_ENV"/,"qualification head is recorded from git rev-parse HEAD after exact checkout verification");
  assert.match(workflow,/hosted_exact_head_acceptance\.mjs stage/);
  assert.match(workflow,/actions\/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a/,"hosted evidence upload action is immutable-SHA pinned");
  assert.match(workflow,/name: build1-phase1-\$\{\{ github\.sha \}\}-attempt-\$\{\{ github\.run_attempt \}\}/,"artifact name is exact-commit and run-attempt bound");
  assert.match(workflow,/permissions:\s*\n\s+contents: read/,"workflow preserves read-only repository token permissions");
}finally{
  fs.rmSync(root,{recursive:true,force:true});fs.rmSync(stageRoot,{recursive:true,force:true});fs.rmSync(gateRoot,{recursive:true,force:true});
}

console.log("test_hosted_exact_head_acceptance: PASS (approved gate transport + live GitHub run + exact HEAD + immutable artifact digest + hosted Phase1 semantics; local self-attestation rejected)");
