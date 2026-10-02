// Compatibility exports retained for existing provider-normalizer callers.
export {
  CandidateNormalizationError,
  CandidateNormalizationError as ProviderShapeError,
  FIELD_STATE_VALUES,
  isCandidateV2Publishable,
  normalizeCandidateV2,
  normalizeCandidateV2 as normalizeProviderRecord,
  quarantineCandidate,
  validateCandidateV2,
} from "./candidate_normalizer.mjs";
