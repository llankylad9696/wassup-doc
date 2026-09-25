import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CONTROL_PLANE_ALLOWED_PATHS,
  CONTROL_PLANE_CAPABILITY,
  CONTROL_PLANE_DELEGATION_ID,
  CONTROL_PLANE_FORBIDDEN_ACTIONS,
  CONTROL_PLANE_C1_EVIDENCE_UPDATE_ORDER_ID,
  createAuthorityRecord,
  fileSha256,
  normalizeExtensionPath,
  readControlPlaneState,
  validateAuthorityRecord,
  writeControlPlaneExtensionEvidenceUpdate,
  writeControlPlaneTransaction,
} from "../control_plane_writer.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "astra-c0-fixture-"));
const binding = { repoRoot: root, branch: "codex/astra", revision: "15d3215accd166bdd90a6ceee0d0ecd559f3bd69" };
const resolver = () => binding;
const text = value => JSON.stringify(value, null, 2) + "\n";
const change = (file, content) => ({ path: file, expectedSha256: "ABSENT", content });

try {
  const authority = createAuthorityRecord(binding);
  assert.equal(authority.schemaVersion, 2);
  assert.equal(authority.capabilities[0], CONTROL_PLANE_CAPABILITY);
  assert.equal(authority.delegationId, CONTROL_PLANE_DELEGATION_ID);
  assert.deepEqual(authority.allowedPaths, CONTROL_PLANE_ALLOWED_PATHS);
  assert.deepEqual(authority.forbiddenActions, CONTROL_PLANE_FORBIDDEN_ACTIONS);
  validateAuthorityRecord(authority, { binding });
  assert.throws(() => validateAuthorityRecord({ ...authority, schemaVersion: 1 }, { binding }), /unsupported authority record/);
  assert.throws(() => validateAuthorityRecord({ ...authority, capabilities: ["scope.escalation"] }, { binding }), /unknown or escalated capability/);
  assert.throws(() => validateAuthorityRecord({ ...authority, extra: true }, { binding }), /unknown or missing fields/);

  const result = writeControlPlaneTransaction({
    root,
    expectedBinding: binding,
    bindingResolver: resolver,
    changes: [
      change("build/runtime/build1_authority.json", text(authority)),
      change("AGENTS.md", "C0 fixture governance\n"),
    ],
    episodeStateUnchanged: { status: "verified", aggregateSha256: "fixture-episode-preimage" },
    transactionId: "c0-fixture-transaction",
  });
  assert.equal(result.transaction.status, "committed");
  assert.equal(fs.existsSync(path.join(root, ".codex/worker-checkpoints/C0.pending.json")), false);
  assert.equal(fs.existsSync(path.join(root, ".codex/worker-checkpoints/C0.json")), true);
  const committed = readControlPlaneState(root, { resolveBinding: false });
  assert.equal(committed.proof.transactionId, "c0-fixture-transaction");
  assert.equal(committed.authority.status, "active");
  assert.equal(fileSha256(path.join(root, "AGENTS.md")), result.transaction.changedPaths[1].postSha256);
  const pendingPath = path.join(root, ".codex/worker-checkpoints/C0.pending.json");
  fs.writeFileSync(pendingPath, '{"status":"inconsistent"}\n');
  assert.throws(() => readControlPlaneState(root, { resolveBinding: false }), /pending or inconsistent/);
  fs.rmSync(pendingPath, { force: true });

  const busyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "astra-c0-busy-"));
  try {
    const pending = path.join(busyRoot, ".codex/worker-checkpoints/C0.pending.json");
    fs.mkdirSync(path.dirname(pending), { recursive: true });
    fs.writeFileSync(pending, '{"status":"pending","owner":"other"}\n');
    assert.throws(() => writeControlPlaneTransaction({
      root: busyRoot,
      expectedBinding: { ...binding, repoRoot: busyRoot },
      bindingResolver: () => ({ ...binding, repoRoot: busyRoot }),
      changes: [change("AGENTS.md", "blocked\n")],
    }), /existing C0 pending checkpoint/);
  } finally { fs.rmSync(busyRoot, { recursive: true, force: true }); }

  const mismatchRoot = fs.mkdtempSync(path.join(os.tmpdir(), "astra-c0-mismatch-"));
  try {
    assert.throws(() => writeControlPlaneTransaction({
      root: mismatchRoot,
      expectedBinding: binding,
      bindingResolver: () => ({ ...binding, repoRoot: mismatchRoot }),
      changes: [change("AGENTS.md", "blocked\n")],
    }), /live repository binding/);
  } finally { fs.rmSync(mismatchRoot, { recursive: true, force: true }); }

  // C1 evidence-update contract fixtures.  The pair is intentionally created
  // as an already-committed boundary so the update route cannot silently
  // reuse C1 creation semantics.
  const c1ProofPath = path.join(root, ".codex/proofs/C1.json");
  const c1CheckpointPath = path.join(root, ".codex/checkpoints/C1.json");
  const c1Base = {
    schemaVersion: 1,
    extensionType: "writer-boundary",
    owner: "Luna-xhigh",
    delegationId: CONTROL_PLANE_DELEGATION_ID,
    binding,
    futureSourcePaths: [
      { path: "build/tools/output_budget_integrity.mjs", status: "ABSENT", sha256: "ABSENT" },
      { path: "build/tools/tests/output_budget_integrity.test.mjs", status: "ABSENT", sha256: "ABSENT" },
    ],
    changedPaths: [],
    testsResults: { status: "passed", command: "fixture" },
  };
  const c1Checkpoint = { ...c1Base, recordType: "control-plane-extension-transaction", status: "committed", orderId: "C1-writer-extension-boundary", transactionId: "C1-fixture" };
  const c1Proof = { ...c1Base, proofType: "C1", orderId: "C1-writer-extension-boundary", transactionId: "C1-fixture", checkpointSha256: fileSha256(c1CheckpointPath) };
  fs.mkdirSync(path.dirname(c1ProofPath), { recursive: true });
  fs.mkdirSync(path.dirname(c1CheckpointPath), { recursive: true });
  fs.writeFileSync(c1CheckpointPath, text(c1Checkpoint));
  c1Proof.checkpointSha256 = fileSha256(c1CheckpointPath);
  fs.writeFileSync(c1ProofPath, text(c1Proof));
  const sourcePostimages = {
    "build/tools/output_budget_integrity.mjs": "ABSENT",
    "build/tools/tests/output_budget_integrity.test.mjs": "ABSENT",
  };
  const updateArgs = () => ({
    root,
    expectedBinding: binding,
    bindingResolver: resolver,
    proofPreimageSha256: fileSha256(c1ProofPath),
    checkpointPreimageSha256: fileSha256(c1CheckpointPath),
    outputBudgetPostimages: sourcePostimages,
    testsResults: { status: "passed", command: "node --input-type=module <C1 boundary matrix>", injected: false },
    transactionId: "C1-fixture-update",
  });
  const c0Anchors = [
    fileSha256(path.join(root, ".codex/proofs/C0.json")),
    fileSha256(path.join(root, ".codex/worker-checkpoints/C0.json")),
    fileSha256(path.join(root, "build/runtime/build1_authority.json")),
  ];
  const beforeProof = fileSha256(c1ProofPath);
  const beforeCheckpoint = fileSha256(c1CheckpointPath);
  const updated = writeControlPlaneExtensionEvidenceUpdate(updateArgs());
  assert.equal(updated.proof.evidenceUpdate.orderId, CONTROL_PLANE_C1_EVIDENCE_UPDATE_ORDER_ID);
  assert.equal(updated.proof.evidenceUpdate.status, "pending");
  assert.equal(updated.proof.evidenceUpdate.outputBudgetPostimages["build/tools/output_budget_integrity.mjs"], "ABSENT");
  assert.notEqual(fileSha256(c1ProofPath), beforeProof);
  assert.notEqual(fileSha256(c1CheckpointPath), beforeCheckpoint);
  assert.deepEqual(c0Anchors, [
    fileSha256(path.join(root, ".codex/proofs/C0.json")),
    fileSha256(path.join(root, ".codex/worker-checkpoints/C0.json")),
    fileSha256(path.join(root, "build/runtime/build1_authority.json")),
  ]);

  const unchangedPair = () => [fileSha256(c1ProofPath), fileSha256(c1CheckpointPath)];
  const pairBeforeReject = unchangedPair();
  assert.throws(() => writeControlPlaneExtensionEvidenceUpdate({ ...updateArgs(), proofPreimageSha256: "0".repeat(64) }), /preimage mismatch/);
  assert.throws(() => writeControlPlaneExtensionEvidenceUpdate({ ...updateArgs(), checkpointPreimageSha256: undefined }), /invalid C1 evidence preimage/);
  assert.throws(() => writeControlPlaneExtensionEvidenceUpdate({ ...updateArgs(), orderId: "wrong-order" }), /rejected order/);
  assert.throws(() => writeControlPlaneExtensionEvidenceUpdate({ ...updateArgs(), delegationId: "wrong-delegation" }), /rejected order/);
  assert.throws(() => writeControlPlaneExtensionEvidenceUpdate({ ...updateArgs(), outputBudgetPostimages: { ...sourcePostimages, "alias": "ABSENT" } }), /postimage declaration is not exact/);
  assert.throws(() => writeControlPlaneExtensionEvidenceUpdate({ ...updateArgs(), outputBudgetPostimages: { ...sourcePostimages, "build/tools/output_budget_integrity.mjs": "0".repeat(64) } }), /postimage mismatch/);
  assert.throws(() => normalizeExtensionPath("build\\tools\\output_budget_integrity.mjs"), /literal repository-relative/);
  assert.throws(() => normalizeExtensionPath("build/tools/../output_budget_integrity.mjs"), /literal repository-relative/);
  assert.throws(() => normalizeExtensionPath("build/tools/unknown.mjs"), /outside the C1 extension/);
  assert.deepEqual(unchangedPair(), pairBeforeReject);
  assert.throws(() => writeControlPlaneExtensionEvidenceUpdate({ ...updateArgs(), injectFailure: "staging" }), /injected C1 staging failure/);
  assert.deepEqual(unchangedPair(), pairBeforeReject);
  assert.throws(() => writeControlPlaneExtensionEvidenceUpdate({ ...updateArgs(), injectFailure: "commit-proof" }), /injected C1 commit failure/);
  assert.deepEqual(unchangedPair(), pairBeforeReject);
  const c1ProofBytes = fs.readFileSync(c1ProofPath);
  assert.throws(() => writeControlPlaneExtensionEvidenceUpdate({ ...updateArgs(), injectFailure: "concurrent-preimage" }), /changed concurrently/);
  fs.writeFileSync(c1ProofPath, c1ProofBytes);
  assert.deepEqual(unchangedPair(), pairBeforeReject);
  const c0ProofPath = path.join(root, ".codex/proofs/C0.json");
  const c0ProofBytes = fs.readFileSync(c0ProofPath);
  assert.throws(() => writeControlPlaneExtensionEvidenceUpdate({ ...updateArgs(), injectFailure: "anchor-change" }), /protected C0 or acceptance episode anchor/);
  fs.writeFileSync(c0ProofPath, c0ProofBytes);
  assert.deepEqual(unchangedPair(), pairBeforeReject);
  assert.throws(() => writeControlPlaneExtensionEvidenceUpdate({ ...updateArgs(), injectFailure: "preflight" }), /injected C1 staging failure/);
  assert.deepEqual(unchangedPair(), pairBeforeReject);
  console.log("control-plane writer tests passed");
} finally { fs.rmSync(root, { recursive: true, force: true }); }
