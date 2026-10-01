import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {deriveVisualRole, reviewRequirementsForBeat, evidenceCardRoleAllowed, buildArchivalWideningRows, assessVisualMix, resolveVisualMixTargets, buildNarrativeVideoTopicPools, rankNarrativeBrollCandidates, prioritizedNarrativeBrollTopicPoolVideos} from "./lib/media_role_policy.mjs";
import {disqualify} from "./lib/candidate_eligibility.mjs";
import {reviewedStillAssetFor, validateReviewedStillAsset} from "./lib/reviewed_still_asset.mjs";
import {beatVisualRole} from "./lib/review.mjs";
import {createEvidenceCardSpec, renderEvidenceCardHtml} from "./lib/evidence_card.mjs";

// These are the live Titanic S06 requests that exposed the role drift in W166.
const blackCanyon = {
  narration: "Moving a river sounds simple on paper. In Black Canyon, it meant carving through solid rock while the Colorado kept flowing.",
  visualIntent: "Illustrate the spoken explanation with a source-identified, geographically accurate view of moving a river sounds simple on paper.",
  anchors: {orgs: [], people: [], places: ["Black Canyon"], dates: [], objects: [], actions: ["water flowing"]},
};
const survival = {
  narration: "And for the thousands who did get hired, the hardest part was not getting the job. It was surviving where the job took them.",
  visualIntent: "Illustrate the spoken explanation with a source-identified, geographically accurate view of and for the thousands who did get hired, the hardest part was not getting the job.",
  anchors: {orgs: [], people: [], places: [], dates: [], objects: [], actions: ["dam workers laboring"]},
};
const tunnels = {
  narration: "There were four diversion tunnels. Each was excavated fifty six feet across, then lined to a fifty foot opening.",
  visualIntent: "Map and section trace four tunnel portals; separate excavation and lined diameters on screen.",
  anchors: {orgs: [], people: [], places: ["Arizona", "Nevada"], dates: ["1932"], objects: ["diversion tunnels"], actions: ["constructing the dam"]},
};
const jobSeekers = {
  narration: "For people seeking work during the Depression, the dam offered a chance at a wage. An August nineteen thirty one photograph shows men looking for work at the site.",
  visualIntent: "NPS job-seeker photograph, employment queue, and sourced hiring record with names and dates.",
  anchors: {orgs: [], people: [], places: [], dates: ["1931"], objects: [], actions: ["dam workers laboring"]},
};

assert.equal(deriveVisualRole(blackCanyon), "narrative-broll", "a geographically accurate river view is a contextual request, not exact-location proof");
assert.equal(deriveVisualRole(survival), "narrative-broll", "hired-worker survival is a mood/process beat even though the dam is mentioned");
assert.equal(deriveVisualRole(tunnels), "designed", "the storyboard explicitly asks for a map and section with measurements");
assert.equal(deriveVisualRole(jobSeekers), "evidence", "the named NPS photograph and dated employment record are identifiable source artifacts");
assert.equal(evidenceCardRoleAllowed(reviewRequirementsForBeat({evidenceSources: [{name: "Hoover Dam report"}]}, survival)), false, "attached source rows do not turn a contextual mood beat into an evidence-card beat");
assert.equal(evidenceCardRoleAllowed(reviewRequirementsForBeat({}, jobSeekers)), true, "a specifically requested archival photo or hiring record may use a sourced evidence card");
assert.equal(beatVisualRole({productionClass: "source-document", evidenceBearing: true, claimIds: ["C1"], visualIntent: "Show construction mood around a dam."}), "narrative-broll", "claim IDs and source-document labels no longer force evidence role");
assert.equal(deriveVisualRole({narration: "Hoover Dam redirected the river.", visualIntent: "Show construction labour and concrete pouring."}), "narrative-broll", "a named structure alone does not make the shot proof");

