// P07 visual-mix repair planner (F22, 2026-10-17).
//
// The editor (Opus) chooses each shot's candidate and treatment for story and taste; the locked channel mix (designed ceiling,
// moving-footage and capability floors, per-treatment caps, no adjacent repeats) is an episode-wide numeric constraint set that a
// per-chapter editor rarely meets exactly. This planner finds the fewest single-shot swaps, among options P06 already checked and
// P07 already offered for that shot, that make the gate's own assessment (assessAllocationVisualMix) pass without adding storyboard
// variety violations. It decides nothing by itself: P07 hands the swaps back to the editor as a declared repair round.
import {assessAllocationVisualMix} from "./media_role_policy.mjs";

const unitKeyOf = row => `${row.beatId}@${row.wordStartMs}`;
const STILL_MOTION_MOVES = Object.freeze(["push-in", "pull-out", "pan", "parallax"]);

/** Gap of one violation: numeric targets by distance, every other violation (adjacent repeat, map mode) counts 1. */
export function mixViolationScore(violations = []) {
  return violations.reduce((sum, row) => {
    const actual = Number(row.actual), target = Number(row.target);
    return sum + 1 + (Number.isFinite(actual) && Number.isFinite(target) ? Math.abs(actual - target) * 100 : 0);
  }, 0);
}

/**
 * allocation: the merged StoryboardAllocationV1; unitOptions: Map unitKey -> offered options [{candidateId, treatmentId, parameterOptions?}];
 * overlays, candidates, registry, targets, categories: exactly the gate's inputs; varietyViolations(beats) -> count (the storyboard
 * variety evaluation; a swap may never raise it). Returns {ok, swaps:[{unitKey, from, to}], before, after}.
 */
