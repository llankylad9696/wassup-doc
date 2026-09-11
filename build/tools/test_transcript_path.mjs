#!/usr/bin/env node
// TRANSCRIPT RESOLVER TEST (2026-08-07, Phase 2.1).
//
// THE DEFECT THIS PINS. transcribe_aai.mjs always writes audio.json -- its own header at line 189
// states that explicitly, "regardless of the source audio file's own name". Nine call sites across
// the pipeline nonetheless constructed videos/<EP>/build/transcript/TH_Converted.json, a filename
// the producer has never written. gen.mjs:435 did not even fall back: it threw
// "gen: mandatory transcript missing", so on a freshly reset workspace -- the normal state before
// every episode -- `npm run gen` could not succeed at all.
//
// Three other sites did carry a candidate list including audio.json, so they recovered. But they
// listed the legacy name FIRST, which means a stale TH_Converted.json left over from a hand-run
// would silently win over the transcript the producer actually just wrote. That is the more
// dangerous of the two bugs, because it fails quietly with wrong data rather than loudly with none.
//
// pipeline.contract.mjs:64-69 already recorded the same class of defect being fixed for its own
// transcribe check, noting the check "was dead: it either always failed or was never actually
// reached in a real run". This test exists so the remaining nine sites cannot regress the same way.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CANONICAL_BASENAME,
  LEGACY_BASENAMES,
  canonicalTranscriptPath,
  resolveTranscript,
  transcriptDir,
} from "./lib/transcript_path.mjs";

// A deliberately NON-EP-shaped fixture id. Two reasons, both load-bearing:
//   1. test_execution_blueprint.mjs sweeps build/tools/**.mjs for /\bEP\d{3}\b/ and its allow-list
//      is documented as "a concession, not a fix" -- so the right answer is to not need an entry.
//   2. It proves the resolver makes no assumption about episode-id FORMAT, which matters because
//      Phase 4.4 has to reconcile two live dialects (/^EP\d{3}$/i vs /^EP\d{3,4}$/i).
// This test owns its own tmp tree, so the id never touches the real videos/ directory.
const EP = "FIXTURE-EPISODE";
let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures += 1; console.error(`  FAIL ${name}\n       ${error.message}`); }
};

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "transcript-path-"));
const dirFor = (root) => path.join(root, "videos", EP, "build", "transcript");
const writeTranscript = (root, basename, body = { segments: [{ words: [{ word: "x", start: 0, end: 1 }] }] }) => {
  const dir = dirFor(root);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, basename), JSON.stringify(body));
  return path.join(dir, basename);
};
const freshRoot = () => fs.mkdtempSync(path.join(tmpRoot, "case-"));

console.log("TRANSCRIPT RESOLVER");

// 1. The canonical name is what the producer actually writes.
check("canonical basename matches the producer's documented output", () => {
  assert.equal(CANONICAL_BASENAME, "audio.json");
});

check("the legacy list contains the dead filename, so migration is explicit", () => {
  assert.ok(LEGACY_BASENAMES.includes("TH_Converted.json"),
    "TH_Converted.json must be recognised as legacy, not silently unsupported");
  assert.ok(!LEGACY_BASENAMES.includes(CANONICAL_BASENAME),
    "the canonical name must not also appear in the legacy list");
});

check("transcriptDir and canonicalTranscriptPath agree", () => {
  const root = freshRoot();
  assert.equal(
    canonicalTranscriptPath(root, EP),
    path.join(transcriptDir(root, EP), CANONICAL_BASENAME),
  );
});

// 2. Producer/consumer agreement -- the core regression.
check("resolves the file the producer writes", () => {
  const root = freshRoot();
  const written = writeTranscript(root, "audio.json");
  const got = resolveTranscript(root, EP);
  assert.equal(got.path, written);
  assert.equal(got.legacy, false);
});

// 3. PRECEDENCE. Canonical must beat legacy when both exist.
check("canonical wins when a stale legacy file is also present", () => {
  const root = freshRoot();
  writeTranscript(root, "TH_Converted.json", { segments: [{ words: [{ word: "STALE", start: 0, end: 1 }] }] });
  const canonical = writeTranscript(root, "audio.json");
  const got = resolveTranscript(root, EP);
  assert.equal(got.path, canonical, "a leftover TH_Converted.json must never shadow the fresh transcript");
  assert.equal(got.legacy, false);
});

