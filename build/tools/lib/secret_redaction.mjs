function isSecretKey(key) {
  const normalized=String(key || "").toLowerCase().replace(/[^a-z0-9]+/g,"");
  if (!normalized) return false;
  // Recovery/frontier tokens are persisted generation identities, not bearer credentials. They
  // must stay visible for exact restart/replay binding. Other token-shaped fields are assumed to
  // carry authority unless their name says otherwise. A stronger secret marker still wins over
  // the recovery/frontier suffix (for example `secretRecoveryToken` must never be exempted).
  if (normalized.includes("apikey") || normalized.includes("secret") || normalized.includes("privatekey") ||
      normalized.includes("credential") || normalized.endsWith("accesskey") || normalized.endsWith("accesskeyid") ||
      ["authorization","proxyauthorization","bearer","cookie","setcookie","password","passphrase","token","wskey"].includes(normalized)) return true;
  if (normalized.endsWith("recoverytoken") || normalized.endsWith("frontiertoken")) return false;
  return normalized.endsWith("token");
}

function redactString(value) {
  return String(value)
    // Authorization/cookie header values can contain schemes or several whitespace/semicolon-
    // separated fields. Consume the whole serialized value instead of redacting only the scheme
    // (`Client-ID`, `Token`, `Basic`, etc.) and accidentally retaining the actual credential.
    .replace(/(["']?(?:authorization|proxy[_-]?authorization|cookie|set[_-]?cookie)["']?\s*[:=]\s*["']?)[^,"'\r\n}\]]+/gi, "$1[REDACTED]")
    // Labeled credentials, including the two-token HTTP form `Authorization: Bearer <secret>`.
    // The optional Bearer segment must be consumed together with the credential or a first-pass
    // replacement leaves the actual secret behind after redacting only the word "Bearer".
    .replace(/(["']?)([A-Za-z][A-Za-z0-9_-]{1,80})\1\s*([:=])\s*(["']?)(?:(?:Bearer|Basic|Token|Client-ID|Api-Key)\s+)?[^\s,;}\]"']+/g, (match, quote, key, separator) =>
      isSecretKey(key) ? `${quote}${key}${quote}${separator}[REDACTED]` : match)
    .replace(/\b(?:Bearer|Basic|Token|Client-ID|Api-Key)\s+[^\s,;}\]"']+/gi, match => `${match.split(/\s+/,1)[0]} [REDACTED]`)
    // Common raw credential shapes can appear in provider exception strings without a label.
    .replace(/\b(?:sk[-_][A-Za-z0-9._~-]{8,}|AIza[A-Za-z0-9_-]{20,}|github_pat_[A-Za-z0-9_]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]{8,})?)\b/g, "[REDACTED]");
}

export function redactSecrets(value, key = "") {
  if (isSecretKey(key)) return "[REDACTED]";
  if (Array.isArray(value)) return value.map(item => redactSecrets(item));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redactSecrets(item, name)]));
  if (typeof value !== "string") return value;
  return redactString(value);
}

export function redactSecretText(value) {
  return redactString(value == null ? "" : value);
}
