import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {canonicalAssetIdentity} from "./p04_demand.mjs";
import {buildReuseIdentity, reuseIdentityStatus} from "./reuse_identity.mjs";
import {p05VisualBrief} from "./p05_embed_rank.mjs";

export const P05_WARM_INDEX_SCHEMA = "P05WarmIndexV1";
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const SECRET_FIELD = /(?:authorization|cookie|password|passwd|secret|token|api[_-]?key|credential|signature|(?:^|[_-])sig(?:$|[_-])|(?:^|[_-])key(?:$|[_-]))/i;
function hasSensitiveMaterial(value, seen = new Set()) {
  if (typeof value === "string") {
    if (/\bBearer\s+\S+/i.test(value)) return true;
    if (/^https?:\/\//i.test(value)) {
      try {
        const url = new URL(value);
        if (url.username || url.password || url.hash) return true;
        for (const [key] of url.searchParams) if (SECRET_FIELD.test(key)) return true;
      } catch { return true; }
    }
    return false;
  }
  if (!value || typeof value !== "object") return false;
  if (seen.has(value)) return true;
  seen.add(value);
  return Object.entries(value).some(([key, child]) => SECRET_FIELD.test(key) || hasSensitiveMaterial(child, seen));
}

export function p05RequirementFingerprint(requirement) {
  return sha256(p05VisualBrief(requirement));
}

function candidateMetadata(candidate) {
  const allowed = ["candidateId", "providerId", "providerItemId", "mediaType", "sourceUrl", "directUrl", "thumbnailUrl", "rights", "technical", "contentHash", "requestHash", "fieldStates", "provenance", "transferRecipe"];
  return Object.fromEntries(allowed.filter(key => candidate && Object.hasOwn(candidate, key)).map(key => [key, structuredClone(candidate[key])]));
}

export function p05WarmIdentity(candidate, requirement, {judgePolicy = "p05-visual-v1"} = {}) {
  const candidateIdentity = canonicalAssetIdentity(candidate);
  if (!candidateIdentity || !candidate?.rights || !candidate?.transferRecipe || hasSensitiveMaterial(candidate)) return null;
  const requirementHash = p05RequirementFingerprint(requirement);
  return buildReuseIdentity({
    scope: "p05-warm-index-verdict",
    engineFileHashes: {"p05-warm-index-schema": sha256(P05_WARM_INDEX_SCHEMA)},
    routeRevision: {judgePolicy},
    configHashes: {
      requirementFingerprint: requirementHash,
      license: sha256(JSON.stringify(canonical(candidate.rights))),
      transferRecipe: sha256(JSON.stringify(canonical(candidate.transferRecipe))),
    },
    inputHashes: {
      candidateIdentity: sha256(candidateIdentity),
      contentHash: candidate.contentHash ? sha256(String(candidate.contentHash)) : null,
    },
  });
}

export function createP05WarmIndex({root, file = "build/runtime/p05-warm-index.json", judgePolicy = "p05-visual-v1"} = {}) {
  if (!root) throw new TypeError("P05 warm index requires a channel root");
  const target = path.resolve(root, file), base = path.resolve(root);
  if (!target.startsWith(`${base}${path.sep}`)) throw new TypeError("P05 warm index path must remain inside the channel root");
  let loaded = null;
  const load = () => {
    if (loaded) return loaded;
    if (!fs.existsSync(target)) return loaded = {schemaVersion: P05_WARM_INDEX_SCHEMA, items: []};
    let value;
    try { value = JSON.parse(fs.readFileSync(target, "utf8")); }
    catch { throw Object.assign(new Error("P05 warm index is malformed"), {code: "P05_WARM_INDEX_MALFORMED"}); }
    if (value?.schemaVersion !== P05_WARM_INDEX_SCHEMA || !Array.isArray(value.items)) throw Object.assign(new Error("P05 warm index schema is malformed"), {code: "P05_WARM_INDEX_MALFORMED"});
    for (const row of value.items) if (!row || row.schemaVersion !== 1 || !row.candidate || !row.requirementFingerprint || !row.candidateIdentity || !row.reuseIdentity || !row.verdict || !row.license || !row.transferRecipe || hasSensitiveMaterial(row)) throw Object.assign(new Error("P05 warm index row is malformed"), {code: "P05_WARM_INDEX_MALFORMED"});
    loaded = value;
    return loaded;
  };
  const lookup = (candidate, requirement) => {
    const identity = p05WarmIdentity(candidate, requirement, {judgePolicy});
    if (!identity) return null;
    const fingerprint = p05RequirementFingerprint(requirement), candidateId = canonicalAssetIdentity(candidate);
    const rows = load().items;
    for (let index = rows.length - 1; index >= 0; index--) {
      const row = rows[index];
      if (row.requirementFingerprint !== fingerprint || row.candidateIdentity !== candidateId) continue;
      if (!reuseIdentityStatus(row.reuseIdentity, identity, {scope: "p05-warm-index-verdict"}).ok) continue;
      return {verdict: structuredClone(row.verdict), reuseIdentity: row.reuseIdentity, candidate: structuredClone(row.candidate)};
    }
    return null;
  };
  const append = entries => {
    const current = load(), byIdentity = new Map(current.items.map(row => [row.reuseIdentity.identitySha256, row]));
    for (const entry of entries || []) {
      const pair = entry?.pair, unit = entry?.unit, candidate = pair?.candidate, requirement = pair?.requirement;
      const assessment = unit?.reviewed?.check?.visualAssessment;
      if (unit?.status !== "COMPLETE" || !assessment?.grade || !assessment?.judgementKey || !candidate || !requirement) continue;
      const identity = p05WarmIdentity(candidate, requirement, {judgePolicy});
      if (!identity) continue;
      const candidateId = canonicalAssetIdentity(candidate), requirementFingerprint = p05RequirementFingerprint(requirement);
      const row = {
        schemaVersion: 1, candidateIdentity: candidateId, requirementFingerprint,
        reuseIdentity: identity, candidate: candidateMetadata(candidate),
        license: structuredClone(candidate.rights), transferRecipe: structuredClone(candidate.transferRecipe),
        verdict: {
          grade: assessment.grade, score: assessment.score, model: assessment.model, caption: assessment.caption || "",
          flags: structuredClone(assessment.flags || []),
          ...(assessment.protectedContextAssessment ? {protectedContextAssessment: structuredClone(assessment.protectedContextAssessment)} : {}),
        },
      };
      byIdentity.set(identity.identitySha256, row);
    }
    const next = {schemaVersion: P05_WARM_INDEX_SCHEMA, updatedAt: new Date().toISOString(), items: [...byIdentity.values()]};
    fs.mkdirSync(path.dirname(target), {recursive: true});
    const temporary = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(next)}\n`, {flag: "wx"});
    fs.renameSync(temporary, target);
    loaded = next;
    return next.items.length;
  };
  return {load, lookup, append, file: target, judgePolicy};
}
