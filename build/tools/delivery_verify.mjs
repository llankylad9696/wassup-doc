#!/usr/bin/env node
// S28 validates current canonical evidence; it never accepts a render or authorizes cleanup.
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {requireStageContext} from "./lib/stage_context.mjs";
import {DELIVERY_FILES,atomicJson,binding,validateDeliveryInputs} from "./lib/delivery_integrity.mjs";
verifyGateIntegrity("delivery_verify.mjs"); requireStageContext("delivery_verify.mjs");
const root=process.cwd(),ep=(process.argv.find(x=>/^EP\d{3}$/i.test(x))||"").toUpperCase();if(!ep)throw new Error("usage: npm run delivery:verify -- EP### ");
const checked=validateDeliveryInputs(root,ep),doc={schemaVersion:2,episode:ep,status:"delivery-verified",verifiedAt:new Date().toISOString(),assemblyRunId:checked.routed.identity.assemblyRunId,route:binding(root,DELIVERY_FILES.route),runSummary:binding(root,DELIVERY_FILES.summary),runSummaryIdentity:binding(root,DELIVERY_FILES.identity),finalMediaPass:binding(root,DELIVERY_FILES.media),semanticQa:{...binding(root,DELIVERY_FILES.semantic),reviewSheet:binding(root,checked.semantic.sheetFile)},visualQa:binding(root,DELIVERY_FILES.visual),metadata:binding(root,DELIVERY_FILES.metadata),final:{path:checked.final,sha256:checked.media.finalSha256},executionMap:binding(root,DELIVERY_FILES.map)};
atomicJson(root,DELIVERY_FILES.verification,doc);console.log(`DELIVERY VERIFICATION PASS ${ep}: ${doc.final.sha256}`);
