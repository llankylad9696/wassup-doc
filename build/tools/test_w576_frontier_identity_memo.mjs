#!/usr/bin/env node
// W576: P04 recomputed protected admission (about ten statSync calls) and the page query variant on every scheduler lookup;
// EP001 2026-10-14 spent 446 s CPU in a 554 s P04 run, 22% of it re-reading the adopted qualification. Both are memoized per
// frontier, per query (and cursor), for a bounded window of the frontier clock; errors are never memoized.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {frontierMemo, frontierQualification} from "./lib/provider_frontier.mjs";

let clock = 1_000_000;
const frontier = {now: () => clock};
const query = {requirementId: "r1"}, other = {requirementId: "r2"};
let calls = 0;
const compute = () => ++calls;

assert.equal(frontierMemo(frontier, "pageVariant", query, "c0", compute), 1);
assert.equal(frontierMemo(frontier, "pageVariant", query, "c0", compute), 1, "a repeated lookup in the window is not recomputed");
assert.equal(calls, 1);
assert.equal(frontierMemo(frontier, "pageVariant", query, "c1", compute), 2, "another cursor is its own identity");
assert.equal(frontierMemo(frontier, "pageVariant", other, "c0", compute), 3, "another query is its own identity");
assert.equal(frontierMemo(frontier, "protectedAdmission", query, "c0", compute), 4, "tables do not share answers");
clock += 59_999;
assert.equal(frontierMemo(frontier, "pageVariant", query, "c0", compute), 1, "still inside the window");
clock += 1;
assert.equal(frontierMemo(frontier, "pageVariant", query, "c0", compute), 5, "the window expires so a mid-run qualification change or expiry is seen");
clock -= 10_000;
assert.equal(frontierMemo(frontier, "pageVariant", query, "c0", compute), 6, "a clock that moved backwards never serves a stale answer");
let throws = 0;
assert.throws(() => frontierMemo(frontier, "protectedAdmission", other, "", () => { throws++; throw new Error("expired"); }), /expired/);
assert.throws(() => frontierMemo(frontier, "protectedAdmission", other, "", () => { throws++; throw new Error("expired"); }), /expired/);
assert.equal(throws, 2, "a refusal is never memoized");

const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "lib", "provider_frontier.mjs"), "utf8");
assert.match(source, /frontierMemo\(frontier, "protectedAdmission", query, "",/, "protected admission goes through the memo");
assert.match(source, /frontierMemo\(frontier, "pageVariant", query, cursorKey\(cursor\),/, "page variant identity goes through the memo");
assert.match(source, /if \(response\?\.queryVariant\) return computePageVariantId\(frontier, query, cursor, response\);/, "a provider-returned variant is always validated fresh");

// W589: one adopted-qualification read per frontier per window, shared by every protected query (not one per query).
{
  let reads = 0, now0 = 5_000_000;
  const shared = {now: () => now0, root: "r", episodeId: "EP999"};
  const read = args => { reads++; assert.equal(args.now, now0); return {reads}; };
  assert.equal(frontierQualification(shared, read).reads, 1);
  assert.equal(frontierQualification(shared, read).reads, 1, "a second query in the window reuses the frontier read");
  now0 += 60_000;
  assert.equal(frontierQualification(shared, read).reads, 2, "the window expires so a qualification change or expiry is seen");
  now0 -= 1;
  assert.equal(frontierQualification(shared, read).reads, 3, "a clock that moved backwards re-reads");
  const failing = {now: () => 1, root: "r", episodeId: "EP999"};
  let failures = 0;
  for (let i = 0; i < 2; i++) assert.throws(() => frontierQualification(failing, () => { failures++; throw new Error("stale"); }), /stale/);
  assert.equal(failures, 2, "a failed qualification read is never memoized");
  assert.match(source, /qualification:frontierQualification\(frontier\)/, "protected admission uses the frontier qualification read");
}
console.log("test_w576_frontier_identity_memo: PASS");
