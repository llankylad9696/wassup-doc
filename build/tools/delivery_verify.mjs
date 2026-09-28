#!/usr/bin/env node
// S28 validates current canonical evidence; it never accepts a render or authorizes cleanup.
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {requireStageContext} from "./lib/stage_context.mjs";
import {DELIVERY_FILES,atomicJson,binding,readJson,validateDeliveryInputs} from "./lib/delivery_integrity.mjs";
verifyGateIntegrity("delivery_verify.mjs"); requireStageContext("delivery_verify.mjs");
const root=process.cwd(),ep=(process.argv.find(x=>/^EP\d{3}$/i.test(x))||"").toUpperCase();if(!ep)throw new Error("usage: npm run delivery:verify -- EP### ");
let checked=validateDeliveryInputs(root,ep);
if(checked.standardsAudit){
  const report=readJson(root,checked.standardsAudit.path);
  report.deliveryPackaging={status:checked.packagingStandards.ok?"PASS":"FAIL",observed:checked.packagingStandards.observed,metrics:checked.packagingStandards.metrics,thumbnailConcepts:checked.packagingStandards.thumbnailConcepts,chapterCount:checked.packagingStandards.chapterCount,checkedAt:new Date().toISOString()};
  report.inputHashes={...(report.inputHashes||{}),...checked.standardsInputs};
  atomicJson(root,checked.standardsAudit.path,report);
  checked=validateDeliveryInputs(root,ep);
}
const doc={schemaVersion:3,episode:ep,status:"delivery-verified",verifiedAt:new Date().toISOString(),assemblyRunId:checked.routed.identity.assemblyRunId,route:binding(root,DELIVERY_FILES.route),runSummary:binding(root,DELIVERY_FILES.summary),runSummaryIdentity:binding(root,DELIVERY_FILES.identity),finalMediaPass:binding(root,DELIVERY_FILES.media),semanticQa:{...binding(root,DELIVERY_FILES.semantic),reviewSheet:binding(root,checked.semantic.sheetFile)},visualQa:binding(root,DELIVERY_FILES.visual),metadata:binding(root,DELIVERY_FILES.metadata),packaging:checked.packaging,uploadMaster:binding(root,checked.uploadMaster.path),finalWatchthrough:{pass:binding(root,"build/final_watchthrough_pass.json"),reviewSheet:binding(root,checked.watchthrough.sheetRelative),review:binding(root,"build/final_watchthrough_review.json")},...(checked.standardsAudit?{standardsAudit:checked.standardsAudit}:{}),final:{path:checked.final,sha256:checked.media.finalSha256},executionMap:binding(root,DELIVERY_FILES.map)};
atomicJson(root,DELIVERY_FILES.verification,doc);console.log(`DELIVERY VERIFICATION PASS ${ep}: ${doc.final.sha256}`);
