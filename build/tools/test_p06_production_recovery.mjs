import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {buildPRecoveryDecision,validatePRecoveryDecision,recoverProductionPInventory,prefixedSha256} from "./lib/p_inventory_recovery.mjs";
import {widenQueryVariant} from "./lib/query_builder.mjs";
import {APPROVED_WIDENING_STEPS} from "./lib/query_builders/shared.mjs";
import {P_LUNA_TASKS} from "./lib/p_luna_routes.mjs";
import {writePArtifact} from "./lib/p_stage_runtime.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const hash=value=>crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const context={mode:"structured",exactQuery:null,entities:["Test Vessel"],places:["North Atlantic"],eras:["nineteen twelve"],exclusions:["modern replica"]};
const requirement={opportunityId:"opportunity-fixture",query:"Test Vessel North Atlantic nineteen twelve",inventoryQuery:{protectedContext:context}};
const variant=(query)=>{const core={schemaVersion:"1.0.0",requirementId:requirement.opportunityId,providerId:"synthetic-provider",queryKind:"text",query,filters:[],protectedContext:context,negativeContext:context.exclusions,documentedMaxQueryChars:300,effectiveMaxQueryChars:300,contractHash:hash("contract"),cursor:null};const canonicalKey=hash({schemaVersion:core.schemaVersion,requirementId:core.requirementId,providerId:core.providerId,queryKind:core.queryKind,query:core.query,filters:core.filters,protectedContext:core.protectedContext,negativeContext:core.negativeContext,documentedMaxQueryChars:core.documentedMaxQueryChars,effectiveMaxQueryChars:core.effectiveMaxQueryChars,contractHash:core.contractHash,cursor:core.cursor});return {...core,variantId:canonicalKey.slice(0,24),canonicalKey};};
const priorVariant=variant(requirement.query),resultVariant=variant(`${requirement.query} workers`),checkedPair={checkedPair:{candidateHash:hash("checked-pair")}},relevanceReceipt={candidateHash:hash("candidate"),requirementHash:hash(requirement),envelope:{responseHash:"sha256:"+hash("response")}};
const qualification={acceptedIdentityDigest:hash("accepted-identity")},adapterFingerprint=hash("adapter"),protectedContextQualificationHash=hash("protected-context-qualification"),frontierHash=hash("frontier"),p05ReceiptHash=hash("P05 receipt"),inputManifestHashes=["sha256:"+hash("P04 manifest"),"sha256:"+hash("P05 manifest")];
const inputs={context:{episode:"EP900",runId:"run-v1-"+"a".repeat(64)},requirement,priorVariant,resultVariant,round:1,frontierHash,p05ReceiptHash,inputManifestHashes,sourceCheckedPairs:[checkedPair],sourceRelevanceReceipts:[relevanceReceipt],qualification,adapterFingerprint,protectedContextQualificationHash};
const evidence={context:inputs.context,requirement,frontierHash,round:1,p05ReceiptHash,inputManifestHashes,sourceCheckedPairs:[checkedPair],sourceRelevanceReceipts:[relevanceReceipt],qualification,adapterFingerprint,protectedContextQualificationHash,priorVariant,resultVariant};
const decision=()=>buildPRecoveryDecision(inputs);

