// Structural zero-charge proof for production Codex (Luna) calls (user ruling 2026-10-08).
// A Codex CLI call run under a ChatGPT-subscription login, with every API-key variable stripped from the
// child environment (codex_text_client.mjs), cannot bill per call. Before each call the engine re-reads the
// selected account's login mode and records that observation as the billing evidence. Secret values are
// never returned, hashed or persisted: only the login mode and whether an API key is configured.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const SUBSCRIPTION_BILLING_SOURCE = "codex-chatgpt-subscription-login-v1";
const ACCOUNT_HOMES = {"codex-a": ".codex", "codex-b": ".codex-b"};
const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const unavailable = reason => Object.assign(new Error(`subscription billing evidence unavailable: ${reason}`), {code: "BILLING_EVIDENCE_UNAVAILABLE", errorClass: "BILLING_EVIDENCE_UNAVAILABLE", preDispatch: true});

export function codexAccountHome(accountId, {homeDir = os.homedir()} = {}) {
  const relative = ACCOUNT_HOMES[accountId];
  if (!relative) throw unavailable("unknown Codex account");
  return path.resolve(homeDir, relative);
}

/** Read only the login mode of one account; never returns token or key values. */
export function readCodexLoginMode(accountId, {homeDir} = {}) {
  let auth;
  try { auth = JSON.parse(fs.readFileSync(path.join(codexAccountHome(accountId, {homeDir}), "auth.json"), "utf8")); }
  catch { throw unavailable("account login record is missing or unreadable"); }
  const tokens = auth?.tokens;
  return {
    authMode: typeof auth?.auth_mode === "string" ? auth.auth_mode : null,
    apiKeyConfigured: auth?.OPENAI_API_KEY !== null && auth?.OPENAI_API_KEY !== undefined,
    subscriptionTokensPresent: Boolean(tokens && typeof tokens === "object" && typeof tokens.access_token === "string" && tokens.access_token.length > 0),
  };
}

/** Closed {accountId,source,observedAt,incrementalChargeUsd,recordHash} evidence for one dispatch. */
export function observeSubscriptionBillingEvidence({accountId, now = Date.now(), homeDir} = {}) {
  const mode = readCodexLoginMode(accountId, {homeDir});
  if (mode.authMode !== "chatgpt") throw unavailable("account is not logged in with a ChatGPT subscription");
  if (mode.apiKeyConfigured) throw unavailable("account login carries an API key");
  if (!mode.subscriptionTokensPresent) throw unavailable("account subscription login is incomplete");
  const body = {accountId, source: SUBSCRIPTION_BILLING_SOURCE, observedAt: new Date(now).toISOString(), incrementalChargeUsd: 0};
  return {...body, recordHash: crypto.createHash("sha256").update(canonical(body)).digest("hex")};
}
