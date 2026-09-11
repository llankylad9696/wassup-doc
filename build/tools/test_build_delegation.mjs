import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {activateBuildDelegation,appendDelegatedApproval,assertNoActiveBuildDelegation,authorizeMediaReviewTransmission,autoRevokeOnBuildCompletion,mediaReviewTransmissionAuthority,readBuildDelegation,revokeMediaReviewTransmission,updateBuildDelegation,validateDelegatedValidationEvidence} from "./lib/build_delegation.mjs";
import {classifyDelegatedGateReapproval,delegatedProtectedFileHashes,resolveGateAuthority} from "./lib/gate_integrity.mjs";
import {episodeFrom} from "./lib/stage_journal.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"build-delegation-"));
fs.mkdirSync(path.join(root,"build"),{recursive:true});
fs.writeFileSync(path.join(root,"build","production_mode.json"),JSON.stringify({episode:["EP",String(2).padStart(3,"0")].join("")}));
const episode=episodeFrom(root);
const otherEpisode=["EP",String(Number(episode.slice(2))+1).padStart(3,"0")].join("");
const protectedHashFixture=delegatedProtectedFileHashes(
  ["build/tools/refresh_provider_limits.mjs","build/tools/lib/gate_integrity.mjs"],
  {"build/tools/refresh_provider_limits.mjs":"auto-hash","build/tools/lib/gate_integrity.mjs":"hardcoded-hash"},
);
assert.deepEqual(protectedHashFixture,{"build/tools/lib/gate_integrity.mjs":"hardcoded-hash"},"delegated evidence binds HARDCODED drift while AUTO-tier files retain their separate integrity path");
assert.equal(classifyDelegatedGateReapproval({priorCommit:"a".repeat(40),commit:"b".repeat(40),affectedGateState:["build/tools/lib/gate_integrity.mjs"]}),"protected-drift-repin","real gate drift retains the ordinary delegated re-pin path");
assert.equal(classifyDelegatedGateReapproval({priorCommit:"a".repeat(40),commit:"b".repeat(40),affectedGateState:[],priorIsAncestor:true}),"exact-head-rebind","an evidence-only descendant HEAD can be classified without fabricating gate drift");
assert.throws(()=>classifyDelegatedGateReapproval({priorCommit:"a".repeat(40),commit:"a".repeat(40),affectedGateState:[],priorIsAncestor:true}),/new committed exact HEAD/,"same-commit delegated reapproval remains forbidden");
assert.throws(()=>classifyDelegatedGateReapproval({priorCommit:"a".repeat(40),commit:"b".repeat(40),affectedGateState:[],priorIsAncestor:false}),/ancestor/,"unrelated commit lineage cannot use exact-head rebind");
try {
  assert.throws(()=>resolveGateAuthority({root,actor:"agent",reapprove:true,interactive:false}),/no active user-delegated build authority/,"agent approval fails without delegation");
  const limitedRoot=fs.mkdtempSync(path.join(os.tmpdir(),"build-delegation-limited-"));
  try {
    activateBuildDelegation({root:limitedRoot,actor:"agent",authorizedBy:"user",episode,reason:"User delegates validation-only work without protected gate re-pin authority.",capabilities:["protected-validation"]});
    assert.throws(()=>resolveGateAuthority({root:limitedRoot,actor:"agent",reapprove:true,interactive:false}),/lacks capability protected-gate-repin/,"a delegated agent without explicit gate-repin capability is refused");
    const unknownRoot=fs.mkdtempSync(path.join(os.tmpdir(),"build-delegation-unknown-"));
    try { assert.throws(()=>activateBuildDelegation({root:unknownRoot,actor:"agent",authorizedBy:"user",episode,reason:"Unknown capability must never expand delegated authority.",capabilities:["protected-gate-repin","arbitrary-capability"]}),/unknown capability/,"unknown delegation capabilities fail closed"); }
    finally { fs.rmSync(unknownRoot,{recursive:true,force:true}); }
  } finally { fs.rmSync(limitedRoot,{recursive:true,force:true}); }
  const state=activateBuildDelegation({root,actor:"agent",authorizedBy:"user",episode,reason:"User explicitly delegates protected gate reapproval for the current development build.",capabilities:["protected-engineering-repair","protected-validation","protected-gate-repin","production-resume"]});
  assert.equal(state.authority,"delegated-by-user");
  assert.deepEqual(state.capabilities,["production-resume","protected-engineering-repair","protected-gate-repin","protected-validation"]);
  const handoffRoot=fs.mkdtempSync(path.join(os.tmpdir(),"build-delegation-handoff-"));
  try {
    const handoff=activateBuildDelegation({root:handoffRoot,actor:"agent",authorizedBy:"user",episode,reason:"User delegates a scoped Build-1 handoff fixture for authority migration tests.",capabilities:["production-resume"]});
    const updated=updateBuildDelegation({root:handoffRoot,actor:"agent",authorizedBy:"user",reason:"User explicitly transfers Build-1 architecture to Agent.Space Astra for the full project.",authorityRole:"Astra",episode:null,capabilities:["architecture-orchestration"]});
    assert.equal(updated.authorityRole,"Astra");
    assert.equal(updated.scope.episode,null,"Astra takeover must remove the old single-episode scope");
    assert.equal(updated.completion.episode,null,"Astra takeover must remove the old single-episode completion trigger");
    assert.deepEqual(updated.capabilities,["architecture-orchestration","production-resume"]);
    assert.equal(updated.authorityHistory.at(-1).delegationId,handoff.delegationId);
  } finally { fs.rmSync(handoffRoot,{recursive:true,force:true}); }
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"alibaba"}),null,"an active build delegation does not silently imply external transmission authority");
  assert.throws(()=>authorizeMediaReviewTransmission({root,actor:"agent",authorizedBy:"agent",reason:"Agent attempts to expand its own media transmission authority.",episodes:[episode],purposes:["candidate-review"],providers:["alibaba"]}),/explicit user authorization/);
  const transmission=authorizeMediaReviewTransmission({root,actor:"agent",authorizedBy:"user",reason:"User authorizes minimum-necessary project media review during the active build.",episodes:[episode],purposes:["candidate-review","semantic-visual-qa"],providers:["alibaba"]});
  assert.equal(transmission.actor,"agent"); assert.equal(transmission.authority,"delegated-by-user"); assert.equal(transmission.delegationId,state.delegationId);
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"alibaba"})?.delegationId,state.delegationId,"matching in-scope media transmission resolves without another prompt");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"gemini"}),null,"Alibaba scope does not authorize Gemini");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode:otherEpisode,purpose:"candidate-review",provider:"alibaba"}),null,"an authorization for another episode remains out of scope");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"media-review",provider:"alibaba"}),null,"an authorization for another purpose remains out of scope");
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
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"alibaba"}),null,"revoked transmission is denied at the authority boundary");
  assert.equal(revokeMediaReviewTransmission({root,actor:"agent",reason:`Repeat bounded ${episode} S15 transmission revocation safely.`}).revoked,false,"media transmission revocation is idempotent");
  assert.throws(()=>resolveGateAuthority({root,actor:"agent",reapprove:true,interactive:false}),/requires an explicit episode scope/,"scoped delegated gate authority requires an explicit episode");
  const authority=resolveGateAuthority({root,actor:"agent",reapprove:true,interactive:false,episode});
  assert.equal(authority.kind,"delegated"); assert.equal(authority.actor,"agent"); assert.equal(authority.delegation.delegationId,state.delegationId);
  assert.throws(()=>resolveGateAuthority({root,actor:"agent",reapprove:true,interactive:false,episode:otherEpisode}),/scoped to EP\d{3}, not EP\d{3}/,"delegated gate authority cannot cross its episode scope");
  const validationEvidence={schemaVersion:1,status:"passed",commit:"0123456789abcdef0123456789abcdef01234567",generatedAt:"2026-08-21T00:00:00.000Z",suites:[{mode:"critical",status:"passed",failed:0},{mode:"all",status:"passed",failed:0},{mode:"stress",status:"passed",failed:0}],protectedFiles:{"build/tools/lib/gate_integrity.mjs":"new"}};
  const exactEvidence=validateDelegatedValidationEvidence(validationEvidence,validationEvidence.commit);
  assert.equal(exactEvidence.commitBinding,"exact");
  assert.equal(exactEvidence.checkoutCommit,validationEvidence.commit);
  const mergeCommit="fedcba9876543210fedcba9876543210fedcba98";
  const eventPath=path.join(root,"github-pull-request-event.json");
  const repository="llankylad9696/wassup-doc",headRef="Build-1";
  fs.writeFileSync(eventPath,JSON.stringify({repository:{full_name:repository},pull_request:{head:{sha:validationEvidence.commit,ref:headRef,repo:{full_name:repository}}}}));
  const pullRequestEnv={GITHUB_ACTIONS:"true",GITHUB_EVENT_NAME:"pull_request",GITHUB_SHA:mergeCommit,GITHUB_EVENT_PATH:eventPath,GITHUB_HEAD_REF:headRef,GITHUB_REPOSITORY:repository};
  const pullRequestEvidence=validateDelegatedValidationEvidence({...validationEvidence,commit:mergeCommit},validationEvidence.commit,{runtimeEnv:pullRequestEnv});
  assert.equal(pullRequestEvidence.commit,validationEvidence.commit);
  assert.equal(pullRequestEvidence.checkoutCommit,validationEvidence.commit);
  assert.equal(pullRequestEvidence.workflowContextCommit,mergeCommit);
  assert.equal(pullRequestEvidence.commitBinding,"github-pull-request-head");
  assert.throws(()=>validateDelegatedValidationEvidence({...validationEvidence,commit:mergeCommit},validationEvidence.commit,{runtimeEnv:{...pullRequestEnv,GITHUB_HEAD_REF:"other"}}),/does not match/,"a mismatched PR head ref cannot bind merge-SHA evidence");
  fs.writeFileSync(eventPath,JSON.stringify({repository:{full_name:repository},pull_request:{head:{sha:"a".repeat(40),ref:headRef,repo:{full_name:repository}}}}));
  assert.throws(()=>validateDelegatedValidationEvidence({...validationEvidence,commit:mergeCommit},validationEvidence.commit,{runtimeEnv:pullRequestEnv}),/does not match/,"a different PR head SHA cannot authorize a delegated re-pin");
  assert.throws(()=>appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,commit:validationEvidence.commit,reason:"A protected baseline without validation evidence must fail closed.",affectedProtectedState:[{file:"build/tools/lib/gate_integrity.mjs",before:"old",after:"new"}]}),/protected validation evidence/,"delegated approval cannot use an implicit validation placeholder");
  assert.throws(()=>appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,commit:validationEvidence.commit,episode:otherEpisode,affectedProtectedState:[{file:"other",before:null,after:"new"}],validationEvidence}),/scoped to EP\d{3}, not EP\d{3}/,"delegated approval cannot cross its episode scope");
  assert.throws(()=>appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,commit:validationEvidence.commit,affectedProtectedState:[{file:"other",before:null,after:"new"}],validationEvidence:{...validationEvidence,status:"failed"}}),/not marked passed/,"failed validation cannot authorize a delegated re-pin");
  assert.throws(()=>appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,commit:validationEvidence.commit,affectedProtectedState:[{file:"other",before:null,after:"new"}],validationEvidence:{...validationEvidence,commit:"fedcba9876543210fedcba9876543210fedcba98"}}),/does not match/,"validation for another commit cannot authorize a delegated re-pin");
  assert.throws(()=>appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,commit:validationEvidence.commit,approvalKind:"protected-drift-repin",affectedProtectedState:[],validationEvidence}),/must name changed protected state/,"ordinary delegated repins cannot relabel a no-drift commit as protected drift");
  const rebindCommit="1111111111111111111111111111111111111111";
  const rebindEvidence={...validationEvidence,commit:rebindCommit};
  const rebind=appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,episode,commit:rebindCommit,approvalKind:"exact-head-rebind",reboundFromCommit:validationEvidence.commit,reason:"Commit-only qualification evidence advanced HEAD without changing protected bytes.",affectedProtectedState:[],validationEvidence:rebindEvidence});
  assert.equal(rebind.approvalKind,"exact-head-rebind");
  assert.equal(rebind.reboundFromCommit,validationEvidence.commit);
  assert.deepEqual(rebind.affectedProtectedState,[]);
  assert.throws(()=>appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,commit:"2222222222222222222222222222222222222222",approvalKind:"exact-head-rebind",reboundFromCommit:rebindCommit,affectedProtectedState:[{file:"x",before:"a",after:"b"}],validationEvidence:{...validationEvidence,commit:"2222222222222222222222222222222222222222"}}),/cannot claim protected drift/,"exact-head rebind audit records cannot conceal protected drift");
  const approval=appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,episode,commit:validationEvidence.commit,reason:"A real protected baseline change was committed and validated.",affectedProtectedState:[{file:"build/tools/lib/gate_integrity.mjs",before:"old",after:"new"}],validationEvidence});
  assert.equal(approval.actor,"agent"); assert.equal(approval.authority,"delegated-by-user"); assert.equal(approval.delegationId,state.delegationId);
  assert.deepEqual(approval.recoveryCapabilities,[],"gate-repin approval records no production-recovery capability unless it was explicitly delegated");
  assert.throws(()=>appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,episode,commit:approval.commit,affectedProtectedState:[{file:"x",before:null,after:"y"}],validationEvidence}),/already recorded/,"same commit cannot be approved twice");
  assert.throws(()=>assertNoActiveBuildDelegation(root,"final production preflight"),/refused while build delegation/,"final production cannot begin during active delegation");
  assert.equal(resolveGateAuthority({root,actor:"user",reapprove:true,interactive:true}).kind,"user","user approval remains available");
  const revoked=autoRevokeOnBuildCompletion({root,episode,actor:"project-close",evidence:{stage:"S30"}});
  assert.equal(revoked.status,"revoked"); assert.equal(readBuildDelegation(root).status,"revoked");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"alibaba"}),null,"project close revokes standing media transmission authority with the build delegation");
  assert.throws(()=>resolveGateAuthority({root,actor:"agent",reapprove:true,interactive:false}),/no active user-delegated build authority/,"agent approval fails after revocation");
  assert.doesNotThrow(()=>assertNoActiveBuildDelegation(root,"final production preflight"));
  console.log("test_build_delegation: PASS (explicit capabilities, delegated gate-repin boundary, validation-bound audit, completion revocation, final guard)");
} finally { fs.rmSync(root,{recursive:true,force:true}); }
