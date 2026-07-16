import fs from "node:fs";
import path from "node:path";

export function loadEnv(root = process.cwd()) {
  const values = {};
  const file = path.join(root, ".env");
  if (!fs.existsSync(file)) return values;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    values[match[1]] = value;
  }
  return values;
}

export function credential(env, name) {
  const value = String(env[name] || "").trim();
  return value && !/^PENDING$/i.test(value) ? value : "";
}

export function requireCredential(env, name) {
  const value = credential(env, name);
  if (!value) throw new Error(`Missing required credential ${name}. Add it to .env; never place it in source files.`);
  return value;
}

export function validateWikimediaAccessToken(env, nowSeconds = Math.floor(Date.now() / 1000)) {
  const token = credential(env, "WIKIMEDIA_ACCESS_TOKEN");
  const clientId = credential(env, "WIKIMEDIA_CLIENT_ID");
  const errors = [];
  if (!token) return {ok: false, errors: ["WIKIMEDIA_ACCESS_TOKEN is missing"]};
  if (!clientId) return {ok: false, errors: ["WIKIMEDIA_CLIENT_ID is missing"]};
  const parts = token.split(".");
  if (parts.length !== 3) return {ok: false, errors: ["Wikimedia access token is not a three-part JWT; refresh it from the configured OAuth client"]};
  let claims;
  try {
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return {ok: false, errors: ["Wikimedia access token JWT payload is unreadable"]};
  }
  const audiences = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud || "")];
  if (!audiences.includes(clientId)) errors.push("Wikimedia access token audience does not match WIKIMEDIA_CLIENT_ID");
  if (!Number.isFinite(Number(claims.nbf)) || Number(claims.nbf) > nowSeconds + 60) errors.push("Wikimedia access token is not active yet");
  if (!Number.isFinite(Number(claims.exp)) || Number(claims.exp) <= nowSeconds + 300) errors.push("Wikimedia access token is expired or expires within five minutes");
  if (claims.iss && claims.iss !== "https://meta.wikimedia.org") errors.push("Wikimedia access token issuer is unexpected");
  return {ok: errors.length === 0, errors, claims: {aud: claims.aud, nbf: claims.nbf, exp: claims.exp, iss: claims.iss}};
}


