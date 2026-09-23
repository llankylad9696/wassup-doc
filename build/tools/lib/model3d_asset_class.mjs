export const MODEL3D_MEDIA_TYPE = "model3d";
// A model3d allocation may carry the model itself or a hash-bound Poly Haven lighting/material
// companion. The latter are still reviewed as part of the 3D treatment, so the asset class must
// recognize their published formats at materialization/census time.
export const MODEL3D_FORMATS = Object.freeze(["gltf", "glb", "stl", "hdr", "exr", "jpg", "jpeg", "png", "tif", "tiff"]);
export const MODEL3D_REVIEW_ARTIFACT = "turntable-contact-sheet";

export function isModel3dFormat(formatOrPath = "") {
  const value = String(formatOrPath || "").toLowerCase().replace(/^\./, "");
  return MODEL3D_FORMATS.includes(value);
}

/**
 * W17 owns the renderer. Until then, review must name the required artifact rather than silently
 * treating a model file or a still thumbnail as a completed visual review.
 */
export function model3dReviewArtifact(candidate = {}) {
  const file = candidate.localTurntableContactSheet || candidate.turntableContactSheet || null;
  return {
    artifactType: MODEL3D_REVIEW_ARTIFACT,
    file,
    status: file ? "available" : "TODO_W17_TURNTABLE_CONTACT_SHEET",
  };
}

export function model3dRightsEligible(candidate = {}) {
  const rights = candidate.rights && typeof candidate.rights === "object" ? candidate.rights : {};
  const license = String(candidate.license || rights.license || "").toLowerCase();
  return (candidate.provider === "nasa-3d" && /public[ -]?domain|nasa media usage guidelines/.test(license) && rights.commercialUse === true)
    || (license === "cc0" && rights.commercialUse === true);
}
