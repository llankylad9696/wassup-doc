#!/usr/bin/env node
// Wikimedia Enterprise login — USER-RUN ONLY (the agent never handles the password).
// Usage:  node build/tools/wm_login.mjs --user munyajohn --pass "YourNewPassword"
// Exchanges credentials at https://auth.enterprise.wikimedia.com/v1/login and writes
// WIKIMEDIA_ACCESS_TOKEN / WIKIMEDIA_REFRESH_TOKEN into ./.env (synced across projects).
// Access tokens last 24h; refresh with:  node build/tools/wm_login.mjs --refresh
import fs from "node:fs";
import path from "node:path";
import { loadEnv, resolveEnvFile } from "./lib/env.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("wm_login.mjs");

const ROOT = process.cwd();
const envPath = resolveEnvFile(ROOT) || path.join(ROOT, ".env");
const arg = (flag) => { const i = process.argv.indexOf(flag); return i !== -1 ? process.argv[i + 1] : null; };
const setEnv = (kv) => {
  let env = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  if (env && !env.endsWith("\n")) env += "\n";
  for (const [k, v] of Object.entries(kv)) {
    const safeV = String(v).replace(/\$/g, "$$$$"); // escape $ so String.replace doesn't treat it as a replacement pattern
    if (new RegExp(`^${k}=`, "m").test(env)) env = env.replace(new RegExp(`^${k}=.*$`, "m"), `${k}=${safeV}`);
    else env += `${k}=${v}\n`;
  }
  fs.writeFileSync(envPath, env);
};

if (process.argv.includes("--refresh")) {
  if (!fs.existsSync(envPath)) { console.error("no .env found — run a full login first: node build/tools/wm_login.mjs --user ... --pass ..."); process.exit(1); }
  const env = loadEnv(ROOT);
  const rt = env.WIKIMEDIA_REFRESH_TOKEN;
  const un = env.WIKIMEDIA_USERNAME;
  if (!rt) { console.error("no refresh token in .env — run without --refresh first"); process.exit(1); }
  if (!un) { console.error("no WIKIMEDIA_USERNAME in .env — re-run full login (node build/tools/wm_login.mjs --user ... --pass ...)"); process.exit(1); }
  const res = await fetch("https://auth.enterprise.wikimedia.com/v1/token-refresh", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: un, refresh_token: rt }),
  });
  if (!res.ok) { console.error(`refresh failed HTTP ${res.status} — re-run full login`); process.exit(1); }
  let j;
  try { j = await res.json(); } catch { console.error("refresh response was not valid JSON — re-run full login"); process.exit(1); }
  if (!j.access_token) { console.error("refresh response missing access_token — re-run full login"); process.exit(1); }
  // Some OAuth-style flows rotate the refresh token on use; persist the new one if given so the
  // next refresh doesn't fail against an already-invalidated old refresh token.
  setEnv(j.refresh_token ? { WIKIMEDIA_ACCESS_TOKEN: j.access_token, WIKIMEDIA_REFRESH_TOKEN: j.refresh_token } : { WIKIMEDIA_ACCESS_TOKEN: j.access_token });
  console.log("access token refreshed → .env  (run sync_suite to propagate)");
  process.exit(0);
}

const username = arg("--user");
const password = arg("--pass");
if (!username || !password) {
  console.error("Usage: node build/tools/wm_login.mjs --user <username> --pass \"<password>\"");
  console.error("       node build/tools/wm_login.mjs --refresh");
  process.exit(1);
}
const res = await fetch("https://auth.enterprise.wikimedia.com/v1/login", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username, password }),
});
if (!res.ok) { console.error(`login failed HTTP ${res.status}: ${await res.text()}`); process.exit(1); }
let j;
try { j = await res.json(); } catch { console.error("login response was not valid JSON — try again"); process.exit(1); }
if (!j.access_token || !j.refresh_token) { console.error("login response missing access_token/refresh_token — not writing .env, try again"); process.exit(1); }
setEnv({
  WIKIMEDIA_USERNAME: username,
  WIKIMEDIA_ACCESS_TOKEN: j.access_token,
  WIKIMEDIA_REFRESH_TOKEN: j.refresh_token,
});
console.log("OK — WIKIMEDIA_ACCESS_TOKEN + WIKIMEDIA_REFRESH_TOKEN written to .env");
console.log("Access token lives ~24h; refresh later with: node build/tools/wm_login.mjs --refresh");
console.log("Channel projects read this engine-owned environment through their pointer; do not copy .env into a channel.");
// Was a note about one operator's own past password exposure -- printed to every user of this
// synced tool as if it were their incident. Keep the generic hygiene reminder, drop the claim.
console.log("SECURITY: .env now holds live Wikimedia tokens — never commit it, and rotate the password at wikimedia.org if it has ever been pasted into a chat or shared tool.");
