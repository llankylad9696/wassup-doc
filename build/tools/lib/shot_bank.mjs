import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validateCandidateV2, reprojectCandidateRights} from "./candidate_normalizer.mjs";
import {isSupportedLicense, isFallbackRightsBasis} from "./rights_licenses.mjs";
import {redactSensitiveText} from "./http.mjs";

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const digest = value => sha256(JSON.stringify(canonical(value)));
const cleanText = (value, max = 300) => redactSensitiveText(typeof value === "string" ? value : "").replace(/\s+/g, " ").trim().slice(0, max);

function rightsAcceptedByP05(candidate) {
  const rights = candidate.rights || {};
  const expiry = rights.expiresAt || rights.expiryDate || rights.validUntil;
  const expired = expiry && (!Number.isFinite(Date.parse(expiry)) || Date.parse(expiry) <= Date.now());
  // P05's fair-use path needs a requirement-bound admission and excerpt window. A bank has no
  // requirement context, so it only carries the independently supported open-rights portion.
  return candidate.fieldStates?.rights === "VALUE" && rights.status === "KNOWN" &&
    !isFallbackRightsBasis(rights.license) &&
    isSupportedLicense(rights.license, {providerId: candidate.providerId, candidateId: candidate.candidateId}) &&
    Boolean(rights.statement || rights.evidenceUri) && !expired;
}

function pullCandidate(item) {
  return item?.candidateV2 || item?.candidate || (item?.schemaVersion === "2.0.0" ? item : null);
}

function pullFileHash(pull) {
  if (typeof pull.path !== "string" || !pull.path.trim()) throw new TypeError("shot bank pull path is required");
  const absolute = path.resolve(pull.path);
  if (fs.existsSync(absolute) && fs.statSync(absolute).isFile()) return sha256(fs.readFileSync(absolute));
  return digest(pull.doc);
}

/** Build a metadata-only shot bank from validated ArchivePullV1 candidates. */
export function buildShotBank({episode, pulls, maxItems = 400} = {}) {
  const episodeId = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(episodeId)) throw new TypeError("buildShotBank requires episode EP###");
  if (!Array.isArray(pulls)) throw new TypeError("buildShotBank pulls must be an array");
  if (!Number.isSafeInteger(maxItems) || maxItems < 0) throw new TypeError("maxItems must be a non-negative safe integer");

  const excluded = {invalidCandidate: 0, rightsNotAccepted: 0, overCap: 0};
  const sourcePulls = [];
  const byIdentity = new Map();
  for (const pull of pulls) {
    if (!pull || typeof pull !== "object" || !pull.doc || pull.doc.schemaVersion !== "ArchivePullV1" || !Array.isArray(pull.doc.items)) {
      throw new TypeError("each shot bank pull must contain an ArchivePullV1 doc with items[]");
    }
    sourcePulls.push({path: String(pull.path).replaceAll("\\", "/"), sha256: pullFileHash(pull)});
    for (const item of pull.doc.items) {
      const rawCandidate = pullCandidate(item);
      if (!rawCandidate || validateCandidateV2(rawCandidate).length) {
        excluded.invalidCandidate++;
        continue;
      }
      const candidate = reprojectCandidateRights(rawCandidate);
      if (!rightsAcceptedByP05(candidate)) {
        excluded.rightsNotAccepted++;
        continue;
      }
      const providerId = candidate.providerId;
      const candidateId = candidate.candidateId;
      const id = sha256(`${providerId}\0${candidateId}`).slice(0, 16);
      const itemRow = {
        id,
        providerId,
        candidateId,
        mediaType: candidate.mediaType,
        title: cleanText(item.title || item.name || candidate.transferRecipe?.providerMetadata?.title, 300),
        description: cleanText(item.description || item.summary || "", 300),
        year: Number.isInteger(Number(item.year)) && item.year !== null && item.year !== "" ? Number(item.year) : null,
        rightsBasis: candidate.rights.license,
        sourceUrl: candidate.sourceUrl,
        matchedTerms: [...new Set((Array.isArray(item.matchedTerms) ? item.matchedTerms : []).filter(value => typeof value === "string" && value.trim()).map(value => cleanText(value, 200)))],
        candidate,
      };
      const identity = `${providerId}\0${candidateId}`;
      const prior = byIdentity.get(identity);
      if (prior) {
        if (digest(prior.candidate) !== digest(candidate)) throw Object.assign(new Error(`shot bank candidate identity conflicts: ${candidateId}`), {code: "SCHEMA_MISMATCH"});
        prior.matchedTerms = [...new Set([...prior.matchedTerms, ...itemRow.matchedTerms])];
        continue;
      }
      byIdentity.set(identity, itemRow);
    }
  }

  const ordered = [...byIdentity.values()].sort((left, right) =>
    Number(/video/.test(String(right.mediaType))) - Number(/video/.test(String(left.mediaType))) ||
    right.matchedTerms.length - left.matchedTerms.length || left.id.localeCompare(right.id));
  excluded.overCap = Math.max(0, ordered.length - maxItems);
  return {
    schemaVersion: "ShotBankV1",
    episodeId,
    createdAt: new Date().toISOString(),
    sourcePulls,
    items: ordered.slice(0, maxItems),
    excluded,
  };
}

/** Return the compact, candidate-free rows used in A04 prompts. */
export function promptRows(bank) {
  if (!bank || bank.schemaVersion !== "ShotBankV1" || !Array.isArray(bank.items)) throw new TypeError("promptRows requires ShotBankV1");
  return bank.items.map(item => ({
    id: item.id,
    mediaType: item.mediaType,
    title: item.title,
    description: item.description,
    year: item.year,
    providerId: item.providerId,
  }));
}
