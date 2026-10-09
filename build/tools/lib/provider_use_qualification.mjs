import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {providerCredentialEnv,providerCredentialFingerprint,VALIDATE_ONCE_CEILING_MS} from "./provider_qualification_release.mjs";
import {redactSecretText} from "./secret_redaction.mjs";

export const PROVIDER_USE_QUALIFICATION_DIR = "build/runtime/provider_use";
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}` : JSON.stringify(value ?? null);
const digest = value => crypto.createHash("sha256").update(canonical(value), "utf8").digest("hex");
const recordFile = (root, providerId) => path.join(root, PROVIDER_USE_QUALIFICATION_DIR, `${providerId}.json`);
const fail = (message, code = "PROVIDER_NOT_QUALIFIED") => Object.assign(new Error(message), {code});

function writeRecord(root, providerId, record) {
  const file = recordFile(root, providerId);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(record, null, 2)}\n`, {flag: "wx"});
  try { fs.renameSync(temp, file); }
  catch (error) { try { fs.rmSync(temp, {force: true}); } catch {} throw error; }
  return file;
}

export function providerUseIdentity({root, providerId, subject = null, env = null} = {}) {
  if (typeof providerId !== "string" || !/^[a-z0-9][a-z0-9-]{1,63}$/.test(providerId)) throw fail("provider use qualification needs a registered provider id");
  const registry = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "provider_registry.json"), "utf8"));
  const row = (registry.providers || []).find(item => item?.id === providerId);
  if (!row) throw fail(`${providerId} is not in the provider registry`);
  if (row.enabled !== true) throw fail(`${providerId} is disabled in the provider registry`);
  const contracts = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "provider_contracts.json"), "utf8"));
  return {schemaVersion: 1, providerId, registryRowSha256: digest(row), contractSha256: digest(contracts.providers?.[providerId] ?? null), credentialFingerprint: providerCredentialFingerprint({provider: row, env: env || providerCredentialEnv(root)}), subject: subject ?? null};
}

export function readProviderUseQualification({root, providerId} = {}) {
  try { return JSON.parse(fs.readFileSync(recordFile(root, providerId), "utf8")); }
  catch { return null; }
}

export async function requireProviderUseQualification({root, providerId, subject = null, probe, now = Date.now(), env = null} = {}) {
  if (typeof probe !== "function") throw fail("provider use qualification needs a probe");
  const identity = providerUseIdentity({root, providerId, subject, env}), identityDigest = digest(identity), prior = readProviderUseQualification({root, providerId});
  const at = Date.parse(prior?.qualifiedAt || "");
  if (prior?.schemaVersion === "ProviderUseQualificationV1" && prior.verdict === "PASS" && prior.identityDigest === identityDigest && Number.isFinite(at) && now >= at && now - at < VALIDATE_ONCE_CEILING_MS) return {reused: true, record: prior};
  let evidence;
  try { evidence = await probe(); }
  catch (error) {
    const code = String(error?.code || "PROBE_FAILED").slice(0, 60);
    writeRecord(root, providerId, {schemaVersion: "ProviderUseQualificationV1", providerId, identity, identityDigest, verdict: "FAIL", errorCode: code, checkedAt: new Date(now).toISOString()});
    throw fail(`${providerId} use qualification failed (${code}): ${redactSecretText(String(error?.message || error), {root}).slice(0, 300)}`);
  }
  const record = {schemaVersion: "ProviderUseQualificationV1", providerId, identity, identityDigest, verdict: "PASS", evidence: evidence ?? null, qualifiedAt: new Date(now).toISOString(), validUntil: new Date(now + VALIDATE_ONCE_CEILING_MS).toISOString()};
  writeRecord(root, providerId, record);
  return {reused: false, record};
}

export function invalidateProviderUseQualification({root, providerId, reason = "use-time-failure", now = Date.now()} = {}) {
  const prior = readProviderUseQualification({root, providerId});
  if (!prior) return false;
  writeRecord(root, providerId, {...prior, verdict: "RECHECK", recheckReason: String(reason).slice(0, 120), recheckAt: new Date(now).toISOString()});
  return true;
}