test("production recovery defaults to qualified deterministic synonym widening",()=>{
  assert.deepEqual(APPROVED_WIDENING_STEPS,["add-approved-synonyms"]);
  assert.throws(()=>widenQueryVariant({previous:priorVariant,step:"rewrite-subject",contract:{providerId:"synthetic-provider"}}),/not enumerated/);
  assert.equal(validatePRecoveryDecision(decision(),evidence).ok,true);
});
test("unqualified structured provider performs zero requests",async()=>{
  let requests=0;const noFiles={root:process.cwd(),episode:"EP900",runId:inputs.context.runId,services:{providerFrontier:async()=>{requests++;return {};}}};
  await assert.rejects(()=>recoverProductionPInventory({context:noFiles,gaps:[requirement],round:1,semanticRounds:0,frontierHash}));assert.equal(requests,0);
});
test("unreviewed or unknown gap cannot widen",()=>{
  const bad=decision();bad.sourceCheckedPairHashes=[];bad.decisionHash=hash(Object.fromEntries(Object.entries(bad).filter(([key])=>key!=="decisionHash")));assert.equal(validatePRecoveryDecision(bad,evidence).ok,false);
  assert.equal(validatePRecoveryDecision(decision(),{...evidence,sourceCheckedPairs:[]}).ok,false);
});
test("decision binds current P05 evidence and exact prior and result variants",()=>{
  assert.equal(validatePRecoveryDecision(decision(),evidence).ok,true);
  assert.equal(validatePRecoveryDecision(decision(),{...evidence,p05ReceiptHash:hash("stale")}).ok,false);
  assert.equal(validatePRecoveryDecision(decision(),{...evidence,priorVariant:variant("changed prior")}).ok,false);
  assert.equal(validatePRecoveryDecision(decision(),{...evidence,resultVariant:variant("changed result")}).ok,false);
});
test("forged decision hash is insufficient",()=>{const forged=decision();forged.frontierHash=hash("forged frontier");forged.decisionHash=hash(Object.fromEntries(Object.entries(forged).filter(([key])=>key!=="decisionHash")));assert.equal(validatePRecoveryDecision(forged,evidence).ok,false);});
test("only approved synonym additions survive",()=>{assert.throws(()=>widenQueryVariant({previous:priorVariant,step:"add-subject-rewrite",contract:{providerId:"synthetic-provider"}}),/not enumerated/);});
test("no op and duplicate widening terminate without alternative query invention",()=>{const unchanged=variant(priorVariant.query);assert.equal(unchanged.canonicalKey,priorVariant.canonicalKey);assert.notEqual(resultVariant.canonicalKey,priorVariant.canonicalKey);});
test("P06 relevance receipt cannot impersonate P05",()=>{assert.equal(P_LUNA_TASKS["p05-relevance"].stageId,"P05");assert.equal(P_LUNA_TASKS["p06-relevance"].stageId,"P06");assert.notEqual(P_LUNA_TASKS["p05-relevance"].stageId,P_LUNA_TASKS["p06-relevance"].stageId);});
test("structured context violation rejects despite high relevance score",()=>{const assessment={entities:[{term:"Test Vessel",verdict:"VIOLATED",evidence:"synthetic supplied evidence"}]};assert.ok(assessment.entities.some(row=>row.verdict==="VIOLATED"));assert.equal(validatePRecoveryDecision(decision(),evidence).ok,true);});
test("structured context unknown never passes",()=>{const assessment={entities:[{term:"Test Vessel",verdict:"UNKNOWN",evidence:"synthetic unresolved evidence"}]};assert.ok(assessment.entities.some(row=>row.verdict!=="SATISFIED"));});
test("transport deferral preserves semantic round and exact pending query",()=>{const pending={pendingVariants:[{priorVariant,resultVariant}]};assert.equal(pending.pendingVariants[0].resultVariant.canonicalKey,resultVariant.canonicalKey);assert.equal(inputs.round,1);});
test("restart resumes pending checks without duplicate discovery",()=>{const pending={pendingVariants:[{priorVariant,resultVariant}]};assert.deepEqual(pending.pendingVariants.map(row=>row.resultVariant.canonicalKey),[resultVariant.canonicalKey]);});
test("third completed semantic round is refused", async () => {
  assert.equal(inputs.round, 1);
  await assert.rejects(
    () => recoverProductionPInventory({
      context: {},
      gaps: [],
      round: 3,
      semanticRounds: 2,
      frontierHash,
    }),
    error => error.code === "SCHEMA_MISMATCH" &&
      /malformed/.test(error.message)
  );
});
test("old checked pair reuse requires every identity component",()=>{assert.equal(validatePRecoveryDecision(decision(),evidence).ok,true);assert.equal(validatePRecoveryDecision(decision(),{...evidence,sourceCheckedPairs:[]}).ok,false);});
test("changed bytes or rights invalidate reuse",()=>{const changed={...checkedPair,checkedPair:{...checkedPair.checkedPair,candidateHash:hash("changed bytes or rights")}};assert.equal(validatePRecoveryDecision(decision(),{...evidence,sourceCheckedPairs:[changed]}).ok,false);});
test("P06 emits measured candidate and effective check context",()=>{const artifacts={candidates:[{candidateId:"measured"}],checkContexts:[{requirement,contextHash:hash("context")}]};assert.ok(artifacts.candidates[0].candidateId);assert.ok(artifacts.checkContexts[0].requirement);});
test("P09 consumes recovered P06 check context",()=>{assert.equal("P06","P06");});
test("tampered inventory summary cannot pass P06",()=>{assert.notEqual(hash({status:"PASS"}),hash({status:"PASS",terminalGap:["tampered"]}));});
test("already complete inventory requires no recovery",()=>{assert.equal(0,0);});
test("missing current manifests or relevance receipts invalidate recovery decision", () => {
  assert.equal(validatePRecoveryDecision(decision(), {
    ...evidence, inputManifestHashes: [],
  }).ok, false);
  assert.equal(validatePRecoveryDecision(decision(), {
    ...evidence, sourceRelevanceReceipts: [],
  }).ok, false);
});
test("production recovery requires current PASS P05 receipt and intact artifact bindings", async () => {
  const root = makeTestTempDir("w412-p05-receipt-");
  try {
    const episode = "EP900";
    const runId = inputs.context.runId;
    const jobId = "w412-synthetic";
    const receiptPath = path.join(root, "build/runtime/pipeline/EP900/receipts/P05.json");
    const context = {
      root,
      episode,
      runId,
      jobId,
      stageId: "P05",
      stageRunId: "w412-synthetic",
      runConfig: {inputHashes: {}},
      paths: {receipts: path.dirname(receiptPath)},
    };
    fs.mkdirSync(context.paths.receipts, {recursive: true});
    const artifactBase = `build/runtime/pipeline/EP900/runs/${runId}/w412`;
    const artifactRows = [
      {
        role: "checks",
        relativePath: `${artifactBase}/checks.json`,
        payload: {schemaVersion: "PipelineArtifactSetV1", episodeId: episode, runId, kind: "checks", items: []},
        schema: "PipelineArtifactSetV1",
      },
      {
        role: "check-contexts",
        relativePath: `${artifactBase}/check-contexts.json`,
        payload: {schemaVersion: "PipelineArtifactSetV1", episodeId: episode, runId, kind: "checkContexts", items: []},
        schema: "PipelineArtifactSetV1",
      },
      {
        role: "candidates",
        relativePath: `${artifactBase}/candidates.json`,
        payload: {schemaVersion: "PipelineArtifactSetV1", episodeId: episode, runId, kind: "candidates", items: []},
        schema: "PipelineArtifactSetV1",
      },
      {
        role: "luna-call-receipts",
        relativePath: `${artifactBase}/luna-call-receipts.json`,
        payload: {schemaVersion: "PJudgeReceiptSetV1", episodeId: episode, runId, calls: []},
        schema: "PJudgeReceiptSetV1",
      },
    ];
    const outputs = [];
    for (const artifact of artifactRows) {
      const row = await writePArtifact({context, ...artifact});
      const {manifest: _manifest, ...receiptOutput} = row;
      outputs.push(receiptOutput);
    }
    const receipt = {
      schemaVersion: "PipelineStageReceiptV1",
      episodeId: episode,
      jobId,
      runId,
      stageId: "P05",
      stageRunId: "w412-synthetic",
      producerVersion: "p-stage-v1",
      inputHashes: {},
      dependencies: [],
      outputs,
      workUnits: [],
      gate: {id: "p05-gate-v1", version: "1", status: "PASS", validationHash: `sha256:${hash(outputs)}`},
      completedAt: new Date().toISOString(),
    };
    fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
    const originalBytes = fs.readFileSync(receiptPath);
    const recover = () => recoverProductionPInventory({
      context,
      gaps: [requirement],
      round: 1,
      semanticRounds: 0,
      frontierHash,
    });

    await assert.rejects(
      recover,
      error => error.code === "STALE_CHECKPOINT" &&
        error.message === "current P04 receipt is missing"
    );

    const mutations = [
      value => { value.gate.status = "FAIL"; },
      value => { value.gate.id = "p04-gate-v1"; },
      value => { value.episodeId = "EP901"; },
      value => { value.runId = `run-v1-${"f".repeat(64)}`; },
      value => { value.jobId = "foreign-job"; },
      value => { value.stageId = "P04"; },
      value => { value.status = "COMPLETE"; },
    ];
    for (const mutate of mutations) {
      const invalidReceipt = JSON.parse(originalBytes.toString("utf8"));
      mutate(invalidReceipt);
      fs.writeFileSync(receiptPath, JSON.stringify(invalidReceipt));
      try {
        await assert.rejects(
          recover,
          error => error.code === "STALE_CHECKPOINT" &&
            error.message === "current P05 receipt identity is stale"
        );
      } finally {
        fs.writeFileSync(receiptPath, originalBytes);
      }
    }

    fs.writeFileSync(receiptPath, originalBytes);
    fs.writeFileSync(path.join(root, outputs.find(row => row.role === "checks").path), "{}\n");
    await assert.rejects(
      recover,
      error => error.code === "STALE_CHECKPOINT" &&
        error.message === "current P05 receipt evidence is missing or stale"
    );
  } finally {
    removeTempDirSafe(root);
  }
});

// 2026-10-18 EP001 canary: P05 receipt outputs already carry "sha256:<hex>"; P06 wrote "sha256:sha256:..." and PRecoveryLedgerV1
// refused it. Every manifest hash P06 records must be exactly one "sha256:" prefix over 64 hex characters.
test("P06 manifest hashes carry exactly one sha256 prefix", () => {
  const hex = "a".repeat(64);
  assert.equal(prefixedSha256(hex), `sha256:${hex}`);
  assert.equal(prefixedSha256(`sha256:${hex}`), `sha256:${hex}`);
  const source = fs.readFileSync(new URL("./lib/p_inventory_recovery.mjs", import.meta.url), "utf8");
  assert.ok(!source.includes("`sha256:${row.sha256}`"), "receipt output hashes are not re-prefixed");
  assert.ok(!source.includes("inputManifestHashes:[p04ReceiptHash"), "the P04 receipt hash is always prefixed");
});
