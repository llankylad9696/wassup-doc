import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "../schema_check.mjs";
import {validateNarrationAlignment} from "../narration_alignment.mjs";
import {schema,digest,contained,readJson,byRole,result} from "../p_stage_gate_common.mjs";
import {loadChannelStandards} from "../channel_standards.mjs";

// W704: one span per package chapter, and the chapter count inside the channel's script.sectionCount hard gate (was a literal 8).
function chapterCountErrors(root,packageDoc,spanCount){
  const chapters=Array.isArray(packageDoc?.chapters)?packageDoc.chapters.length:null,errors=[];
  if(chapters===null||spanCount!==chapters)errors.push(`P02 chapter spans (${spanCount}) do not match the package chapters (${chapters ?? "missing"})`);
  let standards=null;try{const profile=JSON.parse(fs.readFileSync(path.join(root,"build","intelligence","channel_profile.json"),"utf8"));standards=loadChannelStandards(root,profile,{required:Boolean(profile.channel_id)});}catch(error){errors.push(`P02 cannot read the channel chapter standard: ${error.message}`);}
  const gate=standards?.metrics?.["script.sectionCount"]?.hardGate;
  if(gate&&(spanCount<Number(gate.floor)||spanCount>Number(gate.ceiling)))errors.push(`P02 chapter count ${spanCount} is outside the channel hard gate ${gate.floor}-${gate.ceiling}`);
  return errors;
}

export function validateP02({context,outputs=[],phase="post"}={}) {
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P01.json")))errors.push("missing prerequisite P01");return result(errors);}
  for(const [role,name] of [["narration-alignment","NarrationAlignmentV1"],["alignment-binding","P02NarrationAlignmentV1"],["alignment-receipt","RequirementDerivationReceiptV1"]]){const value=byRole(outputs,role);if(!value){errors.push(`P02 output ${role} is missing`);continue;}errors.push(...validateSchema(value,schema(name)).map(issue=>`${role}: ${issue}`));}
  const alignment=byRole(outputs,"narration-alignment"),binding=byRole(outputs,"alignment-binding"),receipt=byRole(outputs,"alignment-receipt");
  if(alignment){const check=validateNarrationAlignment(alignment,{episodeId:context.episode});if(!check.valid)errors.push(...check.errors);if(alignment.words.some(word=>Object.hasOwn(word,"phoneme")||Object.hasOwn(word,"phonemes"))||Object.hasOwn(alignment,"phonemes"))errors.push("P02 word alignment may not contain phoneme data");}
  if(binding&&alignment){const packageDoc=JSON.parse(fs.readFileSync(path.join(context.root,"scripts",context.episode,"script_package.v2.json"),"utf8"));if(binding.beatWordSpans.length!==packageDoc.beats.length)errors.push("P02 retained word spans do not cover all beats");errors.push(...chapterCountErrors(context.root,packageDoc,binding.chapterWordSpans.length));if(binding.audioInput.audioSha256!==alignment.audio?.sha256||binding.audioInput.durationMs!==alignment.audio?.durationMs||binding.audioInput.sampleRateHz!==alignment.audio?.sampleRateHz)errors.push("P02 retained-audio envelope differs from the word alignment");}
  if(binding){try{const intake=readJson(path.join(context.root,"build","intake",`${context.episode}.json`)),current=readJson(path.join(context.root,"build","intake","current_input_binding.json"));if(binding.audioInput.audioPath!==intake.inputs?.audio?.file||binding.audioInput.audioPath!==current.audio?.path||digest(contained(context.root,binding.audioInput.audioPath))!==`sha256:${binding.audioInput.audioSha256}`)errors.push("P02 retained-audio envelope does not bind the declared audio bytes");}catch(error){errors.push(`P02 retained-audio bytes could not be verified: ${error.message}`);}}
  if(receipt&&alignment&&(receipt.episodeId!==context.episode||receipt.alignmentHash!==alignment.provenance?.inputFingerprint||receipt.inputFingerprint!==alignment.provenance?.inputFingerprint||receipt.wordFrontier?.wordCount!==alignment.words?.length))errors.push("P02 alignment receipt does not bind the complete current word frontier");
  try{const transcript=readJson(path.join(context.root,"videos",context.episode,"build","transcript","audio.json")),bindingInput=readJson(path.join(context.root,"build","intake","current_input_binding.json")),episodeInput=readJson(path.join(context.root,"build","intake",`${context.episode}.json`));const declaredHash=transcript.audioSha256||transcript.audioHash||transcript.audio?.sha256,declaredFile=transcript.audioFile;if((declaredHash&&String(declaredHash).replace(/^sha256:/,"")!==bindingInput.audio?.sha256)||(declaredFile&&declaredFile!==episodeInput.inputs?.audio?.file)||transcript.audioDurationMs!==episodeInput.inputs?.audio?.durationMs||bindingInput.episode!==context.episode||episodeInput.inputs?.audio?.file!==bindingInput.audio?.path||!alignment||alignment.audio?.sha256!==bindingInput.audio?.sha256||alignment.audio?.durationMs!==episodeInput.inputs?.audio?.durationMs)errors.push("P02 transcript and intake audio binding is missing or stale");else if(digest(contained(context.root,episodeInput.inputs.audio.file))!==`sha256:${bindingInput.audio.sha256}`)errors.push("P02 retained audio bytes changed");}catch(error){errors.push(`P02 retained transcript/audio could not be verified: ${error.message}`);}
  return result(errors);
}
