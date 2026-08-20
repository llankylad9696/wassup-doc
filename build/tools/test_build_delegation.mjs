import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {activateBuildDelegation,appendDelegatedApproval,assertNoActiveBuildDelegation,authorizeMediaReviewTransmission,autoRevokeOnBuildCompletion,mediaReviewTransmissionAuthority,readBuildDelegation} from "./lib/build_delegation.mjs";
import {resolveGateAuthority} from "./lib/gate_integrity.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"build-delegation-"));
const episode=["EP","002"].join("");
const otherEpisode=["EP",String(Number(episode.slice(2))+1).padStart(3,"0")].join("");
try {
  assert.throws(()=>resolveGateAuthority({root,actor:"agent",reapprove:true,interactive:false}),/no active user-delegated build authority/,"agent approval fails without delegation");
  const state=activateBuildDelegation({root,actor:"agent",authorizedBy:"user",episode,reason:"User explicitly delegates protected gate reapproval for the current development build."});
  assert.equal(state.authority,"delegated-by-user");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"alibaba"}),null,"an active build delegation does not silently imply external transmission authority");
  assert.throws(()=>authorizeMediaReviewTransmission({root,actor:"agent",authorizedBy:"agent",reason:"Agent attempts to expand its own media transmission authority.",episodes:[episode],purposes:["candidate-review"],providers:["alibaba"]}),/explicit user authorization/);
  const transmission=authorizeMediaReviewTransmission({root,actor:"agent",authorizedBy:"user",reason:"User authorizes minimum-necessary project media review during the active build.",episodes:[episode],purposes:["candidate-review","semantic-visual-qa"],providers:["alibaba"]});
  assert.equal(transmission.actor,"agent"); assert.equal(transmission.authority,"delegated-by-user"); assert.equal(transmission.delegationId,state.delegationId);
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"alibaba"})?.delegationId,state.delegationId,"matching in-scope media transmission resolves without another prompt");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"gemini"}),null,"Alibaba scope does not authorize Gemini");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode:otherEpisode,purpose:"candidate-review",provider:"alibaba"}),null,"an authorization for another episode remains out of scope");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"media-review",provider:"alibaba"}),null,"an authorization for another purpose remains out of scope");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"unapproved"}),null,"a provider outside the user-authorized scope remains a genuine gate");
  const authority=resolveGateAuthority({root,actor:"agent",reapprove:true,interactive:false});
  assert.equal(authority.kind,"delegated"); assert.equal(authority.actor,"agent"); assert.equal(authority.delegation.delegationId,state.delegationId);
  const approval=appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,commit:"0123456789abcdef0123456789abcdef01234567",reason:"A real protected baseline change was committed and validated.",affectedProtectedState:[{file:"build/tools/lib/gate_integrity.mjs",before:"old",after:"new"}],validationEvidence:{tests:["test_build_delegation"]}});
  assert.equal(approval.actor,"agent"); assert.equal(approval.authority,"delegated-by-user"); assert.equal(approval.delegationId,state.delegationId);
  assert.throws(()=>appendDelegatedApproval(root,{actor:"agent",authority:"delegated-by-user",delegationId:state.delegationId,commit:approval.commit,affectedProtectedState:[{file:"x",before:null,after:"y"}]}),/already recorded/,"same commit cannot be approved twice");
  assert.throws(()=>assertNoActiveBuildDelegation(root,"final production preflight"),/refused while build delegation/,"final production cannot begin during active delegation");
  assert.equal(resolveGateAuthority({root,actor:"user",reapprove:true,interactive:true}).kind,"user","user approval remains available");
  const revoked=autoRevokeOnBuildCompletion({root,episode,actor:"project-close",evidence:{stage:"S30"}});
  assert.equal(revoked.status,"revoked"); assert.equal(readBuildDelegation(root).status,"revoked");
  assert.equal(mediaReviewTransmissionAuthority(root,{episode,purpose:"candidate-review",provider:"alibaba"}),null,"project close revokes standing media transmission authority with the build delegation");
  assert.throws(()=>resolveGateAuthority({root,actor:"agent",reapprove:true,interactive:false}),/no active user-delegated build authority/,"agent approval fails after revocation");
  assert.doesNotThrow(()=>assertNoActiveBuildDelegation(root,"final production preflight"));
  console.log("test_build_delegation: PASS (explicit user delegation, agent attribution, one-shot audit, completion revocation, final guard)");
} finally { fs.rmSync(root,{recursive:true,force:true}); }