// 4. Migration fallback still works, and announces itself.
check("falls back to a legacy transcript and flags it as legacy", () => {
  const root = freshRoot();
  const legacy = writeTranscript(root, "TH_Converted.json");
  const got = resolveTranscript(root, EP);
  assert.equal(got.path, legacy);
  assert.equal(got.legacy, true, "a legacy hit must be reported so callers can warn");
});

// 5. Missing transcript fails LOUDLY, naming the episode and every path tried.
check("missing transcript throws, naming the episode and all attempted paths", () => {
  const root = freshRoot();
  let thrown = null;
  try { resolveTranscript(root, EP); } catch (error) { thrown = error; }
  assert.ok(thrown, "a missing transcript must throw, never return null");
  assert.match(thrown.message, new RegExp(EP), "the error must name the episode");
  assert.match(thrown.message, /audio\.json/, "the error must list the canonical path it tried");
  assert.match(thrown.message, /TH_Converted\.json/, "the error must list the legacy paths it tried");
  assert.match(thrown.message, /transcribe/, "the error must name the remedy command");
});

check("a blank episode id is refused rather than building videos//build/transcript", () => {
  const root = freshRoot();
  assert.throws(() => resolveTranscript(root, ""), /episode/i);
});

// 6. An explicit override (snap_timestamps --transcript) is honoured, and validated.
check("an explicit path is honoured when it exists", () => {
  const root = freshRoot();
  const custom = path.join(root, "elsewhere.json");
  fs.mkdirSync(path.dirname(custom), { recursive: true });
  fs.writeFileSync(custom, JSON.stringify({ segments: [] }));
  const got = resolveTranscript(root, EP, { explicit: custom });
  assert.equal(got.path, custom);
  assert.equal(got.explicit, true);
});

check("an explicit path that does not exist throws instead of silently falling back", () => {
  const root = freshRoot();
  writeTranscript(root, "audio.json"); // a valid canonical exists...
  assert.throws(
    () => resolveTranscript(root, EP, { explicit: path.join(root, "nope.json") }),
    /nope\.json/,
    "an explicit --transcript that is missing is an operator error; falling back would hide it",
  );
});

check("author_render_input consumes the resolver's path field, not its metadata object", () => {
  const source = fs.readFileSync(path.join(process.cwd(), "build/tools/author_render_input.mjs"), "utf8");
  assert.match(
    source,
    /transcript:\s*resolveTranscript\([^\n]+\)\.path/,
    "author_render_input must dereference resolveTranscript(...).path before passing the transcript into filesystem/path APIs",
  );
});

// 7. REPO SCAN. No consumer may reconstruct the dead literal again.
check("no tool constructs the legacy transcript filename any more", () => {
  const repoRoot = process.cwd();
  const offenders = [];
  const scan = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "node_modules") scan(full); continue; }
      if (!entry.name.endsWith(".mjs")) continue;
      const rel = path.relative(repoRoot, full).split("\\").join("/");
      if (rel === "build/tools/lib/transcript_path.mjs") continue;      // owns the legacy list
      if (rel === "build/tools/test_transcript_path.mjs") continue;      // this file
      const text = fs.readFileSync(full, "utf8");
      for (const [index, line] of text.split(/\r?\n/).entries()) {
        if (!line.includes("TH_Converted.json")) continue;
        const code = line.replace(/^\s*(\/\/|\*).*$/, "");               // comments may discuss it
        if (!code.includes("TH_Converted.json")) continue;
        offenders.push(`${rel}:${index + 1}`);
      }
    }
  };
  scan(path.join(repoRoot, "build"));
  assert.deepEqual(offenders, [],
    `these sites still build the filename the producer never writes:\n       ${offenders.join("\n       ")}`);
});

fs.rmSync(tmpRoot, { recursive: true, force: true });

if (failures) {
  console.error(`\nTRANSCRIPT RESOLVER TEST FAIL: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log(`\nTRANSCRIPT RESOLVER TEST PASS: canonical/legacy precedence, loud failure, explicit override, and repo-wide literal ban verified.`);
