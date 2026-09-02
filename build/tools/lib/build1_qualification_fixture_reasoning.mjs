import fs from "node:fs";
import path from "node:path";
import { resolveQualificationPreflightContext } from "../build1_qualification_campaign.mjs";
import { isSyntheticArtifact, stampSynthetic } from "./fixture_episode.mjs";

const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const norm = value => String(value || "").replaceAll("\\", "/");

export function build1QualificationContextForTask({ root = process.cwd(), env = process.env, task } = {}) {
  const anyIdentity = [
    env.BUILD1_QUALIFICATION_CAMPAIGN_ID,
    env.BUILD1_QUALIFICATION_EPISODE_ID,
    env.BUILD1_QUALIFICATION_CANONICAL_EPISODE,
  ].some(value => String(value || "").trim());
  if (!anyIdentity) return null;
  const context = resolveQualificationPreflightContext({ root, env });
  if (!context) return null;
  if (!task || task.episode !== context.canonicalEpisode || task.stage !== "S06") {
    throw new Error("Build-1 qualification reasoning task is outside the exact S06 fixture identity");
  }
  return context;
}

function fixtureBeats(root, episode) {
  const file = path.join(root, "scripts", episode, "beats.json");
  const doc = readJson(file);
  if (!isSyntheticArtifact(doc) || doc.syntheticEpisode !== episode || !Array.isArray(doc.beats) || !doc.beats.length) {
    throw new Error("Build-1 qualification S06 requires the exact synthetic fixture beat package");
  }
  return doc;
}

function queryProposal({ root, task }) {
  const beats = fixtureBeats(root, task.episode).beats;
  const doc = stampSynthetic({
    schemaVersion: 1,
    episode: task.episode,
    items: beats.map((beat, index) => ({
      id: beat.id,
      entity: "Build-1 qualification fixture",
      subject: String(beat.visualAnchors?.[0] || beat.narration || `fixture beat ${index + 1}`),
      query: String(beat.queryFamilies?.[0] || beat.visualAnchors?.[0] || beat.narration),
      evidenceIntent: "Exercise the canonical S06 research handoff for a synthetic qualification narrative; no real-world factual authority is claimed.",
      preferredSourceTypes: ["synthetic-fixture-scenario"],
      sourceUrls: [],
    })),
  }, {
    episode: task.episode,
    generator: "build1_qualification_fixture_reasoning.mjs",
    note: "deterministic S06 query package for the hermetic Build-1 qualification route; not real research evidence",
  });
  return [{ path: task.allowedArtifacts[0], content: `${JSON.stringify(doc, null, 2)}\n` }];
}

function scriptEvidenceProposal({ root, task }) {
  const original = fixtureBeats(root, task.episode);
  const sources = original.beats.map(beat => ({
    id: `fixture-${beat.id}`,
    url: `fixture://build1-qualification/${task.episode.toLowerCase()}/${encodeURIComponent(beat.id)}`,
    title: `Synthetic qualification scenario evidence for ${beat.id}`,
    accessedAt: new Date(0).toISOString(),
    evidenceAuthority: "synthetic-fixture-scenario-only",
    supports: [beat.id],
  }));
  const beats = stampSynthetic({
    ...original,
    beats: original.beats.map(beat => ({ ...beat, sourceIds: [`fixture-${beat.id}`] })),
  }, {
    episode: task.episode,
    generator: "build1_qualification_fixture_reasoning.mjs",
    note: "fixture-authored S06 beat package; source ids point only to synthetic scenario evidence",
  });
  const sourcesDoc = stampSynthetic({ schemaVersion: 1, episode: task.episode, sources }, {
    episode: task.episode,
    generator: "build1_qualification_fixture_reasoning.mjs",
    note: "synthetic scenario evidence only; fixture:// records are never real-world citations",
  });
  const pronunciations = stampSynthetic({ schemaVersion: 1, episode: task.episode, entries: [] }, {
    episode: task.episode,
    generator: "build1_qualification_fixture_reasoning.mjs",
    note: "deterministic empty pronunciation set for the synthetic qualification narration",
  });
  const docs = new Map([
    [`scripts/${task.episode}/beats.json`, beats],
    [`scripts/${task.episode}/sources.json`, sourcesDoc],
    [`scripts/${task.episode}/pronunciations.json`, pronunciations],
  ]);
  return task.allowedArtifacts.map(rel => {
    const normalized = norm(rel);
    const doc = docs.get(normalized);
    if (!doc) throw new Error(`Build-1 qualification S06 requested undeclared fixture artifact ${normalized}`);
    return { path: normalized, content: `${JSON.stringify(doc, null, 2)}\n` };
  });
}

export function build1QualificationFixtureReasoningResult({ root = process.cwd(), env = process.env, task } = {}) {
  const context = build1QualificationContextForTask({ root, env, task });
  if (!context) return null;
  let artifacts;
  if (task.workflowStep === "author-grocery-research-queries") artifacts = queryProposal({ root, task });
  else if (task.workflowStep === "author-script-evidence") artifacts = scriptEvidenceProposal({ root, task });
  else return null;
  return {
    ok: true,
    classification: null,
    runId: task.runId,
    launcher: "build1-qualification-fixture",
    model: "deterministic-synthetic-fixture",
    selectedModels: ["deterministic-synthetic-fixture"],
    proposal: {
      runId: task.runId,
      episode: task.episode,
      stage: task.stage,
      workflowStep: task.workflowStep,
      inputEvidence: task.inputEvidence || [],
      artifacts,
    },
    infrastructureWrites: [],
  };
}

export function isAuthorizedBuild1QualificationSyntheticSources({ root = process.cwd(), env = process.env, episode, sources } = {}) {
  try {
    const context = resolveQualificationPreflightContext({ root, env });
    return context?.canonicalEpisode === episode && isSyntheticArtifact(sources) && sources.syntheticEpisode === episode &&
      Array.isArray(sources.sources) && sources.sources.length > 0 && sources.sources.every(source =>
        source?.evidenceAuthority === "synthetic-fixture-scenario-only" &&
        String(source?.url || "").startsWith(`fixture://build1-qualification/${episode.toLowerCase()}/`));
  } catch {
    return false;
  }
}
