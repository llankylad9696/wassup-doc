// W629 Acceptance 3: 3 live reviewer votes on one treatment's frames, then a second run with the same render identity must be a cache hit.
import path from "node:path"; import {pathToFileURL} from "node:url";
const [wt, mainRoot, snapDir] = process.argv.slice(2);
const imp = rel => import(pathToFileURL(path.join(wt, rel)).href);
const {loadEnv} = await imp("build/tools/lib/env.mjs");
for (const [k, v] of Object.entries(loadEnv(mainRoot))) if (process.env[k] === undefined && /^GEMINI_/.test(k)) process.env[k] = v;
const {FIXTURE_RANGE_LABEL} = await imp("build/tools/lib/fixture_episode.mjs");
const {reviewTreatmentFrames, buildTreatmentRenderIdentity} = await imp("build/tools/lib/treatment_qa_review.mjs");
const episode = FIXTURE_RANGE_LABEL.split("-").at(-1);
const profile = {checks: ["An orange square moves steadily from left to right across the frames.", "The heading text GOOD MOVE is complete and legible.", "Exactly one RECONSTRUCTION label is visible in the lower left."], completenessFrame: "final", legibilityFrames: ["final"]};
const frames = [["10%", "frame-01-at-1.0s.png", 1], ["50%", "frame-02-at-3.0s.png", 3], ["90%", "frame-04-at-6.0s.png", 6]].map(([label, f, t]) => ({label, file: path.join(snapDir, f), timeSec: t}));
const renderIdentity = buildTreatmentRenderIdentity({root: wt, rendererSourceSha256: "d".repeat(64), params: {live: "w629-acceptance-3"}, fixturePayload: {composition: "good"}, sampleTimesSec: [1, 3, 6], hyperframesVersion: "0.8.67", engineTreeSha256: "e".repeat(64)});
const args = {root: wt, episode, treatmentId: "w629-live-good", qaProfile: "w629-live", profile, frames, deterministicSummary: "PASS: deterministic gate found no errors.", renderIdentity};
const t0 = Date.now(); const first = await reviewTreatmentFrames(args); const t1 = Date.now(); const second = await reviewTreatmentFrames(args); const t2 = Date.now();
const brief = r => ({verdict: r.verdict, outcome: r.outcome, cacheHit: r.cacheHit, errorClass: r.errorClass, reason: r.reason, unanimous: r.unanimous, votes: (r.votes || []).map(v => ({verdict: v.verdict, model: v.model, valid: v.valid, errorClass: v.errorClass})), usage: r.usage, reviewInputSha256: r.reviewInputSha256});
console.log(JSON.stringify({firstMs: t1 - t0, secondMs: t2 - t1, first: brief(first), second: brief(second)}, null, 1));
