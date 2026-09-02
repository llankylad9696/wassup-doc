import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveQualificationPreflightContext } from "./build1_qualification_campaign.mjs";
import { isSyntheticArtifact, stampSynthetic } from "./lib/fixture_episode.mjs";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const inputIndex = args.indexOf("--input");
const inputFile = path.resolve(ROOT, inputIndex >= 0 ? args[inputIndex + 1] || "" : "");
if (inputIndex < 0 || !fs.existsSync(inputFile)) throw new Error("Build-1 fixture research requires --input research/EP###/grocery_queries.json");
const context = resolveQualificationPreflightContext({root: ROOT, env: process.env});
const input = JSON.parse(fs.readFileSync(inputFile, "utf8"));
if (!isSyntheticArtifact(input) || input.syntheticEpisode !== context.canonicalEpisode || input.episode !== context.canonicalEpisode || !Array.isArray(input.items) || !input.items.length) {
  throw new Error("Build-1 fixture research input is not the exact synthetic campaign query package");
}
const manifestFile = path.join(ROOT, "build", "fixtures", `${context.canonicalEpisode}_manifest.json`);
const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
if (!isSyntheticArtifact(manifest) || manifest.syntheticEpisode !== context.canonicalEpisode) throw new Error("Build-1 fixture research manifest identity mismatch");
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const output = stampSynthetic({
  schemaVersion: 1,
  episode: context.canonicalEpisode,
  generatedAt: new Date(0).toISOString(),
  inputFile: path.relative(ROOT, inputFile).replaceAll("\\", "/"),
  inputSha256: sha256(inputFile),
  fixtureManifest: path.relative(ROOT, manifestFile).replaceAll("\\", "/"),
  fixtureManifestSha256: sha256(manifestFile),
  mode: "synthetic-fixture-research-handoff",
  evidenceAuthority: "synthetic-fixture-scenario-only",
  requiresLiveWebResearch: false,
  disclaimer: "Hermetic Build-1 qualification handoff only. This is not real-world research evidence and cannot authorize production claims.",
  results: input.items.map(item => ({
    item,
    evidence: [{
      id: `fixture-${item.id}`,
      authority: "synthetic-fixture-scenario-only",
      locator: `fixture://build1-qualification/${context.canonicalEpisode.toLowerCase()}/${encodeURIComponent(item.id)}`,
      note: "The qualification narrative is synthetic; this record proves only deterministic S06 handoff identity.",
    }],
    status: "synthetic-fixture-bound",
  })),
}, {
  episode: context.canonicalEpisode,
  generator: "research_evidence_build1_fixture.mjs",
  note: "canonical S06 package route exercised without network or fabricated real-world authority",
});
const destination = path.join(ROOT, "research", context.canonicalEpisode, "grocery_evidence.json");
fs.mkdirSync(path.dirname(destination), {recursive: true});
const temp = `${destination}.${process.pid}.tmp`;
fs.writeFileSync(temp, `${JSON.stringify(output, null, 2)}\n`);
fs.renameSync(temp, destination);
console.log(`BUILD-1 QUALIFICATION FIXTURE RESEARCH READY: ${path.relative(ROOT, destination)}`);
