import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {semanticPassGraph, assignPartial} from "../build/tools/lib/selection_graph.mjs";

const root = process.cwd();
const read = relative => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const sha256File = relative => crypto.createHash("sha256").update(fs.readFileSync(path.join(root, relative))).digest("hex");
const summaryRel = "build/runtime/maintenance/s15_exact_dispatch_summary.json";
const candidatesRel = "assets/history/_review/candidates.json";
const selectionsRel = "assets/history/_review/selections.json";
const summary = read(summaryRel);
const candidates = read(candidatesRel);
const selections = read(selectionsRel);
const names = Object.keys(candidates.items || {}).sort();
const options = {
  verifierExclusions: selections.verifierExclusions || null,
  defaultReviewContract: selections.reviewContractSha256 || "",
};
const baselineVerdicts = selections.candidateVerdicts || {};
const baselineGraph = semanticPassGraph(baselineVerdicts, names, options);
const baselinePartial = assignPartial(baselineGraph);
const baselineUnresolved = new Set(baselinePartial.unresolved || []);
const missing = (summary.units || []).filter(unit => !unit.evidenceSources?.length && !unit.verifierExcluded);
const imageMissing = missing.filter(unit => unit.capability === "image-semantic");
const temporalMissing = missing.filter(unit => unit.capability === "temporal-video-review");

// This is a read-only counterfactual. Synthetic passes exist only in memory so the priority
// calculation cannot create admissible evidence or mutate selections/provider state.
const imageResults = imageMissing.map(unit => {
  const verdicts = structuredClone(baselineVerdicts);
  for (const allocationId of unit.allocationIds || []) {
    verdicts[allocationId] = [
      ...(verdicts[allocationId] || []),
      {
        id: unit.candidateId,
        contentHash: `sha256:${unit.artifactHash}`,
        weighted: 95,
        passesFloor: true,
        passesTolerance: true,
        scorecard: {semantic: 9},
      },
    ];
  }
  const graph = semanticPassGraph(verdicts, names, options);
  const partial = assignPartial(graph);
  const after = new Set(partial.unresolved || []);
  const delta = baselineUnresolved.size - after.size;
  const onBindingBeat = (unit.allocationIds || []).some(id => baselineUnresolved.has(id));
  return {
    capability: unit.capability,
    candidateId: unit.candidateId,
    artifactHash: unit.artifactHash,
    allocationIds: unit.allocationIds,
    baselineUnresolvedDelta: delta,
    onBaselineUnresolvedBeat: onBindingBeat,
    resultingUnresolvedCount: after.size,
  };
});

const imageP0 = imageResults.filter(row => row.baselineUnresolvedDelta > 0);
const imageP1 = imageResults.filter(row => row.baselineUnresolvedDelta === 0 && row.onBaselineUnresolvedBeat);
const imageP2 = imageResults.filter(row => row.baselineUnresolvedDelta === 0 && !row.onBaselineUnresolvedBeat);
const temporalP0 = temporalMissing.filter(unit => (unit.allocationIds || []).some(id => baselineUnresolved.has(id)));
const temporalP2 = temporalMissing.filter(unit => !temporalP0.includes(unit));

const output = {
  schemaVersion: 1,
  kind: "s15-provider-free-counterfactual-priority",
  status: "sealed-read-only-analysis",
  generatedAt: new Date().toISOString(),
  episode: summary.episode,
  stage: summary.stage,
  batchHash: summary.batchHash,
  recoveryId: summary.recoveryId,
  recoveryToken: summary.recoveryToken,
  frontierDigest: summary.frontierDigest,
  sourceHashes: {
    dispatchSummary: sha256File(summaryRel),
    candidates: sha256File(candidatesRel),
    selections: sha256File(selectionsRel),
  },
  networkOpened: false,
  syntheticVerdictsPersisted: false,
  adaptiveWideningDisabled: true,
  baseline: {
    graphNodes: baselineGraph.length,
    graphEligibleNodes: baselineGraph.filter(row => row.eligible.length > 0).length,
    partialStatus: baselinePartial.status,
    unresolvedCount: baselineUnresolved.size,
    unresolvedAllocations: [...baselineUnresolved].sort(),
  },
  missingUnits: {
    total: missing.length,
    image: imageMissing.length,
    temporal: temporalMissing.length,
  },
  priority: {
    p0: {
      reason: "positive exact-unit counterfactual reduces provider-free partial-assignment residual; temporal units on the unresolved action-window beat are independent P0 work",
      image: imageP0,
      temporal: temporalP0.map(unit => ({capability: unit.capability, candidateId: unit.candidateId, artifactHash: unit.artifactHash, allocationIds: unit.allocationIds})),
    },
    p1: {
      reason: "missing unit is attached to a currently unresolved beat but does not reduce the partial residual in isolation",
      image: imageP1,
      temporal: [],
    },
    p2: {
      reason: "missing unit does not reduce the provider-free partial residual in isolation and is not on the current unresolved beat set",
      image: imageP2,
      temporal: temporalP2.map(unit => ({capability: unit.capability, candidateId: unit.candidateId, artifactHash: unit.artifactHash, allocationIds: unit.allocationIds})),
    },
  },
  dispatchOrder: [
    "image:p0",
    "temporal:p0",
    "image:p1",
    "temporal:p1",
    "image:p2",
    "temporal:p2",
  ],
};

const outputRel = "build/runtime/maintenance/s15_counterfactual_priority.json";
const outputFile = path.join(root, outputRel);
const tempFile = `${outputFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
fs.mkdirSync(path.dirname(outputFile), {recursive: true});
fs.writeFileSync(tempFile, `${JSON.stringify(output, null, 2)}\n`);
fs.renameSync(tempFile, outputFile);
console.log(JSON.stringify({outputFile: outputRel, baseline: output.baseline, missingUnits: output.missingUnits, priorityCounts: {p0Image: imageP0.length, p0Temporal: temporalP0.length, p1Image: imageP1.length, p2Image: imageP2.length, p2Temporal: temporalP2.length}}, null, 2));