export function planVisualMixRepair({allocation, unitOptions, overlays = [], candidates = [], registry, targets, categories = null, varietyViolations = () => 0, rhythmViolations = () => 0, originalityViolations = null, originalityViolationKeys = null, maxSwaps = 80, varietyChecks = 600, root, pendingShotCount = 0, comparableFitBand = null} = {}) {
  if (!Array.isArray(allocation?.beats) || !(unitOptions instanceof Map) || (!targets && typeof originalityViolations !== "function")) throw new TypeError("mix repair needs the allocation, offered options and locked mix or originality targets");
  const assess = beats => targets ? assessAllocationVisualMix({allocation: {...allocation, beats}, candidates, overlays, registry, targets, categories, root, pendingShotCount}) : {violations: [], rows: []};
  const originalityCount = beats => {
    if (typeof originalityViolations !== "function") return 0;
    const count = originalityViolations({...allocation, beats});
    if (!Number.isSafeInteger(count) || count < 0) throw new TypeError("originalityViolations must return a non-negative integer");
    return count;
  };
  const originalityKeys = beats => {
    if (typeof originalityViolationKeys !== "function") return [];
    return (originalityViolationKeys({...allocation, beats}) || []).map(row => typeof row === "string" ? {key: row} : ({key: row?.key || row?.rule, actual: row?.actual, target: row?.target ?? row?.limit, atMs: row?.atMs})).filter(row => row.key);
  };
  const combined = (assessment, beats) => [...assessment.violations, ...originalityKeys(beats)];
  // Sorted exactly as the gate sorts, so assessment.rows[i] describes beats[i].
  let beats = allocation.beats.map(row => ({...row})).sort((a, b) => a.wordStartMs - b.wordStartMs || String(a.beatId).localeCompare(String(b.beatId)));
  const before = assess(beats), swaps = [], misses = [], touched = new Set(), recordedMisses = new Set();
  let current = before, currentOriginality = originalityCount(beats), score = mixViolationScore(current.violations), variety = varietyViolations(beats), currentRhythm = rhythmViolations(beats);
  if (!Number.isSafeInteger(currentRhythm) || currentRhythm < 0) throw new TypeError("rhythmViolations must return a non-negative integer");
  // still-motion is one treatment with several camera moves (the variety rules count moves): each move is its own option.
  const expand = option => option.treatmentId === "still-motion" && !(option.parameterOptions || []).length ? STILL_MOTION_MOVES.map(value => ({...option, parameterOptions: [{name: "variant", value}]})) : [option];
  while ((current.violations.length || currentOriginality > 0 || currentRhythm > 0) && swaps.length < maxSwaps) {
    // Shots worth trying: for a ceiling, cap or adjacent-repeat miss only the shots that cause it; for a floor, every shot.
    const keys = current.violations.map(row => row.key), floorMiss = keys.some(key => /^(capabilityFloors.|minimum|availabilityHeroes.)/.test(key));
    const named = new Set(current.violations.flatMap(row => row.key.startsWith("variety.maximumSingleTreatmentShare.") ? [row.key.split(".").at(-1)] : row.key === "noConsecutiveSameTreatment" ? [String(row.actual)] : []));
    const fairUseMiss = keys.some(key => key.startsWith("fairUse."));
    const relevant = index => currentRhythm > 0 || currentOriginality > 0 || floorMiss || (fairUseMiss && current.rows[index]?.fairUse) || (keys.includes("maximumDesignedShare") && current.rows[index]?.designedTreatment) || (current.rows[index]?.treatmentIds || []).some(id => named.has(id));
    const trials = [];
    beats.forEach((row, index) => {
      const key = unitKeyOf(row);
      if (touched.has(key) || !relevant(index)) return; // one swap per shot: the editor reviews a short, readable list
      for (const option of (unitOptions.get(key) || []).flatMap(expand)) {
        if (option.candidateId === row.candidateId && option.treatmentId === row.treatmentId && JSON.stringify(option.parameterOptions || []) === JSON.stringify(row.parameterOptions || [])) continue;
        const trial = beats.slice();
        trial[index] = {...row, candidateId: option.candidateId, treatmentId: option.treatmentId, parameterOptions: option.parameterOptions || []};
        let assessment;
        try { assessment = assess(trial); } catch { continue; }
        const trialScore = mixViolationScore(assessment.violations);
        const trialOriginality = originalityCount(trial);
        const trialRhythm = rhythmViolations(trial);
        if (!Number.isSafeInteger(trialRhythm) || trialRhythm < 0) throw new TypeError("rhythmViolations must return a non-negative integer");
        if (trialRhythm <= currentRhythm && trialScore <= score && trialOriginality <= currentOriginality && (trialScore < score || trialOriginality < currentOriginality || trialRhythm < currentRhythm)) {
          const selected = (unitOptions.get(key) || []).find(item => item.candidateId === row.candidateId && item.treatmentId === row.treatmentId && JSON.stringify(item.parameterOptions || []) === JSON.stringify(row.parameterOptions || []));
          const fromFit = Number(selected?.intentFit?.score), toFit = Number(option.intentFit?.score);
          if (Number.isFinite(comparableFitBand) && comparableFitBand >= 0 && Number.isFinite(fromFit) && Number.isFinite(toFit) && Math.abs(fromFit - toFit) > comparableFitBand) {
            const missKey = `${key}\0${option.candidateId}\0${option.treatmentId}\0${JSON.stringify(option.parameterOptions || [])}`;
            if (!recordedMisses.has(missKey)) {
              recordedMisses.add(missKey);
              misses.push({unitKey:key,beatId:row.beatId,code:"OUTSIDE_COMPARABLE_INTENT_BAND",fromScore:fromFit,toScore:toFit,band:comparableFitBand,reason:"Mix repair would change this shot to an editorially incomparable candidate+treatment pair; the editor must keep the story choice."});
            }
            continue;
          }
          trials.push({index, key, option, trial, assessment, score: trialScore, originality: trialOriginality, rhythm: trialRhythm});
        }
      }
    });
    // Originality reductions rank first; a candidate may otherwise improve either constraint, but may worsen neither.
    let best = null;
    for (const row of trials.sort((x, y) => x.rhythm - y.rhythm || x.originality - y.originality || x.score - y.score || x.index - y.index).slice(0, varietyChecks)) { const value = varietyViolations(row.trial); if (value <= variety) { best = {...row, variety: value}; break; } }
    if (!best) break;
    swaps.push({unitKey: best.key, beatId: beats[best.index].beatId, wordStartMs: beats[best.index].wordStartMs,
      from: {candidateId: beats[best.index].candidateId, treatmentId: beats[best.index].treatmentId, parameterOptions: beats[best.index].parameterOptions || []},
      to: {candidateId: best.option.candidateId, treatmentId: best.option.treatmentId, parameterOptions: best.option.parameterOptions || []}});
    touched.add(best.key);
    beats = best.trial; current = best.assessment; currentOriginality = best.originality; score = best.score; variety = best.variety; currentRhythm = best.rhythm;
  }
  return {ok: current.violations.length === 0 && currentOriginality === 0 && currentRhythm === 0, swaps, misses, before: combined(before, allocation.beats), after: combined(current, beats), beats};
}
