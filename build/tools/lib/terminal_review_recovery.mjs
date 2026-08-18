// Narrow recovery authority for a failed terminal S15 conversion.  The first implementation of
// the terminal bridge wrote its converted subset before discovering that another attested gap had
// incomplete provider coverage.  This helper recognizes only that exact, reversible shape; it is
// not a generic stale-artifact bypass and cannot be used to manufacture a terminal miss.
import fs from "node:fs";
import path from "node:path";

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

const sortedUnique = (values) => [...new Set((Array.isArray(values) ? values : []).map(value => String(value || "")).filter(Boolean))].sort();

/**
 * Validate the supervisor-issued terminal-review scope without deciding whether a beat is
 * actually generatable.  The latter remains the canonical resolver's responsibility.  A
 * selective scope is valid only when it names a non-empty subset and explicitly lists every
 * residual that must remain unresolved; this prevents an attestation from silently omitting
 * hard gaps to manufacture an apparently complete terminal proof.
 */
export function validateTerminalReviewAttestation({attestation, currentNames = [], episode, batchHash, gapSha256} = {}) {
  const current = sortedUnique(currentNames);
  const attested = sortedUnique(attestation?.gaps?.map(row => row?.name));
  const preserved = sortedUnique(attestation?.preservedGapNames);
  const scope = attestation?.scope === "selective-terminal" ? "selective-terminal" : "complete-terminal";
  const proof = attestation?.proof || {};
  const same = (left, right) => JSON.stringify(sortedUnique(left)) === JSON.stringify(sortedUnique(right));
  const subset = attested.length > 0 && attested.every(name => current.includes(name));
  const exactComplete = scope === "complete-terminal" && same(attested, current) && preserved.length === 0;
  const exactSelective = scope === "selective-terminal" && subset && preserved.length > 0 &&
    same([...attested, ...preserved], current) &&
    new Set(attested).size + new Set(preserved).size === current.length &&
    proof.selectiveTerminal === true;
  const valid = attestation?.schemaVersion === 1 &&
    attestation.kind === "terminal-review-quality" &&
    String(attestation.episode || "").toUpperCase() === String(episode || "").toUpperCase() &&
    attestation.batchHash === batchHash &&
    attestation.gapSha256 === gapSha256 &&
    proof.exhausted === true &&
    Number(proof.cycleCount) >= Math.max(1, Number(proof.maxEpisodeWideningCycles || 1)) &&
    (exactComplete || exactSelective);
  return {valid, scope, attestedNames: attested, preservedNames: preserved};
}

function file(root, value) {
  const candidate = String(value || "");
  return path.isAbsolute(candidate) ? candidate : path.join(root, candidate);
}

/**
 * Return the names that were partially converted by the legacy terminal bridge, or null when the
 * current state is not the exact known corruption shape.  Every check is deterministic and
 * episode/batch-bound so a normal terminal failure never enters this repair route.
 */
export function terminalPartialRecoveryEligibility({root, episode, job, expectedBatchHash = null} = {}) {
  const meta = job?.state?.qualityGapRecovery;
  if (!meta || meta.terminalMissRecovery?.status !== "failed" || !Array.isArray(meta.gaps) || !meta.gaps.length) return null;
  const gapFile = file(root, meta.gapFile || "assets/history/_review/shortlist_gaps.json");
  const candidatesFile = path.join(root, "assets", "history", "_review", "candidates.json");
  const planFile = path.join(root, "build", "media_plan.json");
  const missesFile = path.join(root, "assets", "history", "_review", "misses.json");
  if (![gapFile, candidatesFile, planFile, missesFile].every((entry) => fs.existsSync(entry))) return null;
  try {
    const gapsDoc = readJson(gapFile);
    const candidates = readJson(candidatesFile);
    const plan = readJson(planFile);
    const misses = readJson(missesFile);
    const expected = String(expectedBatchHash || meta.batchHash || "");
    if (!expected || String(meta.batchHash || "") !== expected || String(candidates.episode || "").toUpperCase() !== String(episode || "").toUpperCase()) return null;
    if (String(gapsDoc.episode || "").toUpperCase() !== String(episode || "").toUpperCase()) return null;
    if (String(candidates.batchHash || "") === expected) return null; // already repaired or never partially converted
    const currentNames = new Set((gapsDoc.gaps || []).filter((gap) => gap?.source === "review-quality").map((gap) => gap.name));
    const expectedNames = meta.gaps.map((gap) => gap?.name).filter(Boolean);
    const convertedNames = expectedNames.filter((name) => !currentNames.has(name));
    if (!convertedNames.length || convertedNames.length >= expectedNames.length) return null;
    const planByName = new Map((plan.items || []).map((item) => [item.name, item]));
    for (const name of convertedNames) {
      const item = planByName.get(name);
      const generated = planByName.get(`${name}_generated`);
      const record = candidates.items?.[name];
      const miss = misses.items?.[name];
      if (!item || item.outcome !== "documented-miss" || !record || record.outcome !== "documented-miss" || !generated ||
        generated.outcome !== "generated-selected" || generated.tier !== "generated-last" || generated.beatId !== item.beatId ||
        !miss || miss.status !== "verified-miss" || !miss.generationEligibility) return null;
    }
    return {gapFile, candidatesFile, planFile, missesFile, convertedNames, expectedNames, expectedBatchHash: expected, expectedGapSha256: meta.gapSha256 || null};
  } catch {
    return null;
  }
}
