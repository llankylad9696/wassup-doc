import path from "node:path";
import {pathToFileURL} from "node:url";
import {runPStage} from "./lib/p_stage_runtime.mjs";
import {readRetainedS05,adaptRetainedS05,validateNarrationAlignment,writeNarrationAlignmentArtifact,assertNarrationTimingSource} from "./lib/narration_alignment.mjs";

export async function produceP02(context){
  const retained=readRetainedS05({root:context.root,episode:context.episode});const artifact=adaptRetainedS05({transcript:retained.transcript,audio:retained.audio,chapters:retained.chapters,episodeId:context.episode,engineCommit:context.runConfig.engineCommit});
  const validation=validateNarrationAlignment(artifact,{episodeId:context.episode,expectedAudioHash:retained.audio.sha256});if(!validation.valid)throw new Error(`retained alignment invalid: ${validation.errors.join("; ")}`);
  const outputPath=writeNarrationAlignmentArtifact({root:context.root,episode:context.episode,artifact});assertNarrationTimingSource({root:context.root,episode:context.episode,expectedAudioHash:retained.audio.sha256});const rel=path.relative(context.root,outputPath).replaceAll("\\","/");
  const words=artifact.words;const requirement={schemaVersion:1,episodeId:context.episode,alignmentHash:artifact.provenance.inputFingerprint,inputFingerprint:artifact.provenance.inputFingerprint,wordFrontier:{firstWordId:words[0]?.wordId,lastWordId:words.at(-1)?.wordId,wordCount:words.length}};
  return {outputs:[{role:"narration-alignment",relativePath:rel,payload:artifact,schema:"NarrationAlignmentV1"},{role:"alignment-receipt",relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/alignment_receipt.json`,payload:requirement,schema:"RequirementDerivationReceiptV1"}],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const r=await runPStage({stageId:"P02",argv,produce:produceP02});return r.status==="COMPLETE"?0:r.status==="DEFERRED"||r.status==="BACKOFF"?75:1;}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=await main();
