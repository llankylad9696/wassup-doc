import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {observeSubscriptionBillingEvidence, readCodexLoginMode, SUBSCRIPTION_BILLING_SOURCE} from "./lib/codex_subscription_evidence.mjs";

const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
function home(auth) {
  const dir = makeTestTempDir("codex-subscription-evidence");
  if (auth !== undefined) { fs.mkdirSync(path.join(dir, ".codex"), {recursive: true}); fs.writeFileSync(path.join(dir, ".codex", "auth.json"), JSON.stringify(auth)); }
  return dir;
}
const login = {auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: {id_token: "fixture-id", access_token: "fixture-access", refresh_token: "fixture-refresh", account_id: "fixture-account"}, last_refresh: "2026-10-08T00:00:00Z"};

test("ChatGPT subscription login yields closed zero-charge evidence without secret bytes", () => {
  const dir = home(login);
  try {
    const now = Date.parse("2026-10-08T12:00:00Z"), evidence = observeSubscriptionBillingEvidence({accountId: "codex-a", now, homeDir: dir});
    assert.deepEqual(Object.keys(evidence).sort(), ["accountId", "incrementalChargeUsd", "observedAt", "recordHash", "source"]);
    assert.equal(evidence.source, SUBSCRIPTION_BILLING_SOURCE);
    assert.equal(evidence.incrementalChargeUsd, 0);
    assert.equal(evidence.observedAt, new Date(now).toISOString());
    const {recordHash, ...body} = evidence;
    assert.equal(recordHash, crypto.createHash("sha256").update(canonical(body)).digest("hex"));
    assert.equal(JSON.stringify(evidence).includes("fixture-access"), false);
    assert.equal(JSON.stringify(readCodexLoginMode("codex-a", {homeDir: dir})).includes("fixture"), false);
  } finally { removeTempDirSafe(dir); }
});

test("API-key, non-subscription, incomplete or missing logins refuse before dispatch", () => {
  for (const auth of [{...login, OPENAI_API_KEY: "sk-fixture"}, {...login, auth_mode: "apikey"}, {...login, tokens: {}}, undefined]) {
    const dir = home(auth);
    try { assert.throws(() => observeSubscriptionBillingEvidence({accountId: "codex-a", homeDir: dir}), error => error.code === "BILLING_EVIDENCE_UNAVAILABLE" && error.preDispatch === true); }
    finally { removeTempDirSafe(dir); }
  }
  assert.throws(() => observeSubscriptionBillingEvidence({accountId: "codex-z"}), error => error.code === "BILLING_EVIDENCE_UNAVAILABLE");
});

test("Codex child processes never inherit API-key variables", () => {
  const source = fs.readFileSync(new URL("./lib/codex_text_client.mjs", import.meta.url), "utf8");
  for (const name of ["OPENAI_API_KEY", "CODEX_API_KEY", "OPENAI_BASE_URL"]) assert.ok(source.includes(`"${name}"`), `${name} must be stripped from the Codex child environment`);
  assert.match(source, /delete childEnv\[k\]/);
});
