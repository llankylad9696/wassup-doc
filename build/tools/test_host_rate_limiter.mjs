#!/usr/bin/env node
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {HOST_RATE_LIMITS, requestWithHostRateLimit} from "./lib/host_rate_limiter.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const NOW = Date.parse("2026-09-24T00:00:00.000Z");
const temporaryDirs = [];
const temp = prefix => {
  const dir = makeTestTempDir(prefix);
  temporaryDirs.push(dir);
  return dir;
};

assert.equal(HOST_RATE_LIMITS["loc-json"].documentedPerMinute, 20);
assert.equal(HOST_RATE_LIMITS["loc-json"].requestsPerMinute, 15);
assert.equal(HOST_RATE_LIMITS["loc-media"].documentedPerMinute, 150);
assert.equal(HOST_RATE_LIMITS["loc-media"].requestsPerMinute, 100);
assert.equal(HOST_RATE_LIMITS["loc-marcxml"].documentedPerMinute, 30);
for (const budget of Object.values(HOST_RATE_LIMITS)) {
  assert.ok(budget.requestsPerMinute <= budget.documentedPerMinute, "runtime rate is below the official ceiling");
  assert.match(budget.docsUrl, /^https:\/\/www\.loc\.gov\/apis\/json-and-yaml\/working-within-limits\/$/);
}

const sharedStateDir = temp("loc-rate-shared-");
let firstCalls = 0;
await requestWithHostRateLimit({
  hostClass: "loc-json",
  url: "https://www.loc.gov/photos/?fo=json",
  stateDir: sharedStateDir,
  now: NOW,
  request: async () => { firstCalls++; return new Response("{}", {status: 200}); },
});
assert.equal(firstCalls, 1);
const moduleUrl = pathToFileURL(path.join(ROOT, "build/tools/lib/host_rate_limiter.mjs")).href;
const childSource = `import {requestWithHostRateLimit} from ${JSON.stringify(moduleUrl)};\ntry { await requestWithHostRateLimit({hostClass:"loc-json",url:"https://www.loc.gov/photos/?fo=json",stateDir:${JSON.stringify(sharedStateDir)},now:${NOW},request:async()=>{console.log("NETWORK_CALLED");return new Response("{}")}}); console.log(JSON.stringify({ok:true})); } catch(error) { console.log(JSON.stringify({code:error.code,nextEligibleAt:error.nextEligibleAt})); }`;
const child = spawnSync(process.execPath, ["--input-type=module", "-e", childSource], {cwd: ROOT, encoding: "utf8"});
assert.equal(child.status, 0, child.stderr);
assert.ok(!child.stdout.includes("NETWORK_CALLED"), "a separate process sees the already-consumed host token");
assert.equal(JSON.parse(child.stdout.trim()).code, "provider-rate-deferred");

const rate429Dir = temp("loc-rate-429-");
let calls429 = 0;
let error429;
try {
  await requestWithHostRateLimit({hostClass: "loc-json", url: "https://www.loc.gov/photos/", stateDir: rate429Dir, now: NOW, request: async () => {
    calls429++;
    return new Response("{\"error\":\"slow down\"}", {status: 429, headers: {"content-type": "application/json", "retry-after": "7200"}});
  }});
} catch (error) { error429 = error; }
assert.equal(error429?.code, "provider-cooldown");
assert.equal(error429.cooldown.reason, "http-429");
assert.equal(Date.parse(error429.cooldown.until), NOW + 2 * 60 * 60 * 1000, "Retry-After extends the one-hour LoC cooldown");
await assert.rejects(requestWithHostRateLimit({hostClass: "loc-json", url: "https://www.loc.gov/photos/", stateDir: rate429Dir, now: NOW + 1000, request: async () => { calls429++; return new Response("{}"); }}), error => error.code === "provider-cooldown");
assert.equal(calls429, 1, "all host requests are refused while the cooldown is active");

const challengeDir = temp("loc-rate-challenge-");
let challengeCalls = 0;
let challengeError;
try {
  await requestWithHostRateLimit({hostClass: "loc-json", url: "https://www.loc.gov/photos/", stateDir: challengeDir, now: NOW, request: async () => {
    challengeCalls++;
    return new Response("<!doctype html><title>Verify you are human</title>", {status: 200, headers: {"content-type": "text/html"}});
  }});
} catch (error) { challengeError = error; }
assert.equal(challengeError?.code, "provider-cooldown");
assert.equal(challengeError.cooldown.reason, "html-challenge");
assert.equal(Date.parse(challengeError.cooldown.until), NOW + HOST_RATE_LIMITS["loc-json"].cooldownMs);
await assert.rejects(requestWithHostRateLimit({hostClass: "loc-json", url: "https://www.loc.gov/photos/", stateDir: challengeDir, now: NOW + 1000, request: async () => { challengeCalls++; return new Response("{}"); }}), error => error.code === "provider-cooldown");
assert.equal(challengeCalls, 1, "an HTML challenge causes no retry or second request");

const marcDir = temp("loc-rate-marcxml-");
let marcError;
try {
  await requestWithHostRateLimit({hostClass: "loc-marcxml", url: "https://www.loc.gov/item/x/marcxml/", stateDir: marcDir, now: NOW, request: async () => { const error = new Error("429"); error.status = 429; error.headers = {"Retry-After": "60"}; throw error; }});
} catch (error) { marcError = error; }
assert.equal(marcError?.code, "provider-cooldown");
assert.equal(Date.parse(marcError.cooldown.until), NOW + 72 * 60 * 60 * 1000, "MARCXML retains its published 72-hour block");

for (const dir of temporaryDirs) removeTempDirSafe(dir);
console.log("test_host_rate_limiter: PASS (documented budgets, cross-process state, 429, HTML challenge, Retry-After, MARCXML cooldown)");
