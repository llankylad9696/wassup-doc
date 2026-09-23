import { EvidenceError, secToMs } from "../evidence_context.mjs";

const INVENTORY = "assets/history/_review/library_inventory.json";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S10`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

export function mapInput(ctx) {
  const inventory = ctx.readJson(INVENTORY);
  ctx.requireEpisode(inventory.episode, INVENTORY);
  if (!Array.isArray(inventory.files)) throw new EvidenceError("evidence_malformed", [`${INVENTORY} files must be an array`]);

  const library = inventory.files.map((file, index) => {
    if (!file || typeof file !== "object") throw new EvidenceError("evidence_malformed", [`${INVENTORY} files[${index}] must be an object`]);
    if (typeof file.id !== "string" || !file.id.trim()) throw new EvidenceError("contract_producer_mismatch", [`${INVENTORY} files[${index}] has no id for candidateId`]);
    if (!/^[a-f0-9]{64}$/i.test(file.fileSha256 ?? "")) throw new EvidenceError("contract_producer_mismatch", [`${INVENTORY} files[${index}] fileSha256 is required as the S10 candidate sha256`]);
    if (typeof file.role !== "string" || !file.role.trim()) throw new EvidenceError("contract_producer_mismatch", [`${INVENTORY} files[${index}] role is required to carry library provenance/rights metadata`]);
    if (!file.rights || typeof file.rights !== "object" || Array.isArray(file.rights)) throw new EvidenceError("contract_producer_mismatch", [`${INVENTORY} files[${index}] rights are required; ${file.rightsReason || "the producer did not record a rights basis"}`]);
    const rights = {...file.rights, role: file.rights.role ?? file.role};
    if (!Object.entries(rights).some(([key, value]) => !["role", "provider", "providerId", "recordUrl", "sourceUrl"].includes(key) && value != null && String(value).trim() !== "")) throw new EvidenceError("contract_producer_mismatch", [`${INVENTORY} files[${index}] rights are empty; ${file.rightsReason || "the producer did not record a rights basis"}`]);
    return {
      candidateId: file.id,
      sha256: file.fileSha256,
      mediaType: file.kind ?? null,
      durationMs: typeof file.durationSec === "number" ? secToMs(file.durationSec) : null,
      rights,
    };
  });

  return { plan: prior(ctx, "S09"), library };
}
