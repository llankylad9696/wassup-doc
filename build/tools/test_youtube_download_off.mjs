#!/usr/bin/env node
// User 2026-10-23: "Turn off automated YouTube audiovisual downloads; keep YouTube for metadata/research only and use
// creator-permission or licensed YouTube clips only when I supply them."
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {automatedDownloadBlockedProviders, FAIR_USE_POLICY_FILE} from "./lib/fair_use_policy.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
assert.deepEqual(automatedDownloadBlockedProviders(root), ["youtube"], "the committed policy blocks the YouTube media route");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yt-off-"));
try {
  assert.deepEqual(automatedDownloadBlockedProviders(temp), ["youtube"], "no policy file fails closed");
  const write = discovery => { fs.mkdirSync(path.join(temp, path.dirname(FAIR_USE_POLICY_FILE)), {recursive: true}); fs.writeFileSync(path.join(temp, FAIR_USE_POLICY_FILE), JSON.stringify({discovery})); };
  write({});
  assert.deepEqual(automatedDownloadBlockedProviders(temp), ["youtube"], "a policy without a discovery permission fails closed");
  write({automatedYouTubeAudiovisualDownload: false, automatedYouTubeAudiovisualDownloadByRightsBasis: {"creator-permission": true}});
  assert.deepEqual(automatedDownloadBlockedProviders(temp), [], "only an explicit policy permission reopens the route");
} finally { fs.rmSync(temp, {recursive: true, force: true}); }
// The one choke point every automated discovery, recovery and transfer path asks (P04, P06, P05 transfers, readiness).
const adapters = fs.readFileSync(path.join(root, "build/tools/lib/p_media_adapters.mjs"), "utf8");
assert.match(adapters, /blocked=new Set\(automatedDownloadBlockedProviders\(context\.root\)\)/);
assert.match(adapters, /if\(blocked\.has\(providerId\)\)\{policyBlocked\[providerId\]=\["automated-audiovisual-download-prohibited"\];continue;\}/);
console.log("test_youtube_download_off: PASS");
