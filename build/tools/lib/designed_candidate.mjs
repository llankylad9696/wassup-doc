// W626: one definition of a designed candidate - a project-designed, data-driven graphic with no source media.
// P06 emits the inventory row, P07 allocates it, P08 passes it through, P10 materializes it. Kept dependency-free so every stage can import it.
export const DESIGNED_CANDIDATE_ID = /^designed:[a-f0-9]{24}$/;
export const DESIGNED_PROVENANCE = "project-designed";
export const isDesignedCandidateId = value => typeof value === "string" && DESIGNED_CANDIDATE_ID.test(value);
/** The source row a mix/classification check sees for a designed candidate (it has no P05 candidate row). */
export const designedSourceRow = candidateId => ({candidateId, mediaType: "designed", kind: "designed", provenance: DESIGNED_PROVENANCE, generated: false});
