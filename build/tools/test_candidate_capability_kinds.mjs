import test from "node:test";
import assert from "node:assert/strict";
import {capabilityStatus} from "./lib/candidate_checks.mjs";

const snapshot = {schemaVersion: "CapabilitySnapshotV1", registryHash: "a".repeat(64), treatments: [
  {id: "still-motion", status: "qualified", requiredDataKinds: []},
  {id: "stat-callout", status: "qualified", requiredDataKinds: ["numeric-fact"]},
  {id: "callout", status: "blocked", requiredDataKinds: []},
]};

test("a factual beat's available data does not disqualify a treatment that needs none", () => {
  assert.equal(capabilityStatus(snapshot, ["still-motion"], ["source-claim"]).status, "PASS");
});

test("a treatment's required data kinds must be available on the requirement", () => {
  assert.equal(capabilityStatus(snapshot, ["stat-callout"], ["source-claim"]).status, "REJECT");
  assert.equal(capabilityStatus(snapshot, ["stat-callout"], ["source-claim", "numeric-fact"]).status, "PASS");
  assert.equal(capabilityStatus(snapshot, ["callout"], []).status, "REJECT");
});

test("candidate checks supply the media-candidate data kind", async () => {
  const source = (await import("node:fs")).readFileSync(new URL("./lib/candidate_checks.mjs", import.meta.url), "utf8");
  assert.ok(source.includes('capabilityStatus(capabilitySnapshot, treatmentIds, [...new Set([...requiredDataKinds, "media-candidate"])])'));
});
