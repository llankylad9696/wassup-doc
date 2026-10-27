import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {activateBuildDelegation,appendDelegatedApproval,assertNoActiveBuildDelegation,authorizeMediaReviewTransmission,autoRevokeOnBuildCompletion,mediaReviewTransmissionAuthority,standingMediaReviewAuthority,STANDING_USER_AUTHORIZATIONS_FILE,readBuildDelegation,revokeMediaReviewTransmission} from "./lib/build_delegation.mjs";
import {interactiveUserApprovalStdio,resolveGateAuthority} from "./lib/gate_integrity.mjs";
import {episodeFrom} from "./lib/stage_journal.mjs";
import {computeEngineTreeHash} from "./lib/engine_tree.mjs";
import {protectedSuiteOutputEvidence, sha256} from "./protected_validation_evidence.mjs";

// A test's own "PASS G01 ..." sub-check lines never change the runner ledger digest.
assert.deepEqual(protectedSuiteOutputEvidence("PASS a.mjs 0.10s\nPASS G01 admission and pure dry-run\nFAIL b.mjs 2.00s timeout=5ms\nPASS c.mjs#2\n").outputRows,
  [{status: "PASS", test: "a.mjs"}, {status: "FAIL", test: "b.mjs"}, {status: "PASS", test: "c.mjs#2"}]);
