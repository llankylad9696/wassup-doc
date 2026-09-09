#!/usr/bin/env node
import assert from "node:assert/strict";
import path from "node:path";
import {writeArchiveAtlasPortabilityAcceptance} from "./lib/archive_atlas_portability_acceptance.mjs";

// A portability acceptance must never be written from the canonical checkout itself.
// On Windows, lexical path comparisons are insufficient because case aliases and
// junctions resolve to the same workspace; the writer must reject those identities
// before reading or creating any Archive Atlas evidence.
const root=process.cwd();
const lexicalAlias=process.platform==="win32"
  ? root.replace(/^([A-Z]):/,(_,drive)=>`${drive.toLowerCase()}:`)
  : root;
assert.throws(
  ()=>writeArchiveAtlasPortabilityAcceptance({canonicalRoot:root,archiveWorkspace:lexicalAlias}),
  /separate workspace/i,
  "Archive Atlas writer must reject canonical workspace aliases"
);

console.log("test_archive_atlas_portability_acceptance: PASS (canonical workspace aliases cannot masquerade as a separate Archive Atlas workspace)");
