// One rule for "can this treatment be fed by this requirement's data": every data kind the treatment
// requires must be available. Two call sites had the subset inverted (2026-10-08 rehearsal).
export function treatmentDataSatisfied(treatment, availableKinds) {
  const available = availableKinds instanceof Set ? availableKinds : new Set(availableKinds || []);
  return (Array.isArray(treatment?.requiredDataKinds) ? treatment.requiredDataKinds : []).every(kind => available.has(kind));
}

/** Data kinds available when a checked media candidate serves a requirement. */
export function candidateDataKinds(requirement) {
  return new Set([...(Array.isArray(requirement?.dataRefs) ? requirement.dataRefs.map(ref => ref?.kind).filter(Boolean) : []), "media-candidate"]);
}
