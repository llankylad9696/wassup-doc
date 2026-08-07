#!/usr/bin/env node
// FROZEN SEMANTIC-REVIEW GOLDENS FOR THE FIXTURE EPISODE (2026-08-07).
//
// WHY THIS EXISTS. Every other fixture stage is deterministic and free. The semantic media review is
// neither: it is a real multimodal model call per candidate, which makes the one stage that gates
// every downstream artifact also the one stage nobody wants to run on every regression. Freezing a
// genuine review lets routine EP900 regression run with ZERO remote review calls while still
// exercising the real artifacts the rest of the pipeline consumes.
//
// WHY IT LIVES HERE AND NOT IN build/tools/. This is fixture scaffolding, not a production stage.
// Production episodes must always take the real independent review path; a golden must never become
// a production shortcut. Keeping it out of build/tools/ makes that structurally true -- there is no
// npm stage wrapper, no stage capability, and nothing in the production chain can reach it.
//
// THE IDENTITY PROBLEM THIS SOLVES. A golden bound to the media bytes alone is worthless, because a
// semantic verdict is a function of far more than the pixels: change one mustShow line and the same
// footage should be judged differently. So the frozen artifacts carry a semanticReviewInputHash over
// every input the reviewer ACTUALLY consumes, and reuse is refused the moment any of them moves.
// Fields the reviewer does not read are deliberately excluded -- requiredAction, for instance, never
// reaches the prompt, so folding it in would only make the hash look more thorough than it is.
//
// NO NEW HASHING FRAMEWORK. intentSignature() from lib/media_review_ledger.mjs already binds
// rubricVersion + mediaType + normalized mustShow + normalized mustAvoid, and it is the same
// primitive the live ledger keys verdicts by. This reuses it rather than inventing a parallel notion
// of "the requirements this was judged against" that could drift away from the real one.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { intentSignature } from "../tools/lib/media_review_ledger.mjs";
import { channelFraming } from "../tools/lib/channel_framing.mjs";
import { providerCorpusFingerprint, CORPUS_STATE_UNKNOWN } from "../tools/lib/provider_clients.mjs";
import { FIXTURE_PROVIDER_ID } from "../tools/lib/fixture_episode.mjs";

const ROOT = process.cwd();
const REVIEW_DIR = path.join(ROOT, "assets", "history", "_review");
const GOLDEN_DIR = path.join(ROOT, "build", "fixtures", "goldens");
const SELECTIONS = "selections.json";
const ATTESTATION = "review_attestation.json";

const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

// The reviewer's prompt and scoring behaviour live in these two files. RUBRIC_VERSION is the
// intended signal for a behaviour change and is already inside intentSignature, but it is a manual
// bump -- someone editing the prompt without remembering to bump it would otherwise keep replaying
// goldens judged under the old wording. Hashing the files themselves makes that impossible to
// forget, at the cost of invalidating on cosmetic edits, which for a fixture golden is the right
// trade: a spurious re-review is cheap, a stale golden is not.
function reviewerPromptHash() {
  return sha([
    fs.readFileSync(path.join(ROOT, "build", "tools", "llm_review_media.mjs"), "utf8"),
    fs.readFileSync(path.join(ROOT, "build", "tools", "lib", "review.mjs"), "utf8"),
  ].join("\0"));
}

