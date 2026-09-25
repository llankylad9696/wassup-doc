// MEDIA KIND IS NOT MEDIA ROLE (2026-08-08).
//
// Owned-library candidacy asked one question -- is this file the same media kind the item wants? --
// and treated the answer as plausibility. Measured on the fixture: all 13 video-typed evidence beats
// were offered all 14 files in the vendor backdrop collection (abstract grid/HUD/wireframe motion
// loops), and all 13 image-typed beats were offered nothing at all. A 13/13 split on media kind is
// the signature of a type filter standing in for retrieval, not of genuine semantic ambiguity. The
// independent critic was then required to explain 182 times that a sci-fi backdrop is not a subject match
// evidence.
//
// So candidacy now asks two questions. Can this file technically serve the slot (kind), and is it
// the KIND OF ASSET the slot calls for (role)? A decorative motion backdrop cannot depict a subject
// no matter what it contains, which is a categorical fact about what the asset IS FOR -- knowable
// without opening it, and therefore deterministic.
//
// WHAT THIS IS DELIBERATELY NOT. It is not a subject filter. Lexical subject matching was already
// proven non-predictive elsewhere in this pipeline -- candidates scoring zero lexical relevance were
// graded 96.3, 86.3 and 80.5 by the semantic reviewer -- so rebuilding that mistake here under a new
// name would be worse than the defect it replaces. Role is coarse, declared, and provenance-based:
// it asks what a collection is for, never what a file appears to depict.
//
// THE SPLIT THIS PRESERVES. DETERMINISTICALLY_INELIGIBLE is not SEMANTICALLY_REVIEWED_FAIL. A role
// mismatch is the former and must never be recorded as a critic's judgement. Anything role-compatible
// stays a real candidate and the independent critic remains the only authority on whether it actually
// satisfies mustShow, mustAvoid and the beat's intent.
import fs from "node:fs";
import path from "node:path";

/**
 * Coarse, production-general asset roles. Deliberately few: the point is to separate assets that
 * exist to DEPICT something from assets that exist to sit BEHIND something, not to build a taxonomy.
 */
export const MEDIA_ROLE = Object.freeze({
  // Exists to be looked through, not at: motion backdrops, textures, plates, generic loops. Carries
  // no subject and cannot evidence or contextualize a claim.
  DECORATIVE_BACKGROUND: "decorative-background",
  // Depicts a real subject, place, object or action. The only class that can serve an evidence or
  // context beat -- which is every beat this pipeline currently plans.
  SUBJECT_MEDIA: "subject-media",
  // Third-party footage usable only under the credited-excerpt policy and its own verifier.
  CREDITED_EXCERPT: "credited-excerpt",
});

const KNOWN_ROLES = new Set(Object.values(MEDIA_ROLE));

/**
 * Roles declared per configured root, so classification comes from what a collection IS rather than
 * from what a filename happens to say. Accepts the legacy string form so an undeclared root is a
 * loud configuration error rather than a silent reclassification.
 */
export function rootDeclarations(config) {
  const roots = Array.isArray(config?.roots) ? config.roots : [];
  return roots.map((entry) => {
    if (typeof entry === "string") return { path: entry, role: null };
    const role = entry?.role ?? null;
    if (role !== null && !KNOWN_ROLES.has(role)) throw new Error(`media_library_roots: root "${entry?.path}" declares unknown role "${role}"`);
    return { path: String(entry?.path || ""), role };
  });
}

/**
 * The role of one inventoried file, from the root that declares it.
 *
 * A file under an undeclared root has NO role rather than a default one. Guessing permissive would
 * reintroduce the defect for every future collection someone adds without thinking; guessing
 * restrictive would silently hide real media. Callers decide, and the census reports it.
 */
export function assetRole(relativeFile, declarations) {
  const file = String(relativeFile).replaceAll("\\", "/");
  // Longest declared path wins, so a nested collection can refine its parent.
  const owner = [...declarations]
    .filter((d) => d.path && (file === d.path.replaceAll("\\", "/") || file.startsWith(`${d.path.replaceAll("\\", "/")}/`)))
    .sort((a, b) => b.path.length - a.path.length)[0];
  return owner?.role ?? null;
}

/**
 * Does an asset of this role belong in this item's candidate reservoir?
 *
 * Coarse and permissive on purpose: it refuses only what categorically cannot serve the slot, and
 * lets everything else through to a reviewer. A credited excerpt is admitted only where the item
 * actually asks for one, because using third-party footage as ordinary owned media is a rights
 * question the excerpt verifier owns.
 */
export function roleServesItem(role, item = {}) {
  if (role === null) return { serves: false, reason: "asset sits under a library root that declares no media role, so what it may be used for is unknown" };
  const wantsExcerpt = item.treatmentClass === "credited-commentary-excerpt";
  if (role === MEDIA_ROLE.CREDITED_EXCERPT) {
    return wantsExcerpt
      ? { serves: true, reason: null }
      : { serves: false, reason: "registered credited excerpt cannot serve an item that is not a credited-commentary-excerpt" };
  }
  if (wantsExcerpt) return { serves: false, reason: "a credited-commentary-excerpt item can only be served by a registered credited excerpt" };
  if (role === MEDIA_ROLE.DECORATIVE_BACKGROUND) {
    return { serves: false, reason: `decorative background media carries no subject, so it cannot serve a "${item.productionClass || "subject"}" allocation that must depict or evidence one` };
  }
  return { serves: true, reason: null };
}

/** Load and validate the roots config, returning its declarations. */
export function loadRootDeclarations(configFile) {
  const config = JSON.parse(fs.readFileSync(configFile, "utf8"));
  return { config, declarations: rootDeclarations(config) };
}

export const rootPaths = (declarations) => declarations.map((d) => d.path);
export { path as _path };
