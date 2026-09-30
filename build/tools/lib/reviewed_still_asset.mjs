import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {entityNames} from "./media_role_policy.mjs";
import {licenseAllowed} from "./review.mjs";

const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const inside = (root, file) => {
  const relative = path.relative(path.resolve(root), path.resolve(root, file));
  return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative);
};

export function validateReviewedStillAsset({root = process.cwd(), asset} = {}) {
  const file = String(asset?.file || "");
  const errors = [];
  if (!file || path.isAbsolute(file) || file.replaceAll("\\", "/").split("/").includes("..")) errors.push("visual base path must be project-relative and stay inside the project");
  const absolute = path.resolve(root, file);
  if (file && (!inside(root, absolute) || !fs.existsSync(absolute))) errors.push(`visual base asset is missing or outside the project: ${file}`);
  if (!/^[a-f0-9]{64}$/i.test(String(asset?.fileSha256 || ""))) errors.push(`visual base asset is not SHA-256 bound: ${file}`);
  else if (fs.existsSync(absolute) && sha256(absolute) !== String(asset.fileSha256).toLowerCase()) errors.push(`visual base asset hash does not match its bytes: ${file}`);
  if (!asset?.rights || !String(asset.rights.basis || "").trim() || !String(asset.rights.provider || "").trim() || !String(asset.rights.independentReview || "").trim()) errors.push(`visual base asset lacks review and rights evidence: ${file}`);
  return errors;
}

/** Return only an exact-entity still with a current independently reviewed artifact and allowed rights. */
export function reviewedStillAssetFor({root = process.cwd(), name, beat = {}, candidatesDoc = {}, selectionDoc = {}, beatById = new Map(), planByName = new Map(), reuseCounts = new Map()} = {}) {
  const entities = entityNames(beat);
  if (!entities.length) return null;
  const assignments = {...(selectionDoc.items || {}), ...(selectionDoc.assignmentState?.provisionalSelections || {})};
  const targetText = entities.join(" ").toLowerCase();
  const selectedIds = new Set(Object.values(assignments).map(row => String(row?.pick || "")).filter(Boolean));
  const available = [];
  for (const [sourceName, record] of Object.entries(candidatesDoc.items || {})) {
    const selection = assignments[sourceName] || null;
    const verdictRows = Array.isArray(selectionDoc.candidateVerdicts?.[sourceName]) ? selectionDoc.candidateVerdicts[sourceName] : [];
    for (const candidate of Array.isArray(record?.candidates) ? record.candidates : []) {
      if (candidate?.mediaType !== "image" || !candidate.localPreview || !candidate.reviewEvidence?.artifactSha256) continue;
      const candidateId = String(candidate.id || "");
      const verdict = verdictRows.find(row => String(row?.id || row?.candidateId || "") === candidateId && (row?.scorecard || row?.selection?.scorecard));
      const selectedReview = selection?.pick === candidateId && selection?.scorecard;
      if (!verdict && !selectedReview) continue;
      const sourceBeat = beatById.get(String(record.scriptBeatId || planByName.get(sourceName)?.scriptBeatId || "")) || {};
      const sourceText = `${candidate.title || ""} ${candidate.description || ""} ${candidate.tags || ""} ${candidate.subject || ""}`.toLowerCase();
      const exactEntity = entities.find(entity => sourceText.includes(entity.toLowerCase()));
      if (!exactEntity) continue;
      const assetPath = path.resolve(root, String(candidate.localPreview));
      if (!inside(root, assetPath) || !fs.existsSync(assetPath)) continue;
      const actualHash = sha256(assetPath);
      if (actualHash !== String(candidate.reviewEvidence.artifactSha256).toLowerCase()) continue;
      const rightsVerdict = String(selection?.rightsVerdict || verdict?.rightsVerdict || candidate.license || "");
      if (!licenseAllowed(rightsVerdict, candidate)) continue;
      const currentUseCount = Number(reuseCounts.get(candidateId) || 0);
      const sameAllocation = sourceName === name;
      if (!sameAllocation && currentUseCount >= 3) continue;
      const asset = {
        file: path.relative(root, assetPath).replaceAll("\\", "/"),
        fileSha256: actualHash,
        kind: "reviewed-exact-entity-still",
        rights: {
          basis: rightsVerdict,
          evidence: String(selection?.rightsEvidence || verdict?.rightsEvidence || candidate.rawRights || candidate.license || "reviewed source candidate"),
          provider: String(candidate.provider || "unknown"),
          recordUrl: String(candidate.recordUrl || candidate.sourceUrl || ""),
          independentReview: verdict ? "candidateVerdicts" : "selected-review",
          sourceBeatId: String(sourceBeat.id || record.beatId || ""),
          entity: exactEntity,
        },
      };
      if (validateReviewedStillAsset({root, asset}).length) continue;
      available.push({
        ...asset,
        candidateId,
        sourceName,
        currentUseCount,
      });
    }
  }
  available.sort((a, b) => a.currentUseCount - b.currentUseCount || a.sourceName.localeCompare(b.sourceName) || a.candidateId.localeCompare(b.candidateId));
  const chosen = available[0];
  if (!chosen) return null;
  if (chosen.sourceName !== name) reuseCounts.set(chosen.candidateId, chosen.currentUseCount + 1);
  const {candidateId: _candidateId, sourceName: _sourceName, currentUseCount: _currentUseCount, ...asset} = chosen;
  return asset;
}
