import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {commitPStage, readPArtifact} from "./p_stage_runtime.mjs";
import {createArtifactManifest} from "./artifact_manifest.mjs";
import {validate as validateSchema} from "./schema_check.mjs";
import {renameWithRetry} from "./files.mjs";
import {sha256Hex} from "./stage_input_fingerprint.mjs";
import {createRepairSeams, planOperationTarget, reallocateBeat} from "./p12_repair_seams.mjs";
import {loadTreatmentRegistry} from "./treatment_registry.mjs";
import {createBeatReplacementKit, deriveStageContext, loadReplacementInputs, locateBeatRow} from "./p08_beat_replacement.mjs";
import {recordRepairDecision} from "./channel_media_memory.mjs";
import {readPChapterInputs} from "./p_chapter_inputs.mjs";
import {rebindOverlayResolution} from "../p07_overlay_resolution.mjs";

// W515: production wiring of the W509 repair loop's seams. context.services.p12.targetedRepair = createP12ProductionRepairSeams({context}).
//
// Model. A repair is a new GENERATION of the committed stage outputs, never an edit of one:
//   select    retrieval -> P08 search (frontier + ladder + cached P05 checks + the P08 editorial route) with the failed media excluded;
//             continuity -> next shortlisted candidate picked by the same editorial route;
//   apply     stages the revised allocation (reallocateBeat, schema checked) - nothing is written yet;
//   recompile snapshots the committed receipts, then re-commits P08 (revised allocation + selected assets + census + closure), P09 (unchanged outputs, dependency
//             refreshed), and P10 (production compile via recompileP10ForChapters, W513 enhancement and W510 offsets included) into generation paths;
//   render    P11 for exactly the chapters whose render inputs changed (produceP11 onlyChapterIds), carrying every other chapter row, then re-commits P11 and the
//             videos/<EP>/chapters/render_manifest.json compatibility file;
//   revert    restores the snapshot (receipts, reuse ledger, compat files, treatment usage record) and moves the original chapter folders back.
// Every commit goes through commitPStage with the stage's own post gate, so a repair that would not survive a normal resume is refused when it is made.
// A process killed mid-repair leaves a chain whose first stale stage the supervisor re-runs normally (P08 is rewritten first).

const sha = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const qa = (message, extra = {}) => Object.assign(new Error(message), {code: "QA_BLOCK", ...extra});
const SCHEMA_DIR = new URL("../../schemas/", import.meta.url);
const schemaFor = name => JSON.parse(fs.readFileSync(new URL(`${name}.schema.json`, SCHEMA_DIR), "utf8"));
const REJECT_CODES = new Set(["QA_BLOCK", "COVERAGE_BLOCK", "RIGHTS_BLOCK", "TECHNICAL_REJECT", "RELEVANCE_REJECT", "SCHEMA_MISMATCH"]);
const SNAPSHOT_STAGES = ["P08", "P09", "P10", "P11"];

function contained(root, relative) {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.includes("\0") || relative.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) throw qa(`unsafe project-relative path: ${relative}`);
  const base = path.resolve(root), file = path.resolve(base, relative);
  if (!file.startsWith(`${base}${path.sep}`)) throw qa(`path escapes the project root: ${relative}`);
  return file;
}
const readJsonFile = file => JSON.parse(fs.readFileSync(file, "utf8"));
const fileHash = file => `sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`;
function atomicWrite(file, bytes) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, bytes, {flag: "wx"});
  renameWithRetry(temp, file, {removeSourceOnFailure: true});
}
/** Refuses to delete anything containing a link: a repair only ever removes folders it created inside the project. */
function removeTreeWithoutLinks(root, relative) {
  const target = contained(root, relative);
  if (!fs.existsSync(target)) return false;
  const walk = dir => { for (const entry of fs.readdirSync(dir, {withFileTypes: true})) { const child = path.join(dir, entry.name); if (fs.lstatSync(child).isSymbolicLink()) throw qa(`refusing to delete through a link: ${child}`); if (entry.isDirectory()) walk(child); } };
  if (fs.lstatSync(target).isSymbolicLink()) throw qa(`refusing to delete a link: ${relative}`);
  if (fs.statSync(target).isDirectory()) { walk(target); fs.rmSync(target, {recursive: true, force: true}); } else fs.rmSync(target, {force: true});
  return true;
}