const videoCandidate = (id, title, duration) => ({
  id, mediaType: "video", provider: "wikimedia", providerId: id, providerAssetId: id,
  sourceUrl: `https://media.example.test/${id}`, recordUrl: `https://archive.example.test/${id}`,
  previewUrl: `https://media.example.test/${id}/preview.jpg`, downloadUrl: `https://media.example.test/${id}/clip.mp4`,
  title, description: "Public domain archival footage", license: "public-domain", duration,
});
const topicStill = {id: "still:hoover", mediaType: "image", provider: "nara", title: "Hoover Dam record", license: "public-domain", previewUrl: "https://archive.example.test/still.jpg", downloadUrl: "https://archive.example.test/still.jpg", width: 1600};
const hooverBeat = {
  visualRole: "narrative-broll", narration: "The Colorado River runs beside Hoover Dam.",
  visualIntent: "Show contextual river movement near Hoover Dam.",
  anchors: {orgs: [], people: [], places: ["Hoover Dam"], dates: [], objects: [], actions: []},
};
const topicBeatIndex = new Map([
  ["source-beat", hooverBeat], ["target-beat-a", hooverBeat], ["target-beat-b", hooverBeat],
  ["designed-beat", {visualIntent: "Map and section trace the tunnel route.", anchors: {places: ["Hoover Dam"]}}],
]);
const sourceVideos = [
  videoCandidate("video:hoover-a", "Hoover Dam river flowing through Black Canyon", 12),
  videoCandidate("video:hoover-b", "Hoover Dam spillway and river", 13),
  videoCandidate("video:hoover-c", "Hoover Dam water flowing below the structure", 10),
  videoCandidate("video:hoover-short", "Hoover Dam river flow", 4),
  videoCandidate("video:unrelated", "Ocean fish moving underwater", 20),
];
const topicItems = {
  "source-allocation": {allocationId: "source-allocation", beatId: "source-beat", mediaType: "video", timelineStartSec: 0, timelineEndSec: 8, candidates: sourceVideos},
  "target-allocation-a": {allocationId: "target-allocation-a", beatId: "target-beat-a", mediaType: "image", timelineStartSec: 0, timelineEndSec: 8, candidates: [topicStill]},
  "held-allocation-b": {allocationId: "held-allocation-b", beatId: "target-beat-b", mediaType: "image", timelineStartSec: 0, timelineEndSec: 8, candidates: []},
  "designed-allocation": {allocationId: "designed-allocation", beatId: "designed-beat", mediaType: "image", timelineStartSec: 0, timelineEndSec: 8, candidates: []},
};
const topicPool = buildNarrativeVideoTopicPools({items: topicItems, beatIndex: topicBeatIndex, maxCandidatesPerAllocation: 3, minimumMatchScore: 25, isEligible: disqualify});
const aliasesA = topicPool.byName["target-allocation-a"].filter(row => row.topicPoolMatch?.poolAlias === true);
const aliasesB = topicPool.byName["held-allocation-b"].filter(row => row.topicPoolMatch?.poolAlias === true);
assert.deepEqual(aliasesA.map(row => row.id), ["video:hoover-a", "video:hoover-b", "video:hoover-c"], "every contextual allocation can draw its top topic-matched clips from the full episode pool");
assert.deepEqual(aliasesB.map(row => row.id), aliasesA.map(row => row.id), "held narrative beats also get reviewed clip candidates before falling back");
assert.equal(topicPool.byName["target-allocation-a"].some(row => row.id === "still:hoover"), true, "existing still alternatives remain available below footage");
assert.equal(topicPool.byName["designed-allocation"].some(row => row.topicPoolMatch), false, "designed-only beats do not receive topic-pool footage aliases");
assert.equal(topicPool.byName["target-allocation-a"].some(row => row.id === "video:hoover-short"), false, "clips shorter than the allocation are excluded before review");
assert.equal(topicPool.stats.narrativeAllocations, 3);
const prioritized = rankNarrativeBrollCandidates([
  topicStill,
  {...aliasesA[2], topicPoolMatch: {...aliasesA[2].topicPoolMatch, rank: 3}},
  {...aliasesA[0], topicPoolMatch: {...aliasesA[0].topicPoolMatch, rank: 1}},
  {...aliasesA[1], topicPoolMatch: {...aliasesA[1].topicPoolMatch, rank: 2}},
], {topVideoCount: 3});
assert.deepEqual(prioritized.slice(0, 3).map(row => row.id), ["video:hoover-a", "video:hoover-b", "video:hoover-c"], "the review activation window leads with the configured top three video candidates");
assert.deepEqual(prioritizedNarrativeBrollTopicPoolVideos([topicStill, ...aliasesA.slice().reverse()], {topVideoCount: 3, targetAllocationId: "target-allocation-a"}).map(row => row.id),
  ["video:hoover-a", "video:hoover-b", "video:hoover-c"], "legacy S13 and S15 share the same current-allocation topic-pool activation order");
