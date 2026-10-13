import test, {after} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {stageRouteHealthHash} from "./lib/stage_retry_store.mjs";
import {removeTempDirSafe} from "./lib/test_temp.mjs";

// 2026-10-12: EP001 P01 stayed parked (RETRY_CLASSIFICATION_HELD) after account B was logged out and production was restricted to A,
// because the route identity ignored Codex account state. A login change or an inventory change must release the hold.

const base = fs.mkdtempSync(path.join(os.tmpdir(), "route-health-codex-"));
after(() => removeTempDirSafe(base));
const root = path.join(base, "root"), home = path.join(base, "home");
fs.mkdirSync(root, {recursive: true}); fs.mkdirSync(home, {recursive: true});
const hash = () => stageRouteHealthHash({}, {root, env: {}, homeDir: home});
const login = (dir, auth) => { fs.mkdirSync(path.join(home, dir), {recursive: true}); fs.writeFileSync(path.join(home, dir, "auth.json"), JSON.stringify(auth)); };

test("Codex account login state and the account inventory are part of the route identity", () => {
  const empty = hash();
  assert.equal(hash(), empty, "stable while nothing changes");
  login(".codex", {auth_mode: "chatgpt", tokens: {access_token: "secret-a"}});
  const a = hash();
  assert.notEqual(a, empty, "logging an account in changes the route");
  login(".codex", {auth_mode: "chatgpt", tokens: {access_token: "rotated-token"}});
  assert.equal(hash(), a, "a token refresh alone is not a route change (token values are never read into the hash)");
  login(".codex-b", {auth_mode: "chatgpt", tokens: {access_token: "secret-b"}});
  const ab = hash();
  assert.notEqual(ab, a, "a second account logging in changes the route");
  fs.rmSync(path.join(home, ".codex-b", "auth.json"));
  assert.equal(hash(), a, "logging out returns to the earlier identity");
  fs.mkdirSync(path.join(root, ".tmp"), {recursive: true}); fs.writeFileSync(path.join(root, ".tmp", "codex_homes"), "C:/Users/x/.codex\n");
  assert.notEqual(hash(), a, "restricting the production account inventory changes the route");
});

// 2026-10-13 ship 112: a nonretryable P00 hold outlived the engine release that fixed its cause. The adopted engine tree is route.
test("an adopted engine release changes the route identity; adoption timestamps alone do not", () => {
  const runtime = path.join(root, "build", "runtime");
  fs.mkdirSync(runtime, {recursive: true});
  const adopt = (engineTreeHash, adoptedAt) => fs.writeFileSync(path.join(runtime, "engine_release_adoption.json"), JSON.stringify({engineTreeHash, adoptedAt}));
  adopt("a".repeat(64), "2026-10-13T21:00:00.000Z");
  const first = hash();
  adopt("a".repeat(64), "2026-10-13T22:00:00.000Z");
  assert.equal(hash(), first, "re-recording the same release keeps holds");
  adopt("b".repeat(64), "2026-10-13T23:00:00.000Z");
  assert.notEqual(hash(), first, "a new engine release releases holds recorded under the previous one");
});
