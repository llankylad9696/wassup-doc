#!/usr/bin/env node
// S30 purges episode media bytes after final delivery validation; project reset remains separately user-authorized.
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {requireStageContext} from "./lib/stage_context.mjs";
import {DELIVERY_FILES,atomicJson,binding,validateClose} from "./lib/delivery_integrity.mjs";
import {autoRevokeOnBuildCompletion,assertNoActiveBuildDelegation} from "./lib/build_delegation.mjs";
import {purgeEpisodeMedia,purgeTransientEpisodeMedia,readEpisodeMediaPurgeReceipt} from "./lib/episode_media_retention.mjs";
verifyGateIntegrity("project_close.mjs"); requireStageContext("project_close.mjs");
const root=process.cwd(),ep=(process.argv.find(x=>/^EP\d{3}$/i.test(x))||"").toUpperCase();if(!ep)throw new Error("usage: npm run project:close -- EP### ");
const complete=validateClose(root,ep);
autoRevokeOnBuildCompletion({root,episode:ep,actor:"project-close",evidence:{episode:ep,stage:"S30",deliveryComplete:DELIVERY_FILES.complete}});
assertNoActiveBuildDelegation(root,"project close");
const close={schemaVersion:3,episode:ep,status:"complete",closedAt:new Date().toISOString(),assemblyRunId:complete.assemblyRunId,deliveryComplete:binding(root,DELIVERY_FILES.complete),final:complete.final,metadata:complete.metadata,uploadMaster:complete.uploadMaster,finalWatchthrough:complete.finalWatchthrough,mediaRetention:{status:"RETAINED_AWAITING_CLEAR",reason:"NOT_AUTHORIZED: awaiting episode-specific safe to clear confirmation"},eligibleForLaterCleanup:true};
atomicJson(root,"build/project_close.json",close);console.log(`PROJECT CLOSE ${ep}: complete; episode work retained pending safe to clear`);