/**
 * Publish one artifact exactly as writePArtifact lays it out (payload bytes, ArtifactManifestV1 beside it) but without the per-role retry work unit, which
 * would hand back the original stage's cached output for a role that is being regenerated. An existing file with other bytes is refused unless the caller
 * names the path as an in-place record (the per-run treatment usage ledger entry), which the snapshot restores on revert.
 */
export function writeGenerationArtifact({context, stageId, role, relativePath, payload, schema, overwrite = false}) {
  const errors = validateSchema(payload, schemaFor(schema));
  if (errors.length) throw qa(`repair artifact ${role} failed ${schema} validation: ${errors.join("; ")}`);
  const version = schema.match(/V(\d+)$/)?.[1];
  if (!version) throw new TypeError(`artifact schema name has no version suffix: ${schema}`);
  const bytes = `${JSON.stringify(payload, null, 2)}\n`, digest = sha256Hex(bytes), file = contained(context.root, relativePath);
  if (fs.existsSync(file) && fileHash(file) !== digest && !overwrite) throw Object.assign(new Error(`STALE_CHECKPOINT: refusing to replace changed output ${relativePath}`), {code: "STALE_CHECKPOINT"});
  if (!fs.existsSync(file) || fileHash(file) !== digest) atomicWrite(file, bytes);
  const manifest = createArtifactManifest({runId: context.runId, artifactType: role, producerVersion: "p-stage-v1", contentHash: digest, payloadSchema: {name: schema, version: `V${version}`}, sourceRefs: [], metadata: {stageId, episodeId: context.episode}});
  const manifestPath = `${relativePath}.manifest.json`, manifestFile = contained(context.root, manifestPath), manifestBytes = `${JSON.stringify(manifest, null, 2)}\n`;
  if (fs.existsSync(manifestFile) && fileHash(manifestFile) !== sha256Hex(manifestBytes) && !overwrite) throw Object.assign(new Error(`STALE_CHECKPOINT: refusing to replace changed manifest ${manifestPath}`), {code: "STALE_CHECKPOINT"});
  if (!fs.existsSync(manifestFile) || fileHash(manifestFile) !== sha256Hex(manifestBytes)) atomicWrite(manifestFile, manifestBytes);
  return {role, path: relativePath, sha256: digest, bytes: Buffer.byteLength(bytes), payloadSchema: schema, manifestPath, manifestHash: fileHash(manifestFile), manifest};
}

const mergeAssets = (...lists) => {
  const byCandidate = new Map();
  for (const asset of lists.flatMap(list => list?.assets || [])) {
    const prior = byCandidate.get(asset.candidateId);
    if (prior && (prior.sourceHash !== asset.sourceHash || prior.rightsReceiptHash !== asset.rightsReceiptHash)) throw qa(`candidate ${asset.candidateId} has conflicting source or rights hashes across the P06 and P08 manifests`);
    if (!prior) byCandidate.set(asset.candidateId, asset);
  }
  return {schemaVersion: "AssetMaterializationManifestV1", assets: [...byCandidate.values()]};
};

