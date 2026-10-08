import {validateNarrationAlignment} from "./narration_alignment.mjs";
import {parseShotRuleId} from "./shot_units.mjs";

/** Reuse S09's gap-free timing invariant as a pure P03 check. */
export function adaptS09RequirementCoverage({context, requirements, scriptPackage, alignment} = {}) {
  if (!context || !Array.isArray(requirements) || !Array.isArray(scriptPackage?.beats)) throw new TypeError("P03 requirement coverage inputs are incomplete");
  const checked = validateNarrationAlignment(alignment, {episodeId: context.episode});
  if (!checked.valid) throw Object.assign(new Error(`current word alignment is invalid: ${checked.errors.join("; ")}`), {code:"SCHEMA_MISMATCH"});
  const bases = new Map();
  for (const row of requirements) if (row.kind === "base") {
    if (!bases.has(row.beatId)) bases.set(row.beatId, []);
    bases.get(row.beatId).push(row);
  }
  for (const [beatId, rows] of bases) if (rows.length > 1 && rows.some(row => parseShotRuleId(row.ruleId)?.beatId !== beatId)) throw Object.assign(new Error(`duplicate base requirement for ${beatId}`), {code:"SCHEMA_MISMATCH"});
  if (bases.size !== scriptPackage.beats.length || scriptPackage.beats.some(beat => !bases.has(beat.beatId))) throw Object.assign(new Error("every narrated beat must have exactly one base visual requirement"), {code:"COVERAGE_BLOCK"});
  const byBeat = new Map([...bases].map(([beatId, rows]) => [beatId, [...rows].sort((a, b) => a.sourceSpan.startMs - b.sourceSpan.startMs)]));
  const ordered = scriptPackage.beats.flatMap(beat => byBeat.get(beat.beatId));
  if(ordered.length&&ordered[0].timing.startMs!==0)throw Object.assign(new Error("base visual presentation must begin at audio time zero"),{code:"COVERAGE_BLOCK"});
  for(let i=0;i<ordered.length;i++){
    const current=ordered[i],next=ordered[i+1],expectedEnd=next?next.sourceSpan.startMs:alignment.audio.durationMs;
    if(current.timing.endMs!==expectedEnd||current.timing.endMs<=current.timing.startMs||next&&next.timing.startMs!==current.timing.endMs)throw Object.assign(new Error("base visual presentation intervals must partition audio duration with explicit holds across silent gaps"),{code:"COVERAGE_BLOCK"});
    if(current.timing.startWordId!==current.sourceSpan.wordIds[0]||current.timing.endWordId!==current.sourceSpan.wordIds.at(-1))throw Object.assign(new Error("presentation holds may not stretch or fabricate aligned word IDs"),{code:"SCHEMA_MISMATCH"});
  }
  return {episodeId:context.episode, beatIds:scriptPackage.beats.map(beat=>beat.beatId), presentationIntervals:scriptPackage.beats.map(beat=>{const rows=byBeat.get(beat.beatId);return {beatId:beat.beatId,startMs:rows[0].timing.startMs,endMs:rows.at(-1).timing.endMs};}), complete:true};
}

export function adaptS18InventoryGate({candidates,checks,opportunities,capabilitySnapshot,checkContexts}={}) {
  return {candidates,checks,opportunities,capabilitySnapshot,checkContexts};
}
