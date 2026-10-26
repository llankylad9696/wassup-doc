import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {intakeRemotionLibrary, parseZodFields} from "./remotion_library_intake.mjs";
import {qualifyRemotionItems} from "./qualify_remotion_items.mjs";
import {catalogTreatmentRows} from "./lib/catalog_treatments.mjs";
import {remotionCatalogRow, REMOTION_QUALIFIER_FILES} from "./lib/remotion_catalog.mjs";
import {renderRemotionSidecar, probeRemotionHardwareEncoder} from "./lib/remotion_sidecar_render.mjs";
import {compileP10RemotionSidecarLayer} from "./p10_lock_compile.mjs";

const projectRoot = process.cwd();
process.env.TQP_TEST_TEMP_ROOT ||= path.join(projectRoot, "build/runtime/test-temp");
const temporary = makeTestTempDir("w769-remotion-catalog-");

function write(root, relative, value) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
}

function copy(relative) {
  const source = path.join(projectRoot, relative), target = path.join(temporary, relative);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.copyFileSync(source, target);
}

try {
  const extractedSchema = parseZodFields(`import {zColor, zMatrix, zTextarea} from "@remotion/zod-types";\nconst propsSchema = z.object({fill: zColor().default("#ffffff"), points: zMatrix(), caption: zTextarea()});`);
  assert.deepEqual(extractedSchema.required, ["points", "caption"], "Remotion zod-types fields retain required status");
  assert.deepEqual(Object.fromEntries(Object.entries(extractedSchema.properties).map(([key, value]) => [key, value.type])), {fill: "string", points: "array", caption: "string"}, "@remotion/zod-types fields are extracted to catalog prop types");
  assert.equal(extractedSchema.properties.fill.default, "#ffffff");

  fs.mkdirSync(path.join(temporary, "build/config"), {recursive: true});
  fs.mkdirSync(path.join(temporary, "build/tools"), {recursive: true});
  fs.copyFileSync(path.join(projectRoot, "package-lock.json"), path.join(temporary, "package-lock.json"));
  for (const relative of REMOTION_QUALIFIER_FILES) copy(relative);
  write(temporary, "build/config/licence_grants.json", {schemaVersion: 1, grants: []});
  write(temporary, "evidence/w757b.md", "Pinned repository licence evidence recorded by W757b.\n");

  const sources = [
    {id: "fixture-mit", kind: "git-repository", repoUrl: "https://github.com/fixture/remotion-mit", pinnedRef: "a".repeat(40), declaredLicense: "MIT", licenseEvidenceUrl: "https://raw.githubusercontent.com/fixture/remotion-mit/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/LICENSE", licenseEvidencePath: "evidence/w757b.md"},
    {id: "fixture-unlicensed", kind: "git-repository", repoUrl: "https://github.com/fixture/remotion-unlicensed", pinnedRef: "b".repeat(40), declaredLicense: "NONE", licenseEvidenceUrl: "https://raw.githubusercontent.com/fixture/remotion-unlicensed/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/LICENSE", licenseEvidencePath: "evidence/w757b.md"},
  ];
  const fixtureRoot = path.join(temporary, "fixtures");
  for (const source of sources) {
    const sourceRoot = path.join(fixtureRoot, source.id);
    write(sourceRoot, "package.json", {name: source.id, version: "1.0.0", license: source.id === "fixture-mit" ? "MIT" : "UNLICENSED"});
    write(sourceRoot, "src/index.tsx", "import {Composition} from 'remotion';\nexport const Root = () => null;\n");
    write(sourceRoot, ".remotion-catalog.json", {compositions: source.id === "fixture-mit" ? [
      {id: "mit-chart", title: "Evidence chart", description: "A source-bound value and label chart.", entryPoint: "src/index.tsx", role: "data-carrier", families: ["chart", "data"], assetClasses: ["designed-scene"], propsSchema: {type: "object", required: ["label", "value"], additionalProperties: false, properties: {label: {type: "string", title: "Evidence label", "x-role": "content"}, value: {type: "number", title: "Evidence value", "x-role": "data"}, color: {type: "string", default: "#e8b04b", "x-role": "decorative"}}}, defaultProps: {color: "#e8b04b"}, width: 640, height: 360, fps: 24, durationInFrames: 24},
      {id: "decorative-shape", title: "Decorative shape", entryPoint: "src/index.tsx", role: "decorative", propsSchema: {type: "object", required: ["fill"], properties: {fill: {type: "string", default: "#e8b04b", "x-role": "decorative"}}}, defaultProps: {fill: "#e8b04b"}},
    ] : [
      {id: "unlicensed-card", title: "Unlicensed card", entryPoint: "src/index.tsx", propsSchema: {type: "object", properties: {label: {type: "string", "x-role": "content"}}}, defaultProps: {label: "fixture"}},
    ]});
  }
  const config = {schemaVersion: 1, kind: "remotion-library-intake-config", output: "build/config/remotion_catalog_index.json", cacheRoot: "build/cache/remotion_library", qualificationRoot: "build/qualification/remotion_items", sources};
  write(temporary, "build/config/fixture_remotion_intake.json", config);
  const intake = await intakeRemotionLibrary({root: temporary, configPath: "build/config/fixture_remotion_intake.json", fixtureMode: true, fixtureRoot});
  assert.equal(intake.status, "built");
  assert.equal(intake.items.length, 2, "the two licensed fixture compositions are indexed");
  assert.ok(intake.items.every(row => row.kind === "remotion-sidecar" && row.propsSchema && row.defaultProps), "each indexed composition carries its id, props schema, and defaults");
  const excluded = intake.excluded.find(row => row.id === "unlicensed-card");
  assert.ok(excluded && /declared-license-not-allow-listed/.test(excluded.reason), "unlicensed repository composition is excluded with its reason");
  const decorative = remotionCatalogRow(intake.items.find(row => row.id === "decorative-shape"));
  assert.equal(decorative.role, "decorative");
  assert.deepEqual(decorative.slots, [], "decorative composition exposes no data slot");
  assert.equal(decorative.catalogKind, "remotion-sidecar");

  const isolation = [
    "--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE localhost,EXCLUDE 127.0.0.1,EXCLUDE ::1",
    "--proxy-server=http://127.0.0.1:9",
    "--proxy-bypass-list=localhost;127.0.0.1;[::1]",
    "--disable-background-networking",
    "--disable-webrtc",
  ];
  const renderer = async ({item, outputPath, props}) => {
    fs.mkdirSync(path.dirname(outputPath), {recursive: true});
    fs.writeFileSync(outputPath, Buffer.alloc(320, 1));
    return {status: "rendered", sha256: "c".repeat(64), itemHash: item.itemHash, boundProps: props, networkIsolationArgs: isolation, browserGpuArgs: ["--enable-gpu-rasterization", "--use-angle=d3d11"]};
  };
  const analyze = async () => ({fingerprint: "d".repeat(64), frameHashes: ["1".repeat(32), "2".repeat(32)], frameCount: 2, nonBlank: true, samples: [{nonBlank: true}]});
  const qualification = await qualifyRemotionItems({root: temporary, only: ["mit-chart"], renderer, analyze, now: () => new Date("2026-10-26T00:00:00.000Z")});
  assert.equal(qualification.pass, 1, "fixture composition passes after two identical isolated renders");
  assert.equal(qualification.records[0].renders.length, 2);
  assert.equal(qualification.records[0].checks.determinism.pass, true);
  assert.equal(qualification.records[0].checks.network.pass, true);
  assert.equal(qualification.records[0].checks.nonBlank.pass, true);
  const selectable = catalogTreatmentRows({root: temporary});
  const selected = selectable.find(row => row.catalogItemId === "mit-chart");
  assert.ok(selected && selected.catalogKind === "remotion-sidecar", "a current PASS is surfaced to catalog selection");
  assert.equal(selected.kind, "catalog-generic", "the existing P07 catalog allocator can select the sidecar treatment");
  assert.deepEqual(selected.slots.map(row => row.name).sort(), ["label", "value"]);

  const layer = compileP10RemotionSidecarLayer({item: selected.remotionItem, parameters: {label: "Evidence-backed value", value: 17}, width: 1280, height: 720, fps: 24, durationInFrames: 48});
  assert.equal(layer.kind, "video");
  assert.equal(layer.renderer, "remotion-sidecar");
  assert.equal(layer.props.label, "Evidence-backed value");
  assert.equal(layer.props.value, 17);
  assert.equal(layer.provenance.sourceRepo, sources[0].repoUrl);
  assert.equal(layer.provenance.ref, sources[0].pinnedRef);
  assert.equal(layer.provenance.licence, "MIT");
  assert.equal(layer.provenance.propsHash, layer.propsHash);

  const indexPath = path.join(temporary, "build/config/remotion_catalog_index.json");
  const staleIndex = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  staleIndex.items.find(row => row.id === "mit-chart").itemHash = "e".repeat(64);
  write(temporary, "build/config/remotion_catalog_index.json", staleIndex);
  assert.equal(catalogTreatmentRows({root: temporary}).some(row => row.catalogItemId === "mit-chart"), false, "stale qualification is not selectable");

  const browser = write(temporary, "build/runtime/fake-browser.exe", "fixture executable");
  const renderItem = {...intake.items.find(row => row.id === "mit-chart"), compositionId: "mit-chart", sourceRootRelative: "fixtures/fixture-mit"};
  let selectedBrowser = null, renderedBrowser = null;
  const bundleFn = async ({outDir}) => { fs.mkdirSync(outDir, {recursive: true}); fs.writeFileSync(path.join(outDir, "index.html"), "fixture bundle"); return outDir; };
  const selectCompositionFn = async options => { selectedBrowser = options.browserExecutable; return {id: options.id, width: 640, height: 360, fps: 24, durationInFrames: 24}; };
  const renderMediaFn = async options => { renderedBrowser = options.browserExecutable; fs.mkdirSync(path.dirname(options.outputLocation), {recursive: true}); fs.writeFileSync(options.outputLocation, Buffer.alloc(320, 2)); };
  const render = await renderRemotionSidecar({root: temporary, item: renderItem, props: {label: "Bound", value: 9}, outputPath: "build/runtime/sidecar-smoke.mp4", browserExecutable: browser, bundleFn, selectCompositionFn, renderMediaFn, hardwareProbe: () => ({available: false, encoder: null})});
  assert.equal(selectedBrowser, browser, "selectComposition receives the explicit installed browser path");
  assert.equal(renderedBrowser, browser, "renderMedia receives the explicit installed browser path");
  assert.equal(render.browserExecutable, browser);
  assert.equal(render.hardwareAcceleration, "disable", "software encode is selected when the encoder probe fails");
  assert.ok(render.browserGpuArgs.includes("--enable-gpu-rasterization"));
  assert.equal(probeRemotionHardwareEncoder("unused", () => ({status: 1, stdout: "", stderr: ""})).available, false);
  process.stdout.write("W769 Remotion catalog intake, qualification, stale-selection, P10 layer, and explicit-browser checks passed.\n");
} finally {
  removeTempDirSafe(temporary);
}