export function createP12ProductionRepairSeams({context, deps = {}} = {}) {
  if (!context?.root || !context.episode || !context.runId) throw new TypeError("P12 production repair seams need the active P12 context");
  const root = context.root, episode = context.episode, runId = context.runId;
  const read = deps.readArtifact || readPArtifact;
  const rounds = new Map();
  let ready = null;

  const readStage = (stageId, role, schema) => read({context, stageId, role, schema});
  const receiptRel = stageId => `build/runtime/pipeline/${episode}/receipts/${stageId}.json`;
  const runReceiptRel = stageId => `build/runtime/pipeline/${episode}/runs/${runId}/stages/${stageId}/receipt.json`;
  const usageRel = () => `build/retention/treatment_usage/${context.profile?.channelId}/${episode}/${runId}.json`;
  const snapshotRel = round => `build/runtime/pipeline/${episode}/runs/${runId}/delivery/repair_snapshots/round-${round}`;
  const stashRel = (round, chapterId) => `videos/${episode}/_work/${runId}/p12-repair/round-${round}/${chapterId}`;
  const roundState = round => { if (!rounds.has(round)) rounds.set(round, {round, p08: null, allocation: null, source: null, inventory: null, changes: [], committed: false}); return rounds.get(round); };

  /** Upstream inputs and the replacement kit are built once, lazily: a P12 that never repairs reads and searches nothing. */
  function ensure() {
    if (!ready) {
      const inputs = (deps.loadInputs || loadReplacementInputs)(context, {readArtifact: read});
      ready = {inputs, kit: (deps.createKit || createBeatReplacementKit)({context, inputs, deps: deps.kit || {}})};
    }
    return ready;
  }
  const currentP08 = () => ({allocation: readStage("P08", "allocation", "StoryboardAllocationV1"), overlays: readStage("P08", "overlays", "OverlayResolutionV1"),
    review: readStage("P08", "review", "PIndependentReviewV1"), assets: readStage("P08", "assets", "AssetMaterializationManifestV1")});

  // ---- snapshot / restore ------------------------------------------------------------------------------------------------------------------
  function snapshotFiles() {
    return [...SNAPSHOT_STAGES.flatMap(id => [receiptRel(id), runReceiptRel(id)]), `build/runtime/pipeline/${episode}/reuse_ledger.jsonl`, `videos/${episode}/chapters/render_manifest.json`,
      "build/render_graph.json", "build/asset_closure.json", usageRel(), `${usageRel()}.manifest.json`];
  }
  function takeSnapshot(round) {
    const dir = snapshotRel(round), manifestFile = contained(root, `${dir}/manifest.json`);
    if (fs.existsSync(manifestFile)) return readJsonFile(manifestFile);
    const entries = snapshotFiles().map((relative, index) => {
      const file = contained(root, relative);
      if (!fs.existsSync(file)) return {relative, existed: false};
      const backup = `${dir}/files/${index}.bak`;
      atomicWrite(contained(root, backup), fs.readFileSync(file));
      return {relative, existed: true, backup, sha256: fileHash(file)};
    });
    const manifest = {schemaVersion: "P12RepairSnapshotV1", episode, runId, round, createdAt: new Date().toISOString(), entries, chapters: [], restoredAt: null};
    atomicWrite(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    return manifest;
  }
  const saveSnapshot = (round, manifest) => atomicWrite(contained(root, `${snapshotRel(round)}/manifest.json`), `${JSON.stringify(manifest, null, 2)}\n`);
  function restoreSnapshot(round) {
    const manifestFile = contained(root, `${snapshotRel(round)}/manifest.json`);
    if (!fs.existsSync(manifestFile)) return {restored: false};
    const manifest = readJsonFile(manifestFile);
    if (manifest.restoredAt) return {restored: false, alreadyRestored: true};
    for (const entry of manifest.entries) {
      const file = contained(root, entry.relative);
      if (entry.existed) { const bytes = fs.readFileSync(contained(root, entry.backup)); if (!fs.existsSync(file) || fileHash(file) !== entry.sha256) atomicWrite(file, bytes); }
      else if (fs.existsSync(file)) fs.rmSync(file, {force: true});
    }
    for (const row of manifest.chapters) {
      const live = `videos/${episode}/chapters/${row.chapterId}`;
      if (fs.existsSync(contained(root, row.stash))) { removeTreeWithoutLinks(root, live); fs.mkdirSync(path.dirname(contained(root, live)), {recursive: true}); renameWithRetry(contained(root, row.stash), contained(root, live)); }
    }
    manifest.restoredAt = new Date().toISOString();
    saveSnapshot(round, manifest);
    return {restored: true};
  }
  /** Chapter folders move aside (never copied or deleted) so a revert is a rename and a failed render cannot lose the delivered chapter. */
  function stashChapters(round, chapterIds) {
    const manifest = takeSnapshot(round);
    for (const chapterId of chapterIds) {
      if (manifest.chapters.some(row => row.chapterId === chapterId)) continue;
      const live = contained(root, `videos/${episode}/chapters/${chapterId}`), stash = stashRel(round, chapterId);
      if (!fs.existsSync(live)) throw qa(`chapter folder ${chapterId} is missing, so it cannot be stashed for repair`);
      if (fs.existsSync(contained(root, stash))) throw qa(`repair stash for ${chapterId} already exists`);
      manifest.chapters.push({chapterId, stash}); saveSnapshot(round, manifest);
      fs.mkdirSync(path.dirname(contained(root, stash)), {recursive: true});
      renameWithRetry(live, contained(root, stash));
    }
  }

  // ---- stage commits -----------------------------------------------------------------------------------------------------------------------
  /**
   * Re-commit one stage: `outputs` are new/replaced artifacts (written to generation paths), every other role keeps its committed bytes. `keepStageRun`
   * preserves the original attempt identity for stages whose evidence is bound to it (P08 and P09's audition evidence); the receipt's work unit list is kept.
   */
  async function commitStage({stageId, outputs, keepStageRun}) {
    const receiptFile = contained(root, receiptRel(stageId)), prior = readJsonFile(receiptFile);
    const written = new Map(outputs.map(spec => [spec.role, (deps.writeArtifact || writeGenerationArtifact)({context: {...context, stageId}, stageId, ...spec})]));
    const rows = prior.outputs.map(row => written.get(row.role) || {...row, manifest: readJsonFile(contained(root, row.manifestPath))});
    for (const [role, row] of written) if (!prior.outputs.some(item => item.role === role)) rows.push(row);
    const derived = deriveStageContext(context, stageId, {stageRunId: keepStageRun ? prior.stageRunId : context.stageRunId});
    const receipt = await (deps.commitPStage || commitPStage)({context: derived, outputs: rows, workUnits: []});
    if (Array.isArray(prior.workUnits) && prior.workUnits.length && JSON.stringify(receipt.workUnits) !== JSON.stringify(prior.workUnits)) {
      const patched = {...receipt, workUnits: prior.workUnits};
      for (const relative of [receiptRel(stageId), runReceiptRel(stageId)]) atomicWrite(contained(root, relative), `${JSON.stringify(patched, null, 2)}\n`);
    }
    return receipt;
  }

  async function commitGeneration(rs, chapterIds) {
    const {kit} = ensure(), generation = rs.round;
    // The overlays move with the repaired allocation (same rows and spans), so P10 sees one consistent selection.
    const overlays = rebindOverlayResolution(rs.p08.overlays, {fromAllocation: rs.p08.allocation, toAllocation: rs.allocation});
    const rebuilt = await kit.rebuild({allocation: rs.allocation, overlays, review: rs.p08.review, sourceMaterializations: rs.source});
    const selection = `build/runtime/pipeline/${episode}/runs/${runId}/selection/g${generation}`;
    await commitStage({stageId: "P08", keepStageRun: true, outputs: [
      {role: "allocation", relativePath: `${selection}/allocation.json`, payload: rs.allocation, schema: "StoryboardAllocationV1"},
      {role: "overlays", relativePath: `${selection}/overlays.json`, payload: overlays, schema: "OverlayResolutionV1"},
      {role: "assets", relativePath: `${selection}/assets.json`, payload: rebuilt.manifest, schema: "AssetMaterializationManifestV1"},
      {role: "census", relativePath: `${selection}/census.json`, payload: rebuilt.census, schema: "SelectedMediaCensusV3"},
      {role: "closure", relativePath: `${selection}/closure.json`, payload: rebuilt.closure, schema: "PSelectionClosureV1"}]});
    await commitStage({stageId: "P09", keepStageRun: true, outputs: []});
    const previousIndex = readStage("P10", "chapter-input", "PChapterInputIndexV1");
    const previousChildren = (deps.readChapterInputs || readPChapterInputs)({root, index: previousIndex, context});
    const p10Context = deriveStageContext(context, "P10");
    const recompile = deps.recompileP10 || (async (...args) => (await import("../p10_lock_compile.mjs")).recompileP10ForChapters(...args));
    const produced = await recompile(p10Context, {generation, chapterIds, previousChildren});
    await commitStage({stageId: "P10", keepStageRun: false, outputs: produced.outputs.map(output => ({role: output.role, relativePath: output.relativePath, payload: output.payload, schema: output.schema,
      overwrite: output.relativePath === usageRel()}))});
    rs.changedChapters = produced.changedChapterIds;
    // Compatibility copies the delivery gate reads. They are refreshed only when a first pass already published them.
    if (fs.existsSync(contained(root, "build/render_graph.json"))) {
      const graph = readStage("P10", "graph", "RenderGraphV2"), closure = readStage("P10", "closure", "AssetClosureV1");
      await (deps.writeRenderInput || (async args => (await import("../p10_lock_compile.mjs")).writeRenderInputAtomic(args)))({root, renderGraph: graph, assetClosure: closure});
    }
  }

  // ---- seams -------------------------------------------------------------------------------------------------------------------------------
  const retrieval = args => ensure().kit.selectRetrieval({...args, allocation: (rounds.get(args.round)?.allocation) || currentP08().allocation});
  const continuity = args => ensure().kit.selectContinuity({...args, allocation: (rounds.get(args.round)?.allocation) || currentP08().allocation});

  /** The round's working copy of the committed P08 state, taken once on the first change of the round. */
  function openRound(round) {
    const {kit, inputs} = ensure(), rs = roundState(round);
    if (!rs.p08) { rs.p08 = currentP08(); rs.allocation = rs.p08.allocation; rs.source = mergeAssets(inputs.sourceMaterializations, rs.p08.assets); rs.inventory = inputs.inventorySummary; }
    return {kit, inputs, rs};
  }

  // ---- W519 retime / reframe: the beat keeps its media, only its treatment changes ------------------------------------------------------------
  /** Resolves one operation to its treatment swap on the beat as it stands in this round (same planner for select and for the apply-time re-check). */
  function planOperation({defect, operation, round, history = null, onlyTreatmentId = null}) {
    const rs = rounds.get(round), view = rs?.p08 ? {allocation: rs.allocation, assets: rs.p08.assets} : (committed => ({allocation: committed.allocation, assets: committed.assets}))(currentP08());
    const row = locateBeatRow({allocation: view.allocation, beatId: defect.beatId, currentCandidateIds: defect.currentCandidateIds, timestamp: defect.timestamp});
    let registry;
    try { registry = (deps.loadRegistry || loadTreatmentRegistry)(root); }
    catch (error) { return {row, plan: {reason: `the treatment registry could not be read: ${String(error.message).slice(0, 160)}`}}; }
    const asset = (view.assets?.assets || []).find(item => item.candidateId === row.candidateId);
    return {row, plan: planOperationTarget({operation, row, mediaKind: asset?.kind, registry, triedTreatments: history?.treatments?.[defect.beatId] || [], onlyTreatmentId})};
  }
  const operationTarget = ({defect, operation, round, history}) => planOperation({defect, operation, round, history}).plan;

  function applyOperation({defect, choice, round}) {
    const {rs} = openRound(round), wanted = choice.parameters?.treatmentId;
    const {row, plan} = planOperation({defect, operation: choice.operation, round, onlyTreatmentId: wanted});
    if (!wanted || plan.treatmentId !== wanted || plan.fromTreatmentId !== choice.parameters.fromTreatmentId) throw qa(`${choice.operation} of ${defect.beatId} to ${wanted} is no longer eligible: ${plan.reason || "the beat's treatment changed"}`);
    const edit = reallocateBeat({allocation: rs.allocation, beatId: row.beatId, fromCandidateId: row.candidateId, candidateId: row.candidateId, treatmentId: plan.treatmentId,
      rationale: `P12 targeted repair (${defect.cause}, ${defect.severity}): ${choice.operation} ${plan.fromTreatmentId} -> ${plan.treatmentId} (${plan.basis}); ${defect.problem}`.slice(0, 480),
      opusDecisionReceipt: row.opusDecisionReceipt, fallbackChain: plan.fallbackChain, parameterOptions: []});
    rs.allocation = edit.allocation;
    rs.changes.push({defect, choice, undo: edit.undo});
    // No `media` here: an operation changes no media identity, so settle() writes no media-memory rows for it.
    return {undoToken: `p12r${round}:${defect.beatId}:${edit.beforeHash.slice(0, 12)}`, beforeHash: edit.beforeHash, afterHash: edit.afterHash};
  }

  async function applyChange({defect, choice, round}) {
    if (choice?.operation) return applyOperation({defect, choice, round});
    const {kit, inputs, rs} = openRound(round);
    const prepared = await kit.prepare({choice, defect, allocation: rs.allocation, sourceMaterializations: rs.source, inventorySummary: rs.inventory});
    rs.allocation = prepared.allocation; rs.source = prepared.sourceMaterializations; rs.inventory = prepared.inventorySummary;
    const previousAsset = (rs.p08.assets.assets || []).find(asset => asset.candidateId === prepared.previous.candidateId) || null;
    const previousCandidate = (inputs.candidates || []).find(item => item.candidateId === prepared.previous.candidateId) || null;
    const subject = (inputs.opportunities || []).find(item => (rs.allocation.beats.find(beat => beat.beatId === defect.beatId)?.opportunityIds || []).includes(item.opportunityId))?.visualPlan;
    const media = {subject: subject?.subject || subject?.idealShot || null,
      previous: {candidateId: prepared.previous.candidateId, providerId: previousAsset?.recipe?.providerId || previousCandidate?.providerId || null, contentHash: previousAsset?.sourceHash || previousCandidate?.contentHash || null},
      next: {candidateId: prepared.next.candidateId, providerId: prepared.candidate?.providerId || prepared.asset?.recipe?.providerId || null, contentHash: prepared.asset.sourceHash}};
    rs.changes.push({defect, choice, undo: prepared.undo});
    return {undoToken: `p12r${round}:${defect.beatId}:${prepared.beforeHash.slice(0, 12)}`, beforeHash: prepared.beforeHash, afterHash: prepared.afterHash, media};
  }

  async function restoreChange() { /* the snapshot restores the committed state atomically in restoreAll; staged edits die with the round state */ }

  async function recompile({chapters, round}) {
    const rs = roundState(round);
    if (!rs.p08 || rs.committed) return;
    takeSnapshot(round);
    await commitGeneration(rs, chapters);
    rs.committed = true;
  }

  async function renderChapters({chapters, round}) {
    const rs = roundState(round), toRender = rs.changedChapters?.length ? rs.changedChapters : chapters;
    stashChapters(round, toRender);
    const p11Context = deriveStageContext(context, "P11");
    const produceP11 = deps.produceP11 || (async (...args) => (await import("../p11_render_chapters.mjs")).produceP11(...args));
    const produced = await produceP11(p11Context, {generation: round, onlyChapterIds: toRender});
    await commitStage({stageId: "P11", keepStageRun: false, outputs: produced.outputs.map(output => ({role: output.role, relativePath: output.relativePath, payload: output.payload, schema: output.schema}))});
    return {chapters: [...chapters].sort(), reused: []};
  }

  async function restoreAll({round}) {
    rounds.delete(round);
    return restoreSnapshot(round);
  }

  // ---- channel learning memory -------------------------------------------------------------------------------------------------------------
  /** One ACCEPT/REJECT row per media identity involved in a settled round (W511). Failures are recorded in the ledger by the loop, never thrown. */
  async function settle({record, status}) {
    const write = deps.recordRepairDecision || recordRepairDecision, rows = [];
    for (const decision of record.decisions || []) {
      const media = decision.applied?.media;
      if (!media?.next?.candidateId) continue;
      const repairId = `${runId}:round-${record.round}:${decision.defectId}`, base = {root, episodeId: episode, runId, contentClass: "visual", subject: media.subject, repairId};
      const entry = (side, verdict, reason) => { if (side?.providerId && /^[a-f0-9]{64}$/.test(side.contentHash || "")) rows.push({...base, providerId: side.providerId, itemId: side.candidateId, contentHash: side.contentHash, verdict, reason}); };
      const problem = String(decision.defect?.problem || "critic defect").slice(0, 200);
      if (status === "ACCEPTED") { entry(media.next, "ACCEPT", `P12 repair of ${decision.cause} defect accepted: the re-run watch-through improved`); entry(media.previous, "REJECT", `P12 critic defect (${decision.cause}): ${problem}`); }
      else if (status === "REVERTED") entry(media.next, "REJECT", `P12 repair of ${decision.cause} defect did not improve the watch-through score`);
      else if (status === "REVERTED_ERROR" && REJECT_CODES.has(record.error?.code)) entry(media.next, "REJECT", `P12 repair candidate failed ${record.error.code}: ${String(record.error.message || "").slice(0, 160)}`);
    }
    let appended = 0;
    for (const row of rows) appended += write(row);
    return {status: "RECORDED", decisions: rows.length, appended};
  }

  const seams = createRepairSeams({retrieval, continuity, applyChange, restoreChange, recompile, renderChapters, restoreAll, supportsOperations: true, operationTarget});
  return Object.freeze({...seams, settle, maxRounds: deps.maxRounds});
}
