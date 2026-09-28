#!/usr/bin/env node
// S30 purges episode media bytes after final delivery validation; project reset remains separately user-authorized.
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {requireStageContext} from "./lib/stage_context.mjs";
import {DELIVERY_FILES,atomicJson,binding,validateClose} from "./lib/delivery_integrity.mjs";
import {autoRevokeOnBuildCompletion,assertNoActiveBuildDelegation} from "./lib/build_delegation.mjs";
import {purgeEpisodeMedia,purgeTransientEpisodeMedia,readEpisodeMediaPurgeReceipt} from "./lib/episode_media_retention.mjs";
verifyGateIntegrity("project_close.mjs"); requireStageContext("project_close.mjs");
const root=process.cwd(),ep=(process.argv.find(x=>/^EP\d{3}$/i.test(x))||"").toUpperCase();if(!ep)throw new Error("usage: npm run project:close -- EP### ");
const purgeReceipt=readEpisodeMediaPurgeReceipt({root,episode:ep});
const complete=validateClose(root,ep,{purgeReceipt});
autoRevokeOnBuildCompletion({root,episode:ep,actor:"project-close",evidence:{episode:ep,stage:"S30",deliveryComplete:DELIVERY_FILES.complete}});
assertNoActiveBuildDelegation(root,"project close");
const transientMedia=purgeTransientEpisodeMedia({root,episode:ep,completion:complete});
const mediaCleanup=purgeEpisodeMedia({root,episode:ep});
const close={schemaVersion:3,episode:ep,status:"complete",closedAt:new Date().toISOString(),assemblyRunId:complete.assemblyRunId,deliveryComplete:binding(root,DELIVERY_FILES.complete),final:complete.final,metadata:complete.metadata,uploadMaster:complete.uploadMaster,finalWatchthrough:complete.finalWatchthrough,purgedTransientEpisodeMedia:transientMedia,retainedWorkingEvidenceScope:"declared owned roots, small JSON evidence and the delivered final video; episode-scoped candidate, preview, selected/generated and intermediate media bytes purged",mediaRetention:{policy:"purge-episode-media-at-S30",...mediaCleanup},eligibleForLaterCleanup:true,cleanupAuthority:"separate user-only final_acceptance two-message flow"};
atomicJson(root,"build/project_close.json",close);console.log(`PROJECT CLOSE ${ep}: complete; purged ${mediaCleanup.filesRemoved} media files (${mediaCleanup.bytesFreed} bytes)`);
