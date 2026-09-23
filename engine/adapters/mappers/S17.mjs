import { EvidenceError } from "../evidence_context.mjs";

const MANIFEST = "assets/generated/generated_image_manifest.json";
const ATTESTATION = "assets/generated/_review/generated_review_attestation.json";
const TERMINAL_MISSES = "assets/history/_review/terminal_miss_attestation.json";
const SHA256 = /^[a-f0-9]{64}$/i;

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S17`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

function recordedHash(ctx, file) {
  return ctx.evidence().find((entry) => entry.path === file)?.sha256 ?? null;
}

export function mapInput(ctx) {
  const manifest = prior(ctx, "S16");
  const hasManifest = ctx.exists(MANIFEST);
  const hasAttestation = ctx.exists(ATTESTATION);
  if (!hasManifest && !hasAttestation) {
    if (ctx.exists(TERMINAL_MISSES)) {
      const terminal = ctx.readJson(TERMINAL_MISSES);
      ctx.requireEpisode(terminal.episode, TERMINAL_MISSES);
      if (!Array.isArray(terminal.terminalMisses)) throw new EvidenceError("evidence_malformed", [`${TERMINAL_MISSES} terminalMisses must be an array`]);
      if (terminal.terminalMisses.length) throw new EvidenceError("evidence_missing", [`${MANIFEST} and ${ATTESTATION} are required for ${terminal.terminalMisses.length} terminal miss(es)`]);
    }
    return { manifest, residuals: [] };
  }
  if (!hasManifest || !hasAttestation) {
    throw new EvidenceError("evidence_missing", [
      ...(!hasManifest ? [`${MANIFEST} does not exist`] : []),
      ...(!hasAttestation ? [`${ATTESTATION} does not exist`] : [])
    ]);
  }

  const generatedManifest = ctx.readJson(MANIFEST);
  const reviewAttestation = ctx.readJson(ATTESTATION);
  ctx.requireEpisode(generatedManifest.episode, MANIFEST);
  ctx.requireEpisode(reviewAttestation.episode, ATTESTATION);
  if (!Array.isArray(generatedManifest.assets)) throw new EvidenceError("evidence_malformed", [`${MANIFEST} assets must be an array`]);
  if (reviewAttestation.schemaVersion !== 1 || !Array.isArray(reviewAttestation.itemNames)) {
    throw new EvidenceError("evidence_malformed", [`${ATTESTATION} must contain schemaVersion 1 and itemNames[]`]);
  }

  const manifestHash = recordedHash(ctx, MANIFEST);
  const attestationHash = recordedHash(ctx, ATTESTATION);
  const consistencyErrors = [];
  if (reviewAttestation.manifest && String(reviewAttestation.manifest).replaceAll("\\", "/") !== MANIFEST) consistencyErrors.push(`${ATTESTATION} manifest does not reference ${MANIFEST}`);
  if (reviewAttestation.manifestSha256 && reviewAttestation.manifestSha256.toLowerCase() !== manifestHash) consistencyErrors.push(`${ATTESTATION} manifestSha256 does not match ${MANIFEST}`);
  if (consistencyErrors.length) throw new EvidenceError("evidence_inconsistent", consistencyErrors);

  const names = new Set(reviewAttestation.itemNames);
  const residuals = [];
  for (const [index, asset] of generatedManifest.assets.filter((row) => row.episode === ctx.episode).entries()) {
    const label = `${MANIFEST} assets[${index}]`;
    const errors = [];
    if (typeof asset.name !== "string" || !asset.name.trim()) errors.push(`${label}.name is required`);
    if (!SHA256.test(String(asset.fileSha256 ?? ""))) errors.push(`${label}.fileSha256 must be a SHA-256 hash`);
    if (!names.has(asset.name)) errors.push(`${label}.name is absent from ${ATTESTATION} itemNames[]`);
    if (asset.terminalAttested !== true) errors.push(`${label}.terminalAttested must be explicitly true; producer evidence does not attest this residual`);
    if (asset.generationEligible !== true) errors.push(`${label}.generationEligible must be explicitly true; producer evidence does not attest this residual`);
    if (!asset.rights || typeof asset.rights !== "object" || Array.isArray(asset.rights)) errors.push(`${label}.rights is required by S17 but generated-media evidence has no rights object`);
    if (errors.length) throw new EvidenceError("evidence_contract_mismatch", errors);
    residuals.push({
      residualId: asset.name,
      allocationId: asset.allocationId ?? null,
      generatedSha256: asset.fileSha256,
      reviewAttestationHash: attestationHash,
      rights: asset.rights,
      terminalAttested: asset.terminalAttested,
      generationEligible: asset.generationEligible
    });
  }
  return { manifest, residuals };
}
