#!/usr/bin/env node
import path from "node:path";
import {loadEnv, credential, validateWikimediaAccessToken} from "./lib/env.mjs";
import {readJson} from "./lib/files.mjs";

const ROOT=process.cwd();
// Merge the repository .env with process-level secrets. Agent.Space is normally
// injected by the Codex/Agent.Space runtime rather than written into the repo.
const env={...loadEnv(ROOT),...process.env};
const registry=readJson(path.join(ROOT,"build","config","provider_registry.json"));
const names=[...new Set(registry.providers.flatMap(provider=>provider.keys||[]).concat([
  "WIKIMEDIA_CLIENT_ID","WIKIMEDIA_CLIENT_SECRET","WIKIMEDIA_REFRESH_TOKEN","AI33_GPT_IMAGE_MODEL_ID","NARA_API_KEY","TROVE_API_KEY",
  // Review gateways are governed by review_gateway_policy.json rather than the
  // media-provider registry, but their credentials still belong in this
  // machine-level status report. Presence is reported only; qualification and
  // funding remain separate live checks.
  "BLUESMINDS_API_KEY","AGENTROUTER_API_KEY","ORCAROUTER_API_KEY","AGENT_SPACE_API_KEY"
]))].sort();
const wikiToken = validateWikimediaAccessToken(env);
for(const name of names) {
  const pendingProvider=registry.providers.find(provider=>provider.enabled===false&&(provider.keys||[]).includes(name));
  const enabledProvider=registry.providers.find(provider=>provider.enabled!==false&&(provider.keys||[]).includes(name));
  const state = name === "WIKIMEDIA_ACCESS_TOKEN" && credential(env, name) && !wikiToken.ok
    ? "INVALID"
    : credential(env,name) ? "READY  " : name==="AI33_GPT_IMAGE_MODEL_ID" ? "AUTO   " : (pendingProvider && !enabledProvider) ? "PENDING" : "MISSING";
  console.log(`${state} ${name}`);
}
if (!wikiToken.ok && credential(env, "WIKIMEDIA_ACCESS_TOKEN")) {
  console.error(`\nWikimedia token check failed: ${wikiToken.errors.join("; ")}. Run npm run credentials:wikimedia to replace it.`);
  process.exitCode = 1;
}
console.log(`\nCredential values are read from ${path.join(ROOT, ".env")} and approved process-level injection. This status command never prints them.`);
