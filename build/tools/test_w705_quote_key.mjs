#!/usr/bin/env node
// Audience-insight quotes compare after NFKC + whitespace collapse: a non-breaking space in a comment must not fail a brief that
// quotes it with an ordinary space (2026-10-22 real EP001 A04 refused nine exact quotes for U+00A0).
import assert from "node:assert/strict";
import fs from "node:fs";
import {quoteKey} from "./lib/script_authoring.mjs";

assert.equal(quoteKey("@Thadeus_McGonnegal  AI fluff: fiction?"), quoteKey("@Thadeus_McGonnegal  AI fluff: fiction?"), "a non-breaking space equals an ordinary space");
assert.equal(quoteKey("  two\tspaces\n"), "two spaces", "whitespace collapses and trims");
assert.equal(quoteKey("ﬁx"), "fix", "NFKC folds compatibility characters");
assert.notEqual(quoteKey("Why did the river move?"), quoteKey("Why did the river flow?"), "different words stay different");
const source = fs.readFileSync(new URL("./lib/script_authoring.mjs", import.meta.url), "utf8");
assert.match(source, /const sourceQuestions = new Set\(\(audienceInsights\?\.questions \|\| \[\]\)\.map\(row => quoteKey\(row\?\.text\)\)/u, "the brief validator keys source questions with quoteKey");
assert.match(source, /sourceQuestions\.has\(quoteKey\(questionValue\)\)/u, "out-of-scope quotes are compared with quoteKey");
console.log("test_w705_quote_key: PASS");