assert.equal(prioritized[3].id, "still:hoover", "still review follows the top footage rung");
assert.match(disqualify(topicItems["target-allocation-a"], sourceVideos[0]), /media type video cannot serve/);
const exactPoolBinding = {targetVisualRole: "narrative-broll", targetAllocationId: topicItems["target-allocation-a"].allocationId, targetBeatId: topicItems["target-allocation-a"].beatId};
assert.equal(disqualify(topicItems["target-allocation-a"], {...sourceVideos[0], topicPoolMatch: exactPoolBinding}), null, "cross-type footage is eligible only through its exact contextual allocation binding");
assert.match(disqualify(topicItems["target-allocation-a"], {...sourceVideos[0], topicPoolMatch: {...exactPoolBinding, targetAllocationId: "other-allocation"}}), /media type video cannot serve/);
assert.match(disqualify(topicItems["target-allocation-a"], {...sourceVideos[0], duration: 4, topicPoolMatch: exactPoolBinding}), /cannot cover/);

const previousAlias = {...aliasesA[0], localStrip: "assets/history/_review/strips/hoover-a.jpg", reviewEvidence: {artifactSha256: "a".repeat(64)}};
const resumedTopicPool = buildNarrativeVideoTopicPools({
  items: {...topicItems, "target-allocation-a": {...topicItems["target-allocation-a"], candidates: [topicStill, previousAlias]}},
  beatIndex: topicBeatIndex, maxCandidatesPerAllocation: 3, minimumMatchScore: 25, isEligible: disqualify,
});
const resumedAlias = resumedTopicPool.byName["target-allocation-a"].find(row => row.id === previousAlias.id);
assert.equal(resumedAlias.reviewEvidence.artifactSha256, previousAlias.reviewEvidence.artifactSha256, "same-identity aliases preserve their sealed strip evidence across batch refresh");
assert.equal(resumedAlias.localStrip, previousAlias.localStrip);
const parentBeatPool = buildNarrativeVideoTopicPools({
  items: {
    "source-parent": {allocationId: "source-parent", beatId: "b_hoover123456", mediaType: "video", timelineStartSec: 0, timelineEndSec: 8, candidates: sourceVideos},
    "hook-shot-allocation": {allocationId: "hook-shot-allocation", beatId: "hook_b_hoover123456_shot001", mediaType: "image", timelineStartSec: 0, timelineEndSec: 8, candidates: []},
  },
  beatIndex: new Map([["b_hoover123456", hooverBeat]]), maxCandidatesPerAllocation: 3, minimumMatchScore: 25, isEligible: disqualify,
});
assert.equal(parentBeatPool.roles["hook-shot-allocation"], "narrative-broll", "allocation suffixes resolve to their exact S06 parent beat");
assert.equal(parentBeatPool.byName["hook-shot-allocation"].filter(row => row.topicPoolMatch?.poolAlias).length, 3);

const shortlistRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w170-topic-shortlist-"));
try {
  const manyBeats = new Map([...topicBeatIndex, ["target-beat-c", hooverBeat], ["target-beat-d", hooverBeat]]);
  const manyItems = {...topicItems,
    "target-allocation-c": {allocationId: "target-allocation-c", beatId: "target-beat-c", mediaType: "image", timelineStartSec: 0, timelineEndSec: 8, candidates: []},
    "target-allocation-d": {allocationId: "target-allocation-d", beatId: "target-beat-d", mediaType: "image", timelineStartSec: 0, timelineEndSec: 8, candidates: []},
  };
  const shortlistingPool = buildNarrativeVideoTopicPools({items: manyItems, beatIndex: manyBeats, maxCandidatesPerAllocation: 3, minimumMatchScore: 25, isEligible: disqualify});
  const candidatesFile = path.join(shortlistRoot, "assets/history/_review/candidates.json");
  const policyFile = path.join(shortlistRoot, "build/config/media_review_policy.json");
  fs.mkdirSync(path.dirname(candidatesFile), {recursive: true});
  fs.mkdirSync(path.dirname(policyFile), {recursive: true});
  fs.writeFileSync(candidatesFile, JSON.stringify({batchHash: "fixture-batch", items: Object.fromEntries(Object.entries(manyItems).map(([name, record]) => [name, {...record, visualRole: shortlistingPool.roles[name], candidates: shortlistingPool.byName[name]}]))}));
  fs.writeFileSync(policyFile, JSON.stringify(JSON.parse(fs.readFileSync(path.resolve("build/config/media_review_policy.json"), "utf8"))));
  const shortlister = path.resolve("build/tools/author_stock_shortlist.mjs");
  const shortlisting = spawnSync(process.execPath, [shortlister], {cwd: shortlistRoot, encoding: "utf8", timeout: 10000});
  assert.equal(shortlisting.status, 0, shortlisting.stderr || shortlisting.stdout);
  const shortlist = JSON.parse(fs.readFileSync(path.join(shortlistRoot, "assets/history/_review/shortlist.json"), "utf8"));
  for (const name of ["target-allocation-a", "held-allocation-b", "target-allocation-c", "target-allocation-d"]) {
    assert.deepEqual(shortlist.items[name]?.slice(0, 3), ["video:hoover-a", "video:hoover-b", "video:hoover-c"], `${name} keeps its top three topic clips in the review activation window; available=${JSON.stringify(Object.keys(shortlist.items))}, rows=${JSON.stringify(shortlist.items[name])}, output=${shortlisting.stdout}`);
  }
} finally {
  fs.rmSync(shortlistRoot, {recursive: true, force: true});
}

const soft = reviewRequirementsForBeat({mustAvoid: [
  "a different named entity, event, product, place, or era presented as the one discussed",
  "misleading context that implies a fact, location, date, identity, or action the source does not establish",
  "fabricated, hallucinated, or unreadable text presented as evidence",
]}, blackCanyon);
assert.equal(soft.visualRole, "narrative-broll");
assert(!soft.mustAvoid.some(value => /different named entity|location, date/i.test(value)), "wrong place/era is a soft preference for contextual footage");
assert(soft.mustAvoid.some(value => /fabricated/i.test(value)), "fabricated source details remain a hard exclusion");
assert.equal(soft.softMustAvoid.length, 2, "the old place/location exclusions remain available only for compatibility with stored review evidence");
assert(!soft.mustAvoid.some(value => /lookalike as the exact named/i.test(value)), "context visuals do not inherit a new proof-row requirement for generic lookalikes");
const pinnedEra = reviewRequirementsForBeat({mustAvoid: ["a different named entity, event, product, place, or era presented as the one discussed"]}, {
  narration: "In nineteen thirty one, workers built the dam site camp.",
  visualIntent: "Show period-specific 1931 construction workers and clothing.",
  anchors: {dates: ["1931"], places: [], people: [], orgs: [], objects: [], actions: []},
});
assert(pinnedEra.mustAvoid.some(value => /anachronistic period details/i.test(value)), "a visually pinned period makes obvious modern hi-vis anachronism a hard exclusion");
const spokenPinnedEra = reviewRequirementsForBeat({mustAvoid: ["a different named entity, event, product, place, or era presented as the one discussed"]}, {
  narration: "Workers laboured in nineteen thirty one during the dam construction.",
  visualIntent: "Show period-specific 1931 construction workers and clothing.",
  anchors: {dates: ["1931"], places: [], people: [], orgs: [], objects: [], actions: []},
});
assert(spokenPinnedEra.mustAvoid.some(value => /anachronistic period details/i.test(value)), "spoken-word dates still pin period-specific footage");

