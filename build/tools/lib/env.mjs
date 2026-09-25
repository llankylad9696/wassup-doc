import fs from "node:fs";
import path from "node:path";

// Length >= 2 matters: a lone `"` starts and ends with a quote, and slicing it would produce an
// empty credential instead of the (malformed) literal the file actually contains.
const isQuoted = (value) =>
  value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")));

function readChannelProject(root) {
  const pointerFile = path.join(root, "build", "channel_project.json");
  if (!fs.existsSync(pointerFile)) return null;
  try { return JSON.parse(fs.readFileSync(pointerFile, "utf8")); }
  catch { return null; }
}

export function resolveEngineRoot(root = process.cwd()) {
  const projectRoot = path.resolve(root);
  const pointer = readChannelProject(projectRoot);
  return pointer?.schemaVersion === 1 && typeof pointer.engineRoot === "string" && pointer.engineRoot.trim()
    ? path.resolve(projectRoot, pointer.engineRoot)
    : projectRoot;
}

export function resolveSkillsRoot(root = process.cwd()) {
  return path.join(resolveEngineRoot(root), ".agents", "skills");
}

export function resolveEnvFile(root = process.cwd()) {
  const local = path.join(root, ".env");
  if (fs.existsSync(local)) return local;
  const configured = String(process.env.ENGINE_ENV_FILE || "").trim();
  if (configured) return path.resolve(configured);
  const pointer = readChannelProject(root);
  if (pointer?.schemaVersion === 1 && typeof pointer.envFile === "string" && pointer.envFile.trim()) return path.resolve(pointer.envFile);
  return null;
}

export function loadEnv(root = process.cwd()) {
  const values = {};
  const file = resolveEnvFile(root);
  if (!file || !fs.existsSync(file)) return values;
  const rawLines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  // Join continuation lines for a value that opens a quote but does not close it on the same
  // line (e.g. a multi-line PEM PRIVATE_KEY="-----BEGIN...\n...\n-----END...-----"), so such
  // values are not silently truncated to their first line.
  const lines = [];
  for (let i = 0; i < rawLines.length; i++) {
    let line = rawLines[i];
    const openQuote = /^([A-Za-z_][A-Za-z0-9_]*)=(["'])/.exec(line);
    if (openQuote) {
      const q = openQuote[2];
      let rest = line.slice(openQuote[0].length);
      while (!rest.includes(q) && i + 1 < rawLines.length) {
        i++;
        line += "\n" + rawLines[i];
        rest = rawLines[i];
      }
    }
    lines.push(line);
  }
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/);
    if (!match) continue;
    let value = match[2].trim();
    // Strip the inline comment FIRST when the value isn't already a closed quoted string, then
    // unquote. The previous order tested "quoted?" against the comment-bearing text, so
    // KEY="secret" # note failed the endsWith('"') test, fell to the comment branch, and left the
    // quotes on -- callers got the credential as '"secret"' and authentication failed.
    if (!isQuoted(value)) {
      // Unquoted values may carry a trailing inline comment (dotenv convention: only strip a
      // "#" preceded by whitespace, so values like a URL fragment or API key are not mangled).
      const commentIdx = value.search(/\s#/);
      if (commentIdx !== -1) value = value.slice(0, commentIdx).trim();
    }
    if (isQuoted(value)) value = value.slice(1, -1);
    values[match[1]] = value;
  }
  // Reconcile legacy names in memory for callers that still read a resolved env object directly
  // (notably the Alibaba base-URL path). This never writes .env and never logs values. Canonical
  // non-PENDING names remain authoritative; an alias only fills a missing/PENDING canonical slot.
  const aliases = {
    FREESOUND_API_KEY: ["FREESOUND_CLIENT_ID"],
    UNSPLASH_ACCESS_KEY: ["UNSPLASH_APPLICATION_ID"],
    ALIBABA_DASHSCOPE_OPENAI_COMPATIBLE_BASE_URL: ["ALIBABA_DASHSCOPE_BASE_URL"],
    OPENROUTER_API_KEY: ["Openrouter_API_KEY"],
    WIKIMEDIA_ACCESS_TOKEN: ["WIKIMEDIA_ENTERPRISE_TOKEN"],
  };
  for (const [canonical, names] of Object.entries(aliases)) {
    if (values[canonical] && !/^PENDING$/i.test(String(values[canonical]).trim())) continue;
    const alias = names.map(name => values[name]).find(value => value && !/^PENDING$/i.test(String(value).trim()));
    if (alias) values[canonical] = alias;
  }
  return values;
}

export function credential(env, name) {
  // Keep the checked-in/provider-facing name authoritative while accepting legacy names that
  // are already present in user .env files. This is deliberately value-opaque: callers receive
  // only the resolved credential, and diagnostics continue to report the canonical name.
  const aliases = {
    FREESOUND_API_KEY: ["FREESOUND_CLIENT_ID"],
    // Unsplash's application/client id is the value accepted by its Client-ID header. The
    // application secret is deliberately not an alias: it is a different credential and must
    // never be sent as an access key by accident.
    UNSPLASH_ACCESS_KEY: ["UNSPLASH_APPLICATION_ID"],
    ALIBABA_DASHSCOPE_OPENAI_COMPATIBLE_BASE_URL: ["ALIBABA_DASHSCOPE_BASE_URL"],
    OPENROUTER_API_KEY: ["Openrouter_API_KEY"],
    WIKIMEDIA_ACCESS_TOKEN: ["WIKIMEDIA_ENTERPRISE_TOKEN"],
  };
  const names = [name, ...(aliases[name] || [])];
  for (const candidate of names) {
    const value = String(env?.[candidate] || "").trim();
    if (value && !/^PENDING$/i.test(value)) return value;
  }
  return "";
}

export function credentialStatuses(env, names) {
  return names.map(name => ({name, ok: Boolean(credential(env, name))}));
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
  if (!claims || typeof claims !== "object") {
    return {ok: false, errors: ["Wikimedia access token JWT payload is not an object"]};
  }
  const audiences = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud || "")];
  if (!audiences.includes(clientId)) errors.push("Wikimedia access token audience does not match WIKIMEDIA_CLIENT_ID");
  if (!Number.isFinite(Number(claims.nbf)) || Number(claims.nbf) > nowSeconds + 60) errors.push("Wikimedia access token is not active yet");
  if (!Number.isFinite(Number(claims.exp)) || Number(claims.exp) <= nowSeconds + 300) errors.push("Wikimedia access token is expired or expires within five minutes");
  if (!claims.iss || claims.iss !== "https://meta.wikimedia.org") errors.push("Wikimedia access token issuer is missing or unexpected");
  return {ok: errors.length === 0, errors, claims: {aud: claims.aud, nbf: claims.nbf, exp: claims.exp, iss: claims.iss}};
}
