export function validateMockEnvelope(mock, label) {
  if (mock?.schemaVersion !== 1 || mock?.status !== "succeeded" || !mock.provider || !mock.model || !mock.requestId) {
    throw new Error(`${label} mock must carry schemaVersion, success status, provider, model and requestId`);
  }
  return mock;
}

export function mockTranscript(fixture, base) {
  let cursor = 0;
  const segments = fixture.beats.map((beat, index) => {
    const startMs = cursor;
    const durationMs = Math.round(beat.approxDurationSec * 1000);
    cursor += durationMs;
    const endMs = index === fixture.beats.length - 1 ? fixture.durationMs : cursor;
    return { startMs, endMs, text: beat.narration };
  });
  segments.at(-1).endMs = fixture.durationMs;
  return validateMockEnvelope({
    schemaVersion: 1,
    status: "succeeded",
    provider: "assemblyai-fixture",
    model: "assemblyai-fixture-v1",
    requestId: `${base.runIdentity}-transcript-request`,
    transcript: { language: "en-GB", segments },
  }, "AssemblyAI");
}

export function mockSourceBatch(fixture, items, base) {
  return validateMockEnvelope({
    schemaVersion: 1,
    status: "succeeded",
    provider: "offline-sourcing-fixture",
    model: "fixture-media-catalog-v1",
    requestId: `${base.runIdentity}-sourcing-request`,
    results: items.map((item, index) => {
      const allocationId = item.id ?? item.allocationId;
      return {
        candidateId: `${fixture.kind}-candidate-${String(index + 1).padStart(4, "0")}`,
        sha256: createHash("sha256").update(`${fixture.kind}:media:${allocationId}:${index}`).digest("hex"),
        allocationIds: [allocationId],
        mediaType: item.mediaType ?? "image",
        rights: { basis: "public-domain", license: "CC0 fixture record", rightsStatus: "approved", recordUrl: `https://example.test/${fixture.kind}/${index + 1}` },
        provenance: { provider: "offline-sourcing-fixture", model: "fixture-media-catalog-v1", requestId: `${base.runIdentity}-sourcing-request` },
        status: "available",
      };
    }),
  }, "sourcing");
}

export function mockCreativeIntent(fixture, base) {
  return validateMockEnvelope({
    schemaVersion: 1,
    status: "succeeded",
    provider: "creative-author-fixture",
    model: "creative-json-fixture-v1",
    requestId: `${base.runIdentity}-creative-intent-request`,
    episode: fixture.episode ?? "EP900",
    beats: fixture.beats.map((beat) => ({
      scriptBeatId: beat.id,
      visualIntent: `Show ${(beat.visualAnchors ?? [beat.id])[0]} in the context of ${(beat.queryFamilies ?? ["supplied source context"])[0]}.`,
      mustShow: [(beat.visualAnchors ?? [beat.id])[0]],
      mustAvoid: ["Unverified details outside the supplied context"],
      evidenceIntent: "Keep each factual visual tied to the supplied evidence record.",
      rationale: `This view makes ${beat.id} legible without adding claims.`,
    })),
  }, "creative author");
}

export function mockMediaReview(base, assignments) {
  return validateMockEnvelope({
    schemaVersion: 1,
    status: "succeeded",
    provider: "gemini-fixture",
    model: "gemini-review-fixture-v1",
    requestId: `${base.runIdentity}-media-review-request`,
    decisions: assignments.map((assignment) => ({ assignmentIdentity: assignment.assignmentIdentity, decision: "final", candidateSha256: assignment.sha256 })),
  }, "Gemini media review");
}

export function mockStoryboardAuthor(base, scenes) {
  return validateMockEnvelope({
    schemaVersion: 1,
    status: "succeeded",
    provider: "creative-author-fixture",
    model: "creative-json-fixture-v1",
    requestId: `${base.runIdentity}-storyboard-request`,
    revisionId: "fixture-revision-1",
    scenes,
  }, "storyboard author");
}

export function mockStoryboardReview(base) {
  return validateMockEnvelope({
    schemaVersion: 1,
    status: "succeeded",
    provider: "gemini-fixture",
    model: "gemini-review-fixture-v1",
    requestId: `${base.runIdentity}-storyboard-review-request`,
    reviewerId: "gemini-storyboard-fixture",
    clean: true,
    findings: [],
  }, "Gemini storyboard review");
}

export function mockFrameReview(base, renderedChapters) {
  return validateMockEnvelope({
    schemaVersion: 1,
    status: "succeeded",
    provider: "gemini-fixture",
    model: "gemini-frame-review-fixture-v1",
    requestId: `${base.runIdentity}-frame-review-request`,
    reviews: renderedChapters.map((chapter) => ({
      chapterId: chapter.chapterId,
      renderHash: chapter.renderHash,
      reviewerId: "gemini-frame-review-fixture",
      decision: "pass",
      frameChecks: chapter.frames.map((frame) => frame.frameIndex),
      findings: [],
    })),
  }, "Gemini frame review");
}

import { createHash } from "node:crypto";