const registry = JSON.parse(fs.readFileSync("build/config/provider_registry.json", "utf8"));
const hooverRows = buildArchivalWideningRows({name: "hoover-evidence", record: {mediaType: "image", mustShow: ["Long channel region copy must not become the query."]}, beat: {
  narration: "The Bureau of Reclamation started Hoover Dam construction in 1931.",
  visualIntent: "Show a specific Hoover Dam construction photograph.",
  anchors: {orgs: ["Bureau of Reclamation"], people: [], places: ["Hoover Dam"], dates: ["1931"], objects: [], actions: ["dam construction"]},
}, registry});
assert.deepEqual(hooverRows.map(row => row.provider), ["nara", "loc", "wikimedia", "internet-archive"], "the first evidence widening rung reaches integrated public-domain archives");
assert(hooverRows.every(row => row.query.includes("Hoover Dam") || row.query.includes("Bureau of Reclamation")), "archive queries bind to S06 entities");
assert(hooverRows.every(row => !row.query.includes("Long channel region copy")), "query avoids boilerplate and the long channel region");
assert.equal(buildArchivalWideningRows({name: "lake", record: {mediaType: "image"}, beat: {
  narration: "USGS measured Lake Mead levels.", visualIntent: "Show the Lake Mead level evidence photograph.",
  anchors: {orgs: ["USGS"], people: [], places: ["Lake Mead"], dates: [], objects: ["reservoir"], actions: ["measuring water elevation"]},
}, registry})[0].provider, "usgs");
const archiveNext = buildArchivalWideningRows({name: "hoover-evidence", record: {mediaType: "image"}, beat: {
  narration: "The Bureau of Reclamation started Hoover Dam construction in 1931.", visualIntent: "Show a specific Hoover Dam construction photograph.",
  anchors: {orgs: ["Bureau of Reclamation"], people: [], places: ["Hoover Dam"], dates: ["1931"], objects: [], actions: ["dam construction"]},
}, registry, providerOffset: 4});
assert(archiveNext.some(row => row.provider === "dpla") && archiveNext.some(row => row.provider === "europeana"), "later bounded source rungs wire the other integrated archival providers");

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w168-still-"));
try {
  const preview = path.join(tempRoot, "assets", "reviewed-hoover.jpg");
  fs.mkdirSync(path.dirname(preview), {recursive: true});
  fs.writeFileSync(preview, Buffer.from("reviewed Hoover Dam still"));
  const artifactSha256 = crypto.createHash("sha256").update(fs.readFileSync(preview)).digest("hex");
  const candidatesDoc = {items: {"source-allocation": {beatId: "source-beat", candidates: [{id: "commons:one", mediaType: "image", title: "Hoover Dam construction crew", description: "A public-domain view of the Hoover Dam site.", provider: "wikimedia", recordUrl: "https://commons.wikimedia.org/item", license: "public-domain", localPreview: "assets/reviewed-hoover.jpg", reviewEvidence: {artifactSha256}}]}}};
  const selectionDoc = {items: {}, assignmentState: {provisionalSelections: {}}, candidateVerdicts: {"source-allocation": [{id: "commons:one", scorecard: {semantic: 8}}]}};
  const still = reviewedStillAssetFor({root: tempRoot, name: "design-beat", beat: {narration: "Hoover Dam used river water.", anchors: {places: ["Hoover Dam"]}}, candidatesDoc, selectionDoc});
  assert(still, "a source entity match with independent review and rights is offered as a visual base");
  assert.deepEqual(validateReviewedStillAsset({root: tempRoot, asset: still}), []);
  assert.equal(reviewedStillAssetFor({root: tempRoot, name: "other", beat: {narration: "Black Canyon river flow", anchors: {places: ["Black Canyon"]}}, candidatesDoc, selectionDoc}), null, "a different place cannot borrow the still as an entity match");
  const mutated = {...still, fileSha256: "0".repeat(64)};
  assert(validateReviewedStillAsset({root: tempRoot, asset: mutated}).some(value => /hash/i.test(value)), "photo bases are hash checked before storyboard and render");
} finally {
  fs.rmSync(tempRoot, {recursive: true, force: true});
}
const photoEpisode = `EP${901}`;
const photoCard = createEvidenceCardSpec({episode: photoEpisode, beatId: "beat-photo", allocationId: "allocation-photo", timelineStartSec: 0, timelineEndSec: 5,
  sources: [{id: "source-photo", claimText: "The record reports the construction date.", name: "Construction record", publisher: "National Archives", date: "1931", url: "https://example.test/record"}],
  still: {file: `assets/${photoEpisode}/reviewed.jpg`, fileSha256: "a".repeat(64), rights: {basis: "public-domain", provider: "nara", independentReview: "candidateVerdict"}},
});
const photoCardHtml = renderEvidenceCardHtml(photoCard, {id: "photo-card"});
assert.match(photoCardHtml, /photo-card_still/);
assert.match(photoCardHtml, /object-fit:cover/);
assert.match(photoCardHtml, /photo-tint/);

