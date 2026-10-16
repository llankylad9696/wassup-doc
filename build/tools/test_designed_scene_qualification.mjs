import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ownedTmp = fs.mkdtempSync(path.join(os.tmpdir(), "w364-designed-scene-test-"));
const previousTmp = {TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP};
process.env.TMPDIR = ownedTmp;
process.env.TMP = ownedTmp;
process.env.TEMP = ownedTmp;

const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const hashObject = value => digest(Buffer.from(canonical(value), "utf8"));
function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}
function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), {recursive: true});
  fs.copyFileSync(from, to);
}

try {
  const renderer = await import("../treatments/designed-scene.mjs");
  const {loadTreatmentRenderer, loadTreatmentRegistry, renderTreatmentFragment, validateTreatmentRegistry} = await import("./lib/treatment_registry.mjs");
  const {buildCapabilitySnapshot, computeRegistryHash, validateCapabilitySnapshot} = await import("./lib/capability_registry.mjs");
  const {loadTreatmentQualifications, qualificationInputsHash} = await import("./lib/qualification_identity.mjs");
  const {buildTreatmentQualificationPublication} = await import("./publish_treatment_qualification.mjs");
  const {CATALOG_TREATMENT_IDS} = await import("../treatments/catalog_adopted.mjs");
  const registry = loadTreatmentRegistry(root);
  const treatment = registry.treatments.find(row => row.id === "designed-scene");
  const lifecycleSnapshot = buildCapabilitySnapshot({registry, qualifications: [], engineCommit: "a".repeat(40), profileId: "fixture-profile", qualificationInputsHash: (await import("./lib/qualification_identity.mjs")).qualificationInputsHash(root)});
  const designedSnapshotRow = lifecycleSnapshot.treatments.find(row => row.id === "designed-scene");
  assert.equal(designedSnapshotRow.status, "blocked");
  assert.deepEqual(designedSnapshotRow.qualificationRefs, [...treatment.qualificationRefs].sort());
  assert.equal(treatment.renderer.kind, "subcomposition");
  assert.equal(treatment.renderer.module, "build/treatments/designed-scene.mjs");
  assert.deepEqual(validateTreatmentRegistry(registry), []);
  const loaded = await loadTreatmentRenderer(root, treatment);
  assert.equal(CATALOG_TREATMENT_IDS.length, 46, "designed-scene stays outside the catalog-adopted set");
  assert.deepEqual(renderer.validateParams({}), {valid: false, errors: ["cardHeadline must be a non-empty string of at most 180 characters"]});
  assert.equal(renderer.validateParams({cardHeadline: "x".repeat(181)}).valid, false);
  assert.equal(renderer.validateParams({cardHeadline: "ok", extra: true}).valid, false);
  assert.deepEqual(renderer.normalizeDesignedSceneParams({treatmentParams: {cardHeadline: "Explicit"}, cardHeadline: "Media copy"}), {cardHeadline: "Explicit"});
  const escaped = renderTreatmentFragment(loaded, {params: {cardHeadline: "<Unsafe & authored>", cardClaim: "A claim"}, beat: {id: "beat/a", durationSec: 2}});
  assert.match(escaped.html, /&lt;Unsafe &amp; authored&gt;/);
  assert.doesNotMatch(escaped.html, /<Unsafe/);
  assert.match(escaped.html, /data-beat="beat\/a"/);
  assert.deepEqual(escaped.qa.expectText, ["<Unsafe & authored>", "A claim"]);
  assert.deepEqual(escaped.qa.expectElements, ["designed-scene", "designed-scene-headline", "designed-scene-claim"]);
  assert.match(escaped.timeline, /duration:0\.1600/);
  assert.match(escaped.timeline, /t0\+1\.8400/);
  assert.match(escaped.css, /position:absolute;inset:0/);
  const secondBeat = renderer.render({params: {cardHeadline: "Second"}, beat: {id: "beat-two", durationSec: 2}});
  assert.notEqual(escaped.css.slice(0, escaped.css.indexOf("{")), secondBeat.css.slice(0, secondBeat.css.indexOf("{")));
  assert.equal(renderer.validateParams({cardHeadline: "base", visualBaseAsset: {file: "a.png", sha256: "a".repeat(64)}}).valid, true);
  assert.equal(renderer.validateParams({cardHeadline: "base", visualBaseAsset: {file: "a.png", fileSha256: "a".repeat(64), kind: "reviewed-exact-entity-still", rights: {basis: "fixture", evidence: "fixture", provider: "fixture", recordUrl: "", independentReview: "fixture", sourceBeatId: "fixture", entity: "fixture"}}}).valid, true);
  const photo = renderTreatmentFragment(loaded, {params: {cardHeadline: "Base", visualBaseAsset: {file: "synthetic.png", sha256: "b".repeat(64)}}, beat: {id: "photo", durationSec: 2}});
  assert.deepEqual(photo.assets, [{role: "reviewed-photo-base", file: "synthetic.png", sha256: "b".repeat(64)}]);
  assert.match(photo.html, /data-role="background"/);

  const {buildTreatmentFixtureComposition, FIXTURE_ROOT} = await import("./render_treatment_fixture.mjs");
  assert.equal(path.resolve(FIXTURE_ROOT), path.resolve(ownedTmp, "wassupdoc-treatment-fixture-render"));
  const built = await buildTreatmentFixtureComposition({fast: true, buildOnly: true});
  const designedCases = built.cases.filter(row => row.treatmentId === "designed-scene");
  assert.deepEqual(designedCases.map(row => row.variant), ["authored-copy", "synthetic-photo-base"]);
  assert.ok(designedCases.every(row => row.fixtureProvenance?.productionApproved === false));
  assert.deepEqual(designedCases[0].qa.expectText, ["An authored fixture headline", "A short authored claim, not narration or metadata."]);
  assert.deepEqual(designedCases[1].qa.expectText, ["A designed scene with a reviewed base", "Synthetic local fixture artwork with explicit provenance."]);
  assert.ok(designedCases[1].qa.expectElements.includes("designed-scene-photo-base"));
  const manifest = JSON.parse(fs.readFileSync(path.join(FIXTURE_ROOT, "fixture-manifest.json"), "utf8"));
  assert.deepEqual(manifest.cases.filter(row => row.treatmentId === "designed-scene").map(row => row.variant), ["authored-copy", "synthetic-photo-base"]);
  const html = fs.readFileSync(path.join(FIXTURE_ROOT, "composition", "index.html"), "utf8");
  assert.match(html, /An authored fixture headline/);
  assert.match(html, /designed-scene-photo-base/);

  const publicationRoot = path.join(ownedTmp, "fixture-checkout");
  const requiredFiles = [
    "build/config/treatment_registry.json", "build/config/treatment_qa_profiles.json",
    "build/tools/render_treatment_fixture.mjs", "build/tools/render_catalog_adopted_fixture.mjs",
    "build/tools/lib/treatment_qa_review.mjs", "build/tools/lib/treatment_registry.mjs",
    "build/tools/lib/capability_registry.mjs", "build/tools/lib/qualification_identity.mjs",
    "hyperframes.lock.json", "package-lock.json",
  ];
  fs.cpSync(path.join(root, "build/treatments"), path.join(publicationRoot, "build/treatments"), {recursive: true});
  fs.cpSync(path.join(root, "build/tools"), path.join(publicationRoot, "build/tools"), {recursive: true});
  copyFile(path.join(root, "build/gen.mjs"), path.join(publicationRoot, "build/gen.mjs"));
  for (const relative of requiredFiles) copyFile(path.join(root, relative), path.join(publicationRoot, relative));
  const isolatedRegistry = JSON.parse(fs.readFileSync(path.join(publicationRoot, "build/config/treatment_registry.json"), "utf8"));
  const registryHash = computeRegistryHash(isolatedRegistry);
  const fixtureSummary = JSON.parse(fs.readFileSync(path.join(root, "build/tools/fixtures/treatment-qualification/treatment-summary.json"), "utf8"));
  const testEngineCommit = "a".repeat(40);
  const treatmentProducer = digest(fs.readFileSync(path.join(publicationRoot, "build/tools/render_treatment_fixture.mjs")));
  const catalogProducer = digest(fs.readFileSync(path.join(publicationRoot, "build/tools/render_catalog_adopted_fixture.mjs")));
  const treatmentSummary = {
    ...fixtureSummary,
    registryHash,
    producerHash: treatmentProducer,
    qaProfilesHash: digest(fs.readFileSync(path.join(publicationRoot, "build/config/treatment_qa_profiles.json"))),
    engineCommit: testEngineCommit,
    generatedAt: "2026-10-04T00:00:00.000Z",
    fixtureManifestHash: "c".repeat(64),
    pixelTreatmentPassed: {...fixtureSummary.pixelTreatmentPassed, "designed-scene": true},
    treatmentPassed: {...fixtureSummary.treatmentPassed, "designed-scene": true},
    results: [...fixtureSummary.results.filter(row => row.treatmentId !== "designed-scene"), {
      treatmentId: "designed-scene", variant: "authored-copy", samples: ["10%", "50%", "90%"],
      checks: {frame10: true, frame50: true, frame90: true, dom: true}, passed: true,
    }],
    semanticReview: {...fixtureSummary.semanticReview, rows: [...fixtureSummary.semanticReview.rows.filter(row => row.treatmentId !== "designed-scene"), {
      treatmentId: "designed-scene", verdict: "PASS", passed: true,
    }]},
  };
  const catalogSummary = {
    schemaVersion: 1, status: "passed", pixelsPassed: true, registryHash, producerHash: catalogProducer, engineCommit: testEngineCommit,
    qaProfilesHash: digest(fs.readFileSync(path.join(publicationRoot, "build/config/treatment_qa_profiles.json"))),
    createdAt: "2026-10-04T00:00:00.000Z", itemCount: CATALOG_TREATMENT_IDS.length,
    results: CATALOG_TREATMENT_IDS.map(id => {
      const row = isolatedRegistry.treatments.find(candidate => candidate.id === id);
      return {id, rendered: true, contactSha256: "d".repeat(64), qaProfile: row.qaProfile, qaChecks: ["pixels"], contactFrameSamples: ["10%", "50%", "90%"].map(label => ({label}))};
    }),
    semanticReview: {status: "passed", task: "semantic-frame-review", mayAccept: false, rows: CATALOG_TREATMENT_IDS.map(id => ({
      treatmentId: id, verdict: "PASS", passed: true, mayAccept: false, qaProfile: isolatedRegistry.treatments.find(row => row.id === id).qaProfile,
      contactSheetSha256: "d".repeat(64), reviewInputSha256: "e".repeat(64), authoredBy: {model: "gemini-fixture", provider: "gemini"},
    }))},
    render: {gpu: true, sha256: "f".repeat(64), outputFile: "synthetic-gpu-output.mp4", elapsedSeconds: 1},
  };
  const outputProbe = {passed: true, width: 1920, height: 1080, durationMs: 2000, frameRate: 25, videoCodec: "h264", pixelFormat: "yuv420p", deliveryProfileHash: "1".repeat(64), evidenceRefs: ["2".repeat(64)]};
  const noResult = structuredClone(treatmentSummary);
  noResult.results = noResult.results.filter(row => row.treatmentId !== "designed-scene");
  assert.equal(buildTreatmentQualificationPublication({root: publicationRoot, registry: isolatedRegistry, treatmentSummary: noResult, catalogSummary, engineCommit: testEngineCommit, outputProbe}).index.treatments.find(row => row.treatmentId === "designed-scene").verdict, "BLOCKED");
  const noSemanticReview = structuredClone(treatmentSummary);
  noSemanticReview.semanticReview.rows = noSemanticReview.semanticReview.rows.filter(row => row.treatmentId !== "designed-scene");
  assert.equal(buildTreatmentQualificationPublication({root: publicationRoot, registry: isolatedRegistry, treatmentSummary: noSemanticReview, catalogSummary, engineCommit: testEngineCommit, outputProbe}).index.treatments.find(row => row.treatmentId === "designed-scene").verdict, "BLOCKED");
  const publication = buildTreatmentQualificationPublication({root: publicationRoot, registry: isolatedRegistry, treatmentSummary, catalogSummary, engineCommit: testEngineCommit, outputProbe});
  const sceneEntry = publication.index.treatments.find(row => row.treatmentId === "designed-scene");
  assert.equal(sceneEntry.verdict, "PASS");
  const receipt = JSON.parse(publication.receiptFiles.get(sceneEntry.receiptPath));
  assert.equal(receipt.verdict, "PASS");
  fs.writeFileSync(path.join(publicationRoot, "build/config/treatment_registry.json"), `${JSON.stringify(publication.registry, null, 2)}\n`);
  fs.mkdirSync(path.join(publicationRoot, "build/qualification/treatments/receipts"), {recursive: true});
  for (const [relative, contents] of publication.receiptFiles) {
    fs.mkdirSync(path.dirname(path.join(publicationRoot, relative)), {recursive: true});
    fs.writeFileSync(path.join(publicationRoot, relative), contents);
  }
  fs.writeFileSync(path.join(publicationRoot, "build/qualification/treatments/index.json"), `${JSON.stringify(publication.index, null, 2)}\n`);
  const currentRegistry = JSON.parse(fs.readFileSync(path.join(publicationRoot, "build/config/treatment_registry.json"), "utf8"));
  const qualifications = loadTreatmentQualifications({root: publicationRoot, registry: currentRegistry});
  assert.ok(qualifications.some(row => row.treatmentId === "designed-scene"));
  const capabilityInput = {registry: currentRegistry, qualifications, engineCommit: testEngineCommit, profileId: "fixture-profile", qualificationInputsHash: qualificationInputsHash(publicationRoot)};
  const snapshot = buildCapabilitySnapshot(capabilityInput);
  assert.equal(validateCapabilitySnapshot(snapshot, capabilityInput), true);
  assert.equal(snapshot.treatments.find(row => row.id === "designed-scene").status, "qualified");
  fs.appendFileSync(path.join(publicationRoot, "build/treatments/designed-scene.mjs"), "\n// mutated renderer bytes\n");
  assert.deepEqual(loadTreatmentQualifications({root: publicationRoot, registry: currentRegistry}), [], "a renderer byte change invalidates current qualifications");
  console.log("test_designed_scene_qualification: PASS");
} finally {
  for (const [key, value] of Object.entries(previousTmp)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(ownedTmp, {recursive: true, force: true});
}