// Echoed child output is indented by the runner; a nested suite's rows must not change the ledger
// (run 26 adoption: a fresh release-train run added 23 nested rows its cached release run lacked).
assert.deepEqual(protectedSuiteOutputEvidence("  PASS build/tools/test_fixture.mjs\n  ok\nPASS a.mjs 1.00s\r\n").outputRows, [{status: "PASS", test: "a.mjs"}]);
const hardeningRunner = fs.readFileSync(new URL("./verify_project_hardening.mjs", import.meta.url), "utf8");
assert.equal(hardeningRunner.match(/process\.stdout\.write\(indentChildOutput\(output\)\)/g)?.length, 2, "both hardening paths indent echoed child output");
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const git = (cwd, ...args) => {
  const result = spawnSync("git", args, {cwd, encoding: "utf8", windowsHide: true, shell: false});
  if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(" ")} failed`);
  return String(result.stdout || "").trim();
};

const root=makeTestTempDir("build-delegation-");
fs.mkdirSync(path.join(root,"build"),{recursive:true});
fs.mkdirSync(path.join(root,"build/config"),{recursive:true});
fs.writeFileSync(path.join(root,"build/config/engine_tree_policy.json"),JSON.stringify({schemaVersion:1,channelOwnedPaths:[],runtimeStatePaths:["build/runtime/**"],releaseArtifactPaths:["build/releases/**"]},null,2));
const retiredProviderIds=[["deep","seek"].join(""),["ali","baba"].join("")];
fs.writeFileSync(path.join(root,"build/config/llm_routing.json"),JSON.stringify({deprecatedProviders:Object.fromEntries(retiredProviderIds.map(provider=>[provider,"provider-deprecated"]))},null,2));
fs.writeFileSync(path.join(root,"engine.mjs"),"export const value = 1;\n");
git(root,"init","-b","fixture"); git(root,"config","user.name","Fixture"); git(root,"config","user.email","fixture@example.invalid"); git(root,"add","build/config/engine_tree_policy.json","engine.mjs"); git(root,"commit","-m","fixture engine tree");
const targetCommit=git(root,"rev-parse","HEAD"),engineTreeHash=computeEngineTreeHash(root,"HEAD").hash;
const activeEpisode=["EP",String(2).padStart(3,"0")].join(""),activeJobId="job-002";
fs.writeFileSync(path.join(root,"build","production_mode.json"),JSON.stringify({episode:["EP",String(999).padStart(3,"0")].join("")}));
fs.mkdirSync(path.join(root,"build"),{recursive:true});
fs.writeFileSync(path.join(root,"build","episode_cursor.json"),JSON.stringify({schemaVersion:2,episode:activeEpisode}));
fs.mkdirSync(path.join(root,"production","reservations",activeEpisode),{recursive:true});
fs.writeFileSync(path.join(root,"production","reservations",activeEpisode,"reservation.json"),JSON.stringify({episode:activeEpisode,jobId:activeJobId,status:"active"}));
fs.mkdirSync(path.join(root,"production","jobs",activeJobId),{recursive:true});
fs.writeFileSync(path.join(root,"production","jobs",activeJobId,"job.json"),JSON.stringify({episode:activeEpisode,jobId:activeJobId,state:{status:"running"}}));
const episode=episodeFrom(root);
assert.equal(episode,activeEpisode,"build delegation tests resolve the active reservation, not stale production_mode metadata");
const otherEpisode=["EP",String(Number(episode.slice(2))+1).padStart(3,"0")].join("");
try {
  assert.throws(()=>resolveGateAuthority({root,actor:"agent",reapprove:true,interactive:false}),/no active user-delegated build authority/,"agent approval fails without delegation");
  const limitedRoot=makeTestTempDir("build-delegation-limited-");
  try {
    activateBuildDelegation({root:limitedRoot,actor:"agent",authorizedBy:"user",userStatement:"The user authorizes validation-only work without protected gate re-pin authority.",episode,reason:"User delegates validation-only work without protected gate re-pin authority.",capabilities:["protected-validation"]});
    assert.throws(()=>resolveGateAuthority({root:limitedRoot,actor:"agent",reapprove:true,interactive:false}),/lacks capability protected-gate-repin/,"a delegated agent without explicit gate-repin capability is refused");
    const unknownRoot=makeTestTempDir("build-delegation-unknown-");
    try { assert.throws(()=>activateBuildDelegation({root:unknownRoot,actor:"agent",authorizedBy:"user",userStatement:"The user authorizes this fixture to test unknown capabilities.",episode,reason:"Unknown capability must never expand delegated authority.",capabilities:["protected-gate-repin","arbitrary-capability"]}),/unknown capability/,"unknown delegation capabilities fail closed"); }
    finally { removeTempDirSafe(unknownRoot); }
  } finally { removeTempDirSafe(limitedRoot); }
  const userStatement="The user explicitly delegates protected gate reapproval for the current development build.";
  const authoritySecret="W125_AUTHORITY_SECRET_778899";
  const previousAuthoritySecret=process.env.W125_TEST_SECRET;
  process.env.W125_TEST_SECRET=authoritySecret;
  try { assert.throws(()=>activateBuildDelegation({root,actor:"agent",authorizedBy:"user",userStatement:`The user authorizes ${authoritySecret}.`,episode,reason:"secret refusal",capabilities:["protected-validation"]}),/contains credential material/,"authority refuses statements that would persist a secret"); }
  finally { if(previousAuthoritySecret===undefined)delete process.env.W125_TEST_SECRET;else process.env.W125_TEST_SECRET=previousAuthoritySecret; }
  const state=activateBuildDelegation({root,actor:"agent",authorizedBy:"user",userStatement,episode,reason:"User explicitly delegates protected gate reapproval for the current development build.",capabilities:["protected-engineering-repair","protected-validation","protected-gate-repin","production-resume"]});
  assert.equal(state.authority,"delegated-by-user");
  assert.deepEqual(state.capabilities,["production-resume","protected-engineering-repair","protected-gate-repin","protected-validation"]);
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"gemini"}),null,"an active build delegation does not silently imply external transmission authority");
  assert.throws(()=>authorizeMediaReviewTransmission({root,actor:"agent",authorizedBy:"agent",reason:"Agent attempts to expand its own media transmission authority.",episodes:[episode],purposes:["candidate-review"],providers:["gemini"]}),/explicit user authorization/);
  for (const provider of retiredProviderIds) assert.throws(()=>authorizeMediaReviewTransmission({root,actor:"agent",authorizedBy:"user",userStatement:"The user authorizes checking deprecated media-provider rejection.",reason:"Deprecated media routes cannot receive transmission authority.",episodes:[episode],purposes:["candidate-review"],providers:[provider]}),/cannot authorize deprecated providers/);
  const transmissionStatement="The user authorizes minimum-necessary project media review during the active build.";
  const transmission=authorizeMediaReviewTransmission({root,actor:"agent",authorizedBy:"user",userStatement:transmissionStatement,reason:"User authorizes minimum-necessary project media review during the active build.",episodes:[episode],purposes:["candidate-review","semantic-visual-qa"],providers:["gemini"]});
  assert.equal(state.userStatement,userStatement,"authority records preserve the exact user statement without paraphrase");
  assert.equal(state.userStatementSha256,sha256(userStatement),"authority records bind the exact user statement bytes");
  assert.equal(transmission.userStatement,transmissionStatement,"media authorization records retain their distinct user statement");
  assert.equal(transmission.actor,"agent"); assert.equal(transmission.authority,"delegated-by-user"); assert.equal(transmission.delegationId,state.delegationId);
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"gemini"})?.delegationId,state.delegationId,"matching in-scope media transmission resolves without another prompt");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"unregistered-provider"}),null,"a provider outside the authorized scope is rejected");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode:otherEpisode,purpose:"candidate-review",provider:"gemini"}),null,"an authorization for another episode remains out of scope");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"media-review",provider:"gemini"}),null,"an authorization for another purpose remains out of scope");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"unapproved"}),null,"a provider outside the user-authorized scope remains a genuine gate");
  const authorizedMedia=readBuildDelegation(root).mediaReviewTransmission;
  assert.throws(()=>revokeMediaReviewTransmission({root,actor:"user",reason:"User actor must not directly perform delegated revocation."}),/PRODUCTION_AGENT=agent/,"media transmission revocation remains agent-attributed");
  assert.throws(()=>revokeMediaReviewTransmission({root,actor:"agent",reason:"too short"}),/substantive/,"media transmission revocation requires an auditable reason");
  const revokedMedia=revokeMediaReviewTransmission({root,actor:"agent",reason:`Bounded ${episode} S15 review outcome recorded; close transmission scope now.`});
  assert.equal(revokedMedia.revoked,true,"temporary media transmission authorization is revoked explicitly");
  const revokedState=readBuildDelegation(root),revokedAuthorization=revokedState.mediaReviewTransmission;
  assert.equal(revokedState.status,"active","revoking media transmission does not revoke standing build authority");
  assert.equal(revokedAuthorization.enabled,false,"revoked media transmission fails closed immediately");
  assert.equal(revokedAuthorization.delegationId,authorizedMedia.delegationId,"media revocation preserves the original delegation identity");
  assert.equal(revokedAuthorization.authorizedAt,authorizedMedia.authorizedAt,"media revocation preserves original authorization provenance");
  assert.deepEqual(revokedAuthorization.episodeScope,authorizedMedia.episodeScope,"media revocation preserves episode scope");
  assert.deepEqual(revokedAuthorization.allowedPurposes,authorizedMedia.allowedPurposes,"media revocation preserves purpose scope");
  assert.deepEqual(revokedAuthorization.allowedProviders,authorizedMedia.allowedProviders,"media revocation preserves provider scope");
  assert.equal(revokedAuthorization.revokedBy,"agent"); assert.match(revokedAuthorization.revokeReason,/Bounded EP\d{3}/);
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"gemini"}),null,"revoked transmission is denied at the authority boundary");
  assert.equal(revokeMediaReviewTransmission({root,actor:"agent",reason:`Repeat bounded ${episode} S15 transmission revocation safely.`}).revoked,false,"media transmission revocation is idempotent");
  assert.throws(()=>resolveGateAuthority({root,actor:"agent",reapprove:true,interactive:false}),/requires an explicit episode scope/,"scoped delegated gate authority requires an explicit episode");
  const authority=resolveGateAuthority({root,actor:"agent",reapprove:true,interactive:false,episode});
  assert.equal(authority.kind,"delegated"); assert.equal(authority.actor,"agent"); assert.equal(authority.delegation.delegationId,state.delegationId);
  assert.throws(()=>resolveGateAuthority({root,actor:"agent",reapprove:true,interactive:false,episode:otherEpisode}),/scoped to EP\d{3}, not EP\d{3}/,"delegated gate authority cannot cross its episode scope");
  const suiteResults=[
    {mode:"critical",status:"passed",failed:0,...protectedSuiteOutputEvidence("PASS fixture-critical.mjs 0.01s\n")},
    {mode:"all",status:"passed",failed:0,...protectedSuiteOutputEvidence("PASS fixture-all.mjs\n")},
    {mode:"stress",status:"not-required",failed:0,reason:"no declared supervisor/concurrency/lease/journal path changed since the previous release",changedPaths:[]},
  ];
  const validationEvidence={schemaVersion:2,status:"passed",commit:targetCommit,sourceCommit:targetCommit,generatedAt:"2026-08-21T00:00:00.000Z",engineTreeHash,engineTreeAlgorithm:"sha256(git-tree-content-v1)",stressRequired:false,changedPaths:[],suites:suiteResults,suiteResultsHash:sha256(suiteResults),protectedFiles:{"build/tools/lib/gate_integrity.mjs":"new"}};
  assert.throws(()=>appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,commit:targetCommit,reason:"A protected baseline without validation evidence must fail closed.",affectedProtectedState:[{file:"build/tools/lib/gate_integrity.mjs",before:"old",after:"new"}]}),/protected validation evidence/,"delegated approval cannot use an implicit validation placeholder");
  assert.throws(()=>appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,commit:targetCommit,episode:otherEpisode,affectedProtectedState:[{file:"other",before:null,after:"new"}],validationEvidence}),/scoped to EP\d{3}, not EP\d{3}/,"delegated approval cannot cross its episode scope");
  assert.throws(()=>appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,commit:targetCommit,affectedProtectedState:[{file:"other",before:null,after:"new"}],validationEvidence:{...validationEvidence,status:"failed"}}),/not marked passed/,"failed validation cannot authorize a delegated re-pin");
  assert.throws(()=>appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,commit:targetCommit,affectedProtectedState:[{file:"other",before:null,after:"new"}],validationEvidence:{...validationEvidence,engineTreeHash:"fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"}}),/engine tree hash does not match/,"evidence from a different engine tree cannot authorize a delegated re-pin");
  const approval=appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,commit:targetCommit,reason:"A real protected baseline change was committed and validated.",affectedProtectedState:[{file:"build/tools/lib/gate_integrity.mjs",before:"old",after:"new"}],validationEvidence});
  assert.equal(approval.actor,"agent"); assert.equal(approval.authority,"delegated-by-user"); assert.equal(approval.delegationId,state.delegationId);
  assert.deepEqual(approval.recoveryCapabilities,[],"gate-repin approval records no production-recovery capability unless it was explicitly delegated");
  assert.throws(()=>appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,episode,commit:approval.commit,affectedProtectedState:[{file:"x",before:null,after:"y"}],validationEvidence}),/already recorded/,"same commit cannot be approved twice");
  assert.throws(()=>assertNoActiveBuildDelegation(root,"final production preflight"),/refused while build delegation/,"final production cannot begin during active delegation");
  assert.equal(resolveGateAuthority({root,actor:"user",reapprove:true,interactive:true}).kind,"user","user approval remains available");
  const revoked=autoRevokeOnBuildCompletion({root,episode,actor:"project-close",evidence:{stage:"S30"}});
  assert.equal(revoked.status,"revoked"); assert.equal(readBuildDelegation(root).status,"revoked");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"gemini"}),null,"project close revokes standing media transmission authority with the build delegation");
  assert.throws(()=>resolveGateAuthority({root,actor:"agent",reapprove:true,interactive:false}),/no active user-delegated build authority/,"agent approval fails after revocation");
  assert.doesNotThrow(()=>assertNoActiveBuildDelegation(root,"final production preflight"));
  {
    // Standing user authorization: one exact, hash-bound user statement covers every channel/episode for its providers.
    const standingRoot=makeTestTempDir("standing-authority-");
    try {
      const statement="I authorize Gemini review for all channels";
      const file=path.join(standingRoot,...STANDING_USER_AUTHORIZATIONS_FILE.split("/"));
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(path.join(standingRoot,"build/config/llm_routing.json"),JSON.stringify({deprecatedProviders:Object.fromEntries(retiredProviderIds.map(provider=>[provider,"provider-deprecated"]))}));
      const grant={id:"fixture",enabled:true,authorizedBy:"user",authorizedAt:"2026-09-28T00:00:00.000Z",userStatement:statement,userStatementSha256:sha256(statement),allowedPurposes:["*"],allowedProviders:["gemini"]};
      fs.writeFileSync(file,JSON.stringify({schemaVersion:1,mediaReviewTransmission:[grant]}));
      const anyEpisode=["EP","912"].join("");
      assert.equal(mediaReviewTransmissionAuthority(standingRoot,{episode:anyEpisode,purpose:"candidate-review",provider:"gemini"})?.authority,"standing-user-authorization","a standing grant authorizes Gemini review without a per-episode delegation");
      assert.equal(standingMediaReviewAuthority(standingRoot,{purpose:"semantic-frame-review",provider:"gemini"})?.secretsAllowed,false,"standing grants never allow secrets");
      assert.equal(mediaReviewTransmissionAuthority(standingRoot,{episode:anyEpisode,purpose:"candidate-review",provider:"unregistered-provider"}),null,"a grant does not authorize an unregistered provider");
      fs.writeFileSync(file,JSON.stringify({schemaVersion:1,mediaReviewTransmission:[{...grant,userStatement:statement+" and more"}]}));
      assert.equal(standingMediaReviewAuthority(standingRoot,{purpose:"candidate-review",provider:"gemini"}),null,"an edited statement no longer matches its hash and grants nothing");
    } finally { removeTempDirSafe(standingRoot); }
  }
  
  // 2026-10-22: stage_runner piped stdout, so the user route always failed its TTY check; only an interactive user re-approval inherits.
  const userApproval={stage:"production-mode",childArgv:["node","build/tools/production_mode.mjs","--reapprove-gates","--reason","x"],agent:"user",stdinTTY:true,stdoutTTY:true};
  assert.equal(interactiveUserApprovalStdio(userApproval),true,"an interactive user re-approval gets the real terminal");
  for(const [label,change] of [["agent",{agent:"agent"}],["no stdin TTY",{stdinTTY:undefined}],["no stdout TTY",{stdoutTTY:false}],["other stage",{stage:"P05"}],["not a re-approval",{childArgv:["node","build/tools/production_mode.mjs","--adopt-release"]}]])
    assert.equal(interactiveUserApprovalStdio({...userApproval,...change}),false,`${label} keeps piped, redacted output`);
  const runner=fs.readFileSync(new URL("./stage_runner.mjs",import.meta.url),"utf8");
  assert.ok(runner.includes("stdio:interactiveUserApproval?\"inherit\":[\"inherit\",\"pipe\",\"pipe\"]"),"stage_runner spawns with the interactive-approval stdio choice");
  // 2026-10-22: gate integrity must not load the test runner or the release-evidence validator at runtime; they put ~400
  // tests' traces on ship tooling, so every runner edit re-ran them. The evidence validator loads only on the delegated re-pin path.
  const probe=spawnSync(process.execPath,["--input-type=module","-e",`import m from "node:module";const seen=new Set();m.registerHooks({resolve(s,c,n){const r=n(s,c);seen.add(r.url);return r;}});await import(${JSON.stringify(new URL("./lib/gate_integrity.mjs",import.meta.url).href)});console.log(JSON.stringify([...seen].filter(u=>u.endsWith("/affected_tests.mjs")||u.endsWith("/protected_validation_evidence.mjs"))));`],{encoding:"utf8",shell:false,windowsHide:true});
  assert.equal(probe.status,0,probe.stderr);
  assert.deepEqual(JSON.parse(probe.stdout.trim()),[],"gate_integrity's runtime closure excludes the test runner and the evidence validator");
  console.log("test_build_delegation: PASS (explicit capabilities, delegated gate-repin boundary, validation-bound audit, completion revocation, final guard)");
} finally { removeTempDirSafe(root); }