const mediaPolicy = JSON.parse(fs.readFileSync(new URL("../config/media_review_policy.json", import.meta.url), "utf8"));
const target = resolveVisualMixTargets(mediaPolicy, {format: "Documentary", channel_id: "titanic-works"});
const assessment = assessVisualMix([{visualClass: "footage"}, {visualClass: "designed"}, {visualClass: "held"}], target);
assert.equal(assessment.status, "warning");
assert.equal(assessment.dominantCause, "storyboard design treatments, including cards with a reviewed still");
assert.equal(assessment.targets.minimumRealVisualShare, target.minimumRealVisualShare);
assert.equal(assessment.targets.provenance.minimumRealVisualShare.source, "build/config/media_review_policy.json");
const photoBackedMix = assessVisualMix([{visualClass: "photo-backed-design"}, {visualClass: "footage"}, {visualClass: "held"}], target);
assert.equal(photoBackedMix.counts.stillMotion, 1, "photo-backed cards count toward the real still share");
assert.equal(photoBackedMix.shares.designed, 1 / 3, "photo-backed designs still count as a designed treatment against the design cap");
const queuedMix = assessVisualMix([{visualClass: "queued-for-review"}, {visualClass: "queued-for-terminal-review"}, {visualClass: "blocked"}], target);
assert.equal(queuedMix.counts.held, 0, "continuation states are not mislabeled as terminal held outcomes");
assert.equal(queuedMix.counts.queuedForReview, 1);
assert.equal(queuedMix.counts.queuedForTerminalReview, 1);
assert.equal(queuedMix.counts.blocked, 1, "strict evidence blockers remain visible in the mix accounting");
console.log("test_media_role_policy: live-beat role calibration, soft/hard constraints, archive widening, reviewed still bases, and mix warnings passed");
