import crypto from "node:crypto";
import {loadEnv, credential} from "./env.mjs";

const LABEL_RE = /^GEMINI_API_KEY(?:_(?:[1-9]|1\d|2[0-3]))?$/;

export function geminiKeyFingerprint(value) {
  return crypto.createHash("sha256").update(`gemini-key-fingerprint-v1:${String(value)}`).digest("hex").slice(0, 16);
}

function quotaGroupFor(env, label) {
  const suffix = label === "GEMINI_API_KEY" ? "" : label.slice("GEMINI_API_KEY".length);
  return String(env?.[`${label}_QUOTA_GROUP`] || env?.[`GEMINI_QUOTA_GROUP${suffix}`] || "").trim();
}

/** Load configured Gemini keys without making their values part of durable identity. */
export function loadGeminiKeys({env = null, config = {}, root = process.cwd()} = {}) {
  const source = env || {...loadEnv(root), ...process.env};
  const configuredLabels = Array.isArray(config?.geminiKeyPool?.keyEnvNames)
    ? config.geminiKeyPool.keyEnvNames.filter(name => LABEL_RE.test(String(name)))
    : ["GEMINI_API_KEY", ...Array.from({length: 23}, (_, i) => `GEMINI_API_KEY_${i + 1}`)];
  const labels = ["GEMINI_API_KEY", ...Array.from({length: 23}, (_, i) => `GEMINI_API_KEY_${i + 1}`)];
  const seen = new Set(labels);
  for (const label of configuredLabels) if (!seen.has(label)) { labels.push(label); seen.add(label); }
  const result = [];
  for (const label of labels) {
    if (!LABEL_RE.test(label)) continue;
    const value = credential(source, label);
    if (!value) continue;
    const fingerprint = geminiKeyFingerprint(value);
    const explicitProject = String(config?.geminiKeyProjects?.[label] || "").trim();
    const group = quotaGroupFor(source, label);
    // The user supplied quota table is per key. Explicit group metadata merges keys that are
    // known to share a project; otherwise the fingerprint is the stable per-key scope identity.
    const projectScope = explicitProject || group || `key:${fingerprint}`;
    const projectId = crypto.createHash("sha256").update(`gemini-project-scope-v1:${projectScope}`).digest("hex").slice(0, 24);
    result.push({label, value, fingerprint, projectId, projectScopeSource: explicitProject ? "config" : group ? "environment-quota-group" : "published-per-key-policy"});
  }
  return result;
}
