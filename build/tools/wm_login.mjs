#!/usr/bin/env node
// Wikimedia Enterprise login — USER-RUN ONLY (the agent never handles the password).
// Usage:  node build/tools/wm_login.mjs --user munyajohn --pass "YourNewPassword"
// Exchanges credentials at https://auth.enterprise.wikimedia.com/v1/login and writes
// WIKIMEDIA_ACCESS_TOKEN / WIKIMEDIA_REFRESH_TOKEN into ./.env (synced across projects).
// Access tokens last 24h; refresh with:  node build/tools/wm_login.mjs --refresh
import fs from "node:fs";
import path from "node:path";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("wm_login.mjs");

const ROOT = process.cwd();
const envPath = path.join(ROOT, ".env");
const arg = (flag) => { const i = process.argv.indexOf(flag); return i !== -1 ? process.argv[i + 1] : null; };
const setEnv = (kv) => {
  let env = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  for (const [k, v] of Object.entries(kv)) {
    if (new RegExp(`^${k}=`, "m").test(env)) env = env.replace(new RegExp(`^${k}=.*$`, "m"), `${k}=${v}`);
    else env += `\n${k}=${v}`;
  }
  fs.writeFileSync(envPath, env);
};

if (process.argv.includes("--refresh")) {
  const env = fs.readFileSync(envPath, "utf8");
  const rt = (env.match(/^WIKIMEDIA_REFRESH_TOKEN=(.+)$/m) || [])[1];
  const un = (env.match(/^WIKIMEDIA_USERNAME=(.+)$/m) || [])[1];
  if (!rt) { console.error("no refresh token in .env — run without --refresh first"); process.exit(1); }
  const res = await fetch("https://auth.enterprise.wikimedia.com/v1/token-refresh", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: un, refresh_token: rt }),
  });
  if (!res.ok) { console.error(`refresh failed HTTP ${res.status} — re-run full login`); process.exit(1); }
  const j = await res.json();
  setEnv({ WIKIMEDIA_ACCESS_TOKEN: j.access_token });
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
const j = await res.json();
setEnv({
  WIKIMEDIA_USERNAME: username,
  WIKIMEDIA_ACCESS_TOKEN: j.access_token,
  WIKIMEDIA_REFRESH_TOKEN: j.refresh_token,
});
console.log("OK — WIKIMEDIA_ACCESS_TOKEN + WIKIMEDIA_REFRESH_TOKEN written to .env");
console.log("Access token lives ~24h; refresh later with: node build/tools/wm_login.mjs --refresh");
console.log("Now run: node build/tools/sync_suite.mjs   (propagates .env to all projects)");
console.log("SECURITY: your password was previously shared in an AI chat — change it at wikimedia.org.");
