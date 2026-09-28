import fs from "node:fs";
import {loadEnv,resolveEnvFile} from "./env.mjs";

const SECRET_KEY = /(?:api[_-]?key|access[_-]?token|authorization|bearer|cookie|password|secret|private[_-]?key|credential)/i;
let dotenvCache = {file: null, mtimeMs: -1, values: []};

function dotenvSecretValues(root) {
  const file = resolveEnvFile(root);
  if (!file || !fs.existsSync(file)) return [];
  const stat = fs.statSync(file);
  if (dotenvCache.file === file && dotenvCache.mtimeMs === stat.mtimeMs) return dotenvCache.values;
  const values = Object.entries(loadEnv(root))
    .filter(([name, value]) => SECRET_KEY.test(name) && typeof value === "string" && value.length > 0 && !/^PENDING$/i.test(value))
    .map(([, value]) => value);
  dotenvCache = {file, mtimeMs: stat.mtimeMs, values};
  return values;
}

function knownSecretValues(env, root) {
  const values = Object.entries(env || {})
    .filter(([name, value]) => SECRET_KEY.test(name) && typeof value === "string" && value.length > 0 && !/^PENDING$/i.test(value))
    .map(([, value]) => value)
    .concat(dotenvSecretValues(root));
  return [...new Set(values)]
    .sort((left, right) => right.length - left.length);
}

function redactWithKnownValues(value, secrets) {
  let output = String(value ?? "");
  for (const secret of secrets) output = output.split(secret).join("[REDACTED]");
  return output
    .replace(/((?:api[_-]?key|access[_-]?token|authorization|bearer|cookie|password|secret)\s*[=:]\s*)([^\s,;]+)/gi, "$1[REDACTED]")
    // Not inside a slug/path word ("enter-key-notebook-453795" in a Pixabay page URL was redacted, 2026-09-28, and
    // the written S12 batch failed its own hash): a generic token must not continue a word, path or slug.
    .replace(/(?<![A-Za-z0-9._~\/-])(?:sk|key|token|secret)[_-][A-Za-z0-9._~-]{12,}\b/gi, "[REDACTED]");
}

export function redactSecretText(value, {env = process.env, root = process.cwd()} = {}) {
  return redactWithKnownValues(value, knownSecretValues(env, root));
}

export function redactPersistedSecrets(value, {env = process.env, root = process.cwd(), key = ""} = {}) {
  const secrets = knownSecretValues(env, root);
  const visit = (item, field = "") => {
    if (SECRET_KEY.test(field) && typeof item === "string") return "[REDACTED]";
    if (Array.isArray(item)) return item.map(child => visit(child));
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([name, child]) => [name, visit(child, name)]));
    if (typeof item === "string") return redactWithKnownValues(item, secrets);
    return item;
  };
  return visit(value, key);
}
