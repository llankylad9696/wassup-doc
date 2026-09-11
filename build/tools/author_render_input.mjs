#!/usr/bin/env node
// Thin gated filesystem adapter for the pure Slice-D render-input producer.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { episodeFrom } from "./lib/stage_journal.mjs";
import { resolveTranscript } from "./lib/transcript_path.mjs";
import { loadEntities } from "./lib/entity_manifest.mjs";
import { loadRenderContract, writeRenderInput, REQUIRED_SOURCE_KINDS } from "./lib/render_input.mjs";
import { produceRenderInput } from "./lib/render_input_producer.mjs";
import { loadWords } from "./lib/transcript_cue.mjs";
import { resolveQualificationItemNameAuthority } from "./build1_qualification_campaign.mjs";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const value = (flag, fallback = "") => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : fallback; };
const readJson = (file, label) => {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`${label} (${path.relative(ROOT, file).replaceAll("\\", "/")}) is unreadable: ${error.message}`); }
};
const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const source = (kind, file) => {
  if (!fs.existsSync(file)) throw new Error(`${kind}: required authoritative source is missing: ${path.relative(ROOT, file).replaceAll("\\", "/")}`);
  return { file: path.relative(ROOT, file).replaceAll("\\", "/"), sha256: sha256(file) };
};

verifyGateIntegrity("author-render-input");
try {
  const episode = episodeFrom(ROOT, value("--episode"));
  if (!episode) throw new Error("episode identity is unresolved — pass --episode EPxxx or lock a storyboard; never infer an episode from a path");
  const policyFile = path.join(ROOT, "build/config/storyboard_intelligence.json");
  const policy = readJson(policyFile, "storyboard policy").editorialScenes;
  const contract = loadRenderContract(ROOT, policy.contractFile);
  const files = {
    legacyDataContract: path.join(ROOT, policy.contractFile),
    storyboardFinal: path.join(ROOT, "build/storyboard/final.json"),
    storyboardCompiled: path.join(ROOT, "build/storyboard_compiled.json"),
    transcript: resolveTranscript(ROOT, episode, { explicit: value("--transcript") }).path,
    scriptPackage: path.join(ROOT, "scripts", episode, "beats.json"),
    mediaSelections: path.join(ROOT, value("--media-selections", "assets/history/history_manifest.json")),
    mediaGeometry: path.join(ROOT, value("--media-geometry", "build/media_geometry.json")),
  };
  const sources = Object.fromEntries(REQUIRED_SOURCE_KINDS.map((kind) => [kind, source(kind, files[kind])]));
  const storyboardFinal = readJson(files.storyboardFinal, "locked storyboard");
  const storyboardCompiled = readJson(files.storyboardCompiled, "compiled storyboard");
  const script = readJson(files.scriptPackage, "script package");
  const mediaSelections = readJson(files.mediaSelections, "media selections");
  // Geometry remains a required material dependency because render behavior is geometry-bound, but
  // it is intentionally NOT read to decide ITEMS[].needsPlate: that value is locked editorial data.
  readJson(files.mediaGeometry, "media geometry");
  const transcript = readJson(files.transcript, "canonical transcript");
  const { words: transcriptWords } = loadWords(files.transcript);
  const entities = loadEntities({ root: ROOT, episode, transcript: files.transcript });
  const itemNameAuthority = resolveQualificationItemNameAuthority({ root: ROOT, env: process.env });
  if (itemNameAuthority && itemNameAuthority.canonicalEpisode !== episode) throw new Error("qualification render-input identity does not match the requested canonical episode");
  const corpus = `${JSON.stringify(script)}\n${JSON.stringify(transcript)}`;
  const doc = produceRenderInput({ episode, contract, policy, sources, storyboardFinal, storyboardCompiled, scriptBeats: script.beats, entities, mediaSelections, transcriptWords, corpus, itemNameAuthority });
  const output = path.resolve(ROOT, value("--out", "build/render_input.json"));
  const identity = writeRenderInput(output, doc);
  console.log(`author_render_input: wrote ${path.relative(ROOT, output).replaceAll("\\", "/")} (${identity})`);
} catch (error) {
  console.error(`author_render_input: ${error.message}`);
  process.exit(1);
}
