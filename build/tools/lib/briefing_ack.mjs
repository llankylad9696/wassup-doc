import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const validHash = value => /^[a-f0-9]{64}$/i.test(String(value || ""));
const validMode = value => ["claude-only", "codex-only", "claude+codex"].includes(value);
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));

export const BRIEFING_ACK_PATH = "build/briefing_ack.json";
export const BRIEFING_BINDINGS = Object.freeze({
  productionMode: "build/production_mode.json",
  channelProfile: "build/intelligence/channel_profile.json",
  creativeContract: "build/creative_contract.json",
});

export function writeBriefingAcknowledgement(root, { productionMode, creativeContract, ranAt = new Date().toISOString() } = {}) {
  const episode = String(productionMode?.episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(episode)) throw new Error("briefing acknowledgement requires an EP### production-mode episode");
  if (!validMode(productionMode?.mode) || !Number.isFinite(Date.parse(productionMode?.declaredAt || "")))
    throw new Error("briefing acknowledgement requires a valid production mode and declaredAt");
  if (!validHash(creativeContract?.contractSha256)) throw new Error("briefing acknowledgement requires a valid creative contract identity");
  if (!Number.isFinite(Date.parse(ranAt))) throw new Error("briefing acknowledgement ranAt is invalid");

  const bindingFiles = Object.fromEntries(Object.entries(BRIEFING_BINDINGS).map(([key, relative]) => {
    const file = path.join(root, relative);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`briefing acknowledgement binding is missing: ${relative}`);
    return [key, { path: relative, sha256: sha256(file) }];
  }));
  const acknowledgement = {
    schemaVersion: 2,
    episode,
    productionMode: productionMode.mode,
    productionModeDeclaredAt: productionMode.declaredAt,
    ranAt,
    producer: "briefing.mjs",
    creativeContractSha256: creativeContract.contractSha256,
    dominantStyleProfile: creativeContract.profiles?.dominant || null,
    profileMix: creativeContract.profiles?.mix || {},
    bindings: bindingFiles,
  };
  const target = path.join(root, BRIEFING_ACK_PATH);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(acknowledgement, null, 2)}\n`, { flag: "wx" });
    fs.renameSync(temporary, target);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch {}
    throw error;
  }
  return acknowledgement;
}

export function validateBriefingAcknowledgement(root, episode) {
  try {
    const target = path.join(root, BRIEFING_ACK_PATH), acknowledgement = readJson(target);
    const expectedEpisode = String(episode || "").toUpperCase();
    if (acknowledgement.schemaVersion !== 2 || acknowledgement.producer !== "briefing.mjs" || acknowledgement.episode !== expectedEpisode ||
        !/^EP\d{3}$/.test(expectedEpisode) || !validMode(acknowledgement.productionMode) ||
        !Number.isFinite(Date.parse(acknowledgement.productionModeDeclaredAt || "")) || !Number.isFinite(Date.parse(acknowledgement.ranAt || "")) ||
        Date.parse(acknowledgement.ranAt) < Date.parse(acknowledgement.productionModeDeclaredAt) || !validHash(acknowledgement.creativeContractSha256))
      return { ok: false, reason: "briefing acknowledgement identity or chronology is invalid" };
    for (const [key, relative] of Object.entries(BRIEFING_BINDINGS)) {
      const binding = acknowledgement.bindings?.[key], file = path.join(root, relative);
      if (binding?.path !== relative || !validHash(binding?.sha256) || !fs.existsSync(file) || binding.sha256 !== sha256(file))
        return { ok: false, reason: `briefing acknowledgement binding is stale: ${relative}` };
    }
    const mode = readJson(path.join(root, BRIEFING_BINDINGS.productionMode));
    const contract = readJson(path.join(root, BRIEFING_BINDINGS.creativeContract));
    if (String(mode.episode || "").toUpperCase() !== expectedEpisode || mode.mode !== acknowledgement.productionMode ||
        mode.declaredAt !== acknowledgement.productionModeDeclaredAt || contract.contractSha256 !== acknowledgement.creativeContractSha256)
      return { ok: false, reason: "briefing acknowledgement does not match current production mode or creative contract" };
    return { ok: true, reason: "episode/profile/contract-bound S07 acknowledgement validates" };
  } catch (error) {
    return { ok: false, reason: `briefing acknowledgement validation failed: ${error.message}` };
  }
}
