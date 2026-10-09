// Validate-once reuse ceiling (DECISIONS rows "Revalidation" and "Reuse everywhere"): a passing, identity-bound result
// is reused for at most 7 days. Leaf module with no imports so any library can depend on it without import cycles
// (W454B5: importing it via provider_qualification_release.mjs hit a temporal-dead-zone cycle in P04).
export const VALIDATE_ONCE_CEILING_MS = 604800000;