/** Everything the semantic review actually reads, in a stable order. */
export function semanticReviewInputs(root = ROOT) {
  const sheet = readJson(path.join(REVIEW_DIR, "candidates.json"));
  const selections = readJson(path.join(REVIEW_DIR, SELECTIONS));
  const framing = channelFraming(root);

  const corpusFingerprint = providerCorpusFingerprint(FIXTURE_PROVIDER_ID);
  // FAIL CLOSED, same invariant as the sourcing cache: an unreadable corpus is not evidence that the
  // corpus is unchanged, so it must never be frozen into an identity that later compares equal.
  if (!corpusFingerprint || corpusFingerprint === CORPUS_STATE_UNKNOWN) {
    throw new Error(`golden_review: the fixture corpus could not report its state (${corpusFingerprint || "no fingerprint"}), so no golden identity can be established. Restore the corpus manifest rather than freezing an identity that cannot detect a media change.`);
  }

  const items = Object.keys(selections.items || {}).sort().map((name) => {
    const record = sheet.items?.[name] || {};
    const selection = selections.items[name] || {};
    const reviewed = [selection.selection, ...(selection.rejected || [])].filter(Boolean);
    return {
      name,
      // The requirements the candidate was judged against, via the live ledger primitive.
      intentSignature: intentSignature(record),
      // The one prompt field not covered by intentSignature.
      beatContext: record.intendedUse || record.narrativeContext || "",
      // Content, not ids: an id is only a durable identity if it always denotes the same bytes, and
      // for an enumerable local provider it does not (see lib/media_review_ledger.mjs).
      reviewedMedia: reviewed
        .map((r) => `${r.id || ""}|${r.contentSha256 || r.artifactSha256 || r.verifiedContent?.sha256 || ""}`)
        .sort(),
    };
  });

  return {
    reviewSchemaVersion: selections.schemaVersion ?? null,
    reviewerPromptHash: reviewerPromptHash(),
    corpusFingerprint,
    // The reviewer scores tone and audienceFit against these, so a channel/audience edit is a
    // material change to the judgement even when every requirement string is identical.
    toneDescriptor: framing.toneDescriptor,
    audienceDescriptor: framing.audienceDescriptor,
    items,
  };
}

export const semanticReviewInputHash = (root = ROOT) => sha(JSON.stringify(semanticReviewInputs(root)));

function freeze() {
  fs.mkdirSync(GOLDEN_DIR, { recursive: true });
  const hash = semanticReviewInputHash();
  for (const name of [SELECTIONS, ATTESTATION]) {
    const source = path.join(REVIEW_DIR, name);
    if (!fs.existsSync(source)) throw new Error(`golden_review: ${name} does not exist yet -- run the real review and its verification before freezing.`);
    fs.copyFileSync(source, path.join(GOLDEN_DIR, name));
  }
  // reviewedAt and run ids are OUTPUT metadata and deliberately excluded from the identity: they
  // change on every run and would make every golden permanently unreusable.
  fs.writeFileSync(path.join(GOLDEN_DIR, "golden_identity.json"), `${JSON.stringify({
    semanticReviewInputHash: hash,
    frozenAt: new Date().toISOString(),
    identityIncludes: ["reviewSchemaVersion", "reviewerPromptHash", "corpusFingerprint", "toneDescriptor", "audienceDescriptor", "per-item intentSignature (rubricVersion+mediaType+mustShow+mustAvoid)", "per-item beatContext", "per-item reviewed media content hashes"],
    identityExcludes: ["reviewedAt", "producerRunId", "reviewerRunId", "batchHash", "requiredAction (never reaches the reviewer prompt)"],
  }, null, 2)}\n`);
  console.log(`golden frozen: semanticReviewInputHash=${hash}`);
}

function check({ restore = false } = {}) {
  const identityFile = path.join(GOLDEN_DIR, "golden_identity.json");
  if (!fs.existsSync(identityFile)) throw new Error("golden_review: no frozen golden to check against.");
  const frozen = readJson(identityFile);
  const current = semanticReviewInputHash();
  const match = current === frozen.semanticReviewInputHash;
  console.log(`frozen : ${frozen.semanticReviewInputHash}`);
  console.log(`current: ${current}`);
  console.log(match ? "MATCH -- the frozen review is still valid for these inputs" : "MISMATCH -- a material review input changed; this golden must not be reused");
  if (!match) process.exitCode = 1;
  if (match && restore) {
    for (const name of [SELECTIONS, ATTESTATION]) fs.copyFileSync(path.join(GOLDEN_DIR, name), path.join(REVIEW_DIR, name));
    console.log("restored frozen selections + attestation (0 remote review calls)");
  }
}

const mode = process.argv[2];
if (mode === "--freeze") freeze();
else if (mode === "--check") check();
else if (mode === "--restore") check({ restore: true });
else if (mode === "--hash") console.log(semanticReviewInputHash());
else {
  console.error("usage: golden_review.mjs (--freeze | --check | --restore | --hash)");
  process.exit(2);
}
