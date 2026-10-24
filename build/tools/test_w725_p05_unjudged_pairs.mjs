#!/usr/bin/env node
// W725 (EP001 P05 2026-10-24): 4,197 deferred units left 1,369 pairs unjudged. 174 NARA pairs hit a permanent 403 (NARAprodstorage
// S3 closed; files now at catalog.archives.gov/medialz/) and were retried 2,445 times; ~340 pairs deferred on Gemini 503 overload
// after only two 30 s retries. Fetches now use the archive's current URL, transient deferrals back off up to the configured
// requeues, and a permanent HTTP status is not retried inside the run.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {currentMediaUrl,MEDIA_URL_MIGRATION_IDS} from "./lib/media_url_migrations.mjs";
import {loadP05DemandConfig} from "./lib/p05_demand.mjs";

const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,"..","..");

// 1. The NARA migration: both S3 host spellings, path kept byte for byte, query kept; anything else unchanged.
assert.deepEqual(MEDIA_URL_MIGRATION_IDS,["nara-s3-to-medialz"]);
assert.equal(currentMediaUrl("https://s3.amazonaws.com/NARAprodstorage/lz/stillpix/255-grc/Batch009/255-GRC-1988-C-08347.JPG"),
  "https://catalog.archives.gov/medialz/stillpix/255-grc/Batch009/255-GRC-1988-C-08347.JPG");
assert.equal(currentMediaUrl("https://s3.us-east-1.amazonaws.com/NARAprodstorage/lz/stillpix/030-n/general3/Box_186_30-n-51-0444.jpg?x=1"),
  "https://catalog.archives.gov/medialz/stillpix/030-n/general3/Box_186_30-n-51-0444.jpg?x=1");
for(const unchanged of ["https://s3.amazonaws.com/other-bucket/lz/a.jpg","https://nara-media-001.s3.amazonaws.com/a.jpg","https://upload.wikimedia.org/a.jpg",
  "https://catalog.archives.gov/medialz/a.jpg","not a url","",null,undefined,"ftp://s3.amazonaws.com/NARAprodstorage/lz/a.jpg"])
  assert.equal(currentMediaUrl(unchanged),unchanged,`unchanged: ${unchanged}`);

// 2. Every fetch point reads the table; candidate creation does not (frozen P04 identities stay valid).
const transfer=fs.readFileSync(path.join(root,"build/tools/lib/p_provider_transfer.mjs"),"utf8");
assert.match(transfer,/let transferUrl = currentMediaUrl\(candidate\.directUrl\);/,"provider transfer fetches the current URL");
const pairChecks=fs.readFileSync(path.join(root,"build/tools/lib/p05_pair_checks.mjs"),"utf8");
assert.match(pairChecks,/const previewUrl=currentMediaUrl\(/,"P05 previews fetch the current URL");
assert.ok(!/currentMediaUrl/.test(fs.readFileSync(path.join(root,"build/tools/lib/provider_clients.mjs"),"utf8")),"candidate URLs stay as recorded");

// 3. Requeue policy: configured, exponential, permanent statuses not retried in-run.
const config=loadP05DemandConfig(root),retry=config.transportRetry;
assert.ok(Number.isSafeInteger(retry.maxRequeues)&&retry.maxRequeues>=4,"transient deferrals get several spaced requeues");
assert.ok(retry.baseDelayMs>=5000&&retry.maxDelayMs>=retry.baseDelayMs);
assert.deepEqual([...retry.permanentHttpStatuses].sort(),[401,403,404,410]);
const checks=fs.readFileSync(path.join(root,"build/tools/p05_checks.mjs"),"utf8");
assert.match(checks,/!permanent\.has\(unit\.cause\?\.httpStatus\)&&\(pair\.deferAttempts\|\|0\)<\(retry\.maxRequeues\?\?2\)/);
assert.match(checks,/\(retry\.baseDelayMs\?\?30000\)\*2\*\*attempt/,"backoff doubles per requeue");
console.log("test_w725_p05_unjudged_pairs: PASS");
