// One rights basis allow-list for provider normalization, candidate checks and materialization
// (three hand-kept copies existed). "owned" is valid only for the user's declared owned library.
export const SUPPORTED_LICENSES = Object.freeze(["public-domain", "cc0", "cc-by", "cc-by-sa", "free-to-use", "no-known-restrictions", "pd-usgov"]);
const supported = new Set(SUPPORTED_LICENSES);

export function isSupportedLicense(license, {providerId = null} = {}) {
  const value = String(license || "").toLowerCase();
  return supported.has(value) || (providerId === "owned-library" && value === "owned");
}
