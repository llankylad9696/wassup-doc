import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {openBrowser} from "@remotion/renderer";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {entrypointImportClosure, intakeRemotionLibrary, parseZodFields, prepareRemotionSourceDependencies, unverifiedDependencyReachedByEntry} from "./remotion_library_intake.mjs";
import {cdnPackageLicense} from "./lib/generic_catalog_emission.mjs";
import {qualifyRemotionItem, scanRemotionDeterminism} from "./qualify_remotion_items.mjs";
import {remotionCatalogRow, REMOTION_CATALOG_INDEX_REL, REMOTION_QUALIFIER_FILES, REMOTION_QUALIFICATION_DIR_REL, remotionPackageLockHash, remotionQualifierImplementationHash} from "./lib/remotion_catalog.mjs";
import {catalogTreatmentRows} from "./lib/catalog_treatments.mjs";
import {renderRemotionSidecar, analyzeRemotionVideo, probeRemotionHardwareEncoder} from "./lib/remotion_sidecar_render.mjs";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";
import {compileP10RemotionSidecarLayer} from "./p10_lock_compile.mjs";

const projectRoot = process.cwd();
process.env.TQP_TEST_TEMP_ROOT ||= path.join(projectRoot, "build/runtime/test-temp");
const temporary = makeTestTempDir("w769-remotion-catalog-");
const relative = value => path.relative(projectRoot, value).replaceAll("\\", "/");
const browser = process.env.HYPERFRAMES_BROWSER_PATH || resolveHyperframesBinaries().browserPath;
if (!browser || !fs.existsSync(browser)) throw new Error("W769b acceptance requires the already installed local browser");
let sharedBrowser = null;

function write(root, relativePath, value) {
  const file = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
}

function makeConfig(name, sources, output) {
  const configPath = path.join(temporary, `${name}.json`);
  write(projectRoot, relative(configPath), {schemaVersion: 1, kind: "remotion-library-intake-config", output, cacheRoot: "build/runtime/test-remotion-cache", sources});
  return configPath;
}

const evidenceFile = write(projectRoot, `${relative(temporary)}/evidence/w757b.md`, "Fixture licence evidence for isolated Remotion catalog tests.\n");
const evidencePath = relative(evidenceFile);
const fixtureSource = {
  id: "git-repository",
  kind: "git-repository",
  repoUrl: "https://github.com/fixture/w769b-remotion-root",
  pinnedRef: "a".repeat(40),
  declaredLicense: "MIT",
  licenseEvidenceUrl: "https://raw.githubusercontent.com/fixture/w769b-remotion-root/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/LICENSE",
  licenseEvidencePath: evidencePath,
  compositionRootCandidates: ["src/Root.tsx", "src/index.tsx"],
};

try {
  const extractedSchema = parseZodFields(`const propsSchema = z.object({fill: zColor().default("#ffffff"), points: zMatrix(), caption: zTextarea()});`);
  assert.deepEqual(extractedSchema.required, ["points", "caption"], "Remotion zod-types fields retain required status");
  assert.deepEqual(Object.fromEntries(Object.entries(extractedSchema.properties).map(([key, value]) => [key, value.type])), {fill: "string", points: "array", caption: "string"});
  assert.equal(extractedSchema.properties.fill.default, "#ffffff");
  assert.equal(parseZodFields("const propsSchema = z.object({}).strict();").required.length, 0, "an empty strict schema remains a schema");

  const fixtureConfig = makeConfig("fixture-intake", [fixtureSource], `${relative(temporary)}/fixture-index.json`);
  const fixtureRoot = path.join(projectRoot, "build/tools/fixtures/w769b");
  const fixtureIntake = await intakeRemotionLibrary({root: projectRoot, configPath: fixtureConfig, fixtureMode: true, fixtureRoot});
  assert.equal(fixtureIntake.status, "built");
  assert.deepEqual(fixtureIntake.items.map(row => row.compositionId).sort(), ["fixture-dynamic", "fixture-random"]);
  const dynamic = fixtureIntake.items.find(row => row.compositionId === "fixture-dynamic");
  const random = fixtureIntake.items.find(row => row.compositionId === "fixture-random");
  assert.equal(dynamic.entryPoint, "src/index.tsx", "repository items bind the registered Root entrypoint");
  assert.equal(dynamic.schemaSource, "composition-zod");
  assert.equal(dynamic.compositionSource.calculatedMetadata.calculateMetadata, true);
  assert.deepEqual(dynamic.defaultProps, {label: "Stable", frames: 2}, "repository defaults are read from the registered Composition");
  assert.equal(random.schemaSource, "composition-zod");
  assert.ok(random.scanFiles.includes("src/random.tsx"), "source scan is bound to the selected component closure");

  sharedBrowser = await openBrowser("chrome", {browserExecutable: browser});
  const render = args => renderRemotionSidecar({...args, browserExecutable: browser, puppeteerInstance: sharedBrowser, hardwareProbe: () => ({available: false, encoder: null})});
  const dynamicOutput = `${relative(temporary)}/fixture-dynamic.mp4`;
  const first = await render({root: projectRoot, item: dynamic, props: {label: "Bound", frames: 2}, outputPath: dynamicOutput, width: 48, height: 32});
  assert.equal(first.compositionId, "fixture-dynamic");
  assert.equal(first.selectedMetadata.durationInFrames, 2, "selectComposition's calculateMetadata result is honored");
  const analyzed = await analyzeRemotionVideo({root: projectRoot, file: dynamicOutput, sampleDir: `${relative(temporary)}/fixture-dynamic-frames`});
  assert.equal(analyzed.frameCount, 2, "renderMedia uses the selected metadata without overwriting its duration");
  assert.deepEqual(first.inputProps, {label: "Bound", frames: 2});

  const selectedAgain = {id: "fixture-dynamic", width: 48, height: 32, fps: 2, durationInFrames: 3};
  let repeatedRenderOptions = null;
  const repeated = await render({root: projectRoot, item: dynamic, props: {label: "Bound again", frames: 3}, outputPath: `${relative(temporary)}/fixture-dynamic-again.mp4`, width: 48, height: 32,
    selectCompositionFn: async ({inputProps}) => { assert.deepEqual(inputProps, {label: "Bound again", frames: 3}); return selectedAgain; },
    renderMediaFn: async options => {
      repeatedRenderOptions = options;
      assert.equal(options.composition, selectedAgain, "renderMedia receives the exact selected composition object");
      assert.deepEqual(options.inputProps, {label: "Bound again", frames: 3}, "renderMedia receives the selection inputProps unchanged");
      fs.writeFileSync(options.outputLocation, Buffer.alloc(512, 1));
    }});
  assert.equal(repeated.bundleIdentity, first.bundleIdentity, "bundle identity is independent of per-render inputProps and episode sizing");
  assert.equal(repeated.bundleCached, true, "one bundle is reused for the composition identity");
  assert.equal(repeated.selectedMetadata.durationInFrames, 3);
  assert.equal(repeatedRenderOptions.composition.durationInFrames, 3, "renderMedia keeps calculated composition metadata");

  await assert.rejects(
    () => render({root: projectRoot, item: dynamic, props: {label: 7, frames: 4}, outputPath: `${relative(temporary)}/invalid.mp4`, width: 320, height: 180}),
    error => error.code === "REMOTION_PROPS_INVALID",
    "selectComposition rejects inputProps through the composition's Zod schema with a typed failure",
  );

  const randomScan = scanRemotionDeterminism({root: projectRoot, item: random});
  assert.equal(randomScan.criteria.mathRandom.pass, false, "the mechanical scan rejects Math.random");
  const randomQualification = await qualifyRemotionItem({root: projectRoot, item: random, renderer: render, analyze: analyzeRemotionVideo});
  assert.equal(randomQualification.status, "FAIL");
  assert.equal(randomQualification.checks.sourceDeterminism.criteria.mathRandom.pass, false);
  assert.equal(randomQualification.checks.determinism.frameComparison.pass, false, "the two decoded random renders differ frame by frame");
  assert.equal(randomQualification.renders.length, 2);
  assert.ok(randomQualification.renders.every(row => row.frameHashes.length === row.frameCount));

  const sourceConfig = JSON.parse(fs.readFileSync(path.join(projectRoot, "build/config/remotion_library_intake.json"), "utf8"));
  const officialSources = sourceConfig.sources.filter(row => ["remotion-official-shapes", "remotion-official-light-leaks"].includes(row.id));
  const officialConfig = makeConfig("official-package-intake", officialSources, `${relative(temporary)}/official-index.json`);
  const officialIntake = await intakeRemotionLibrary({root: projectRoot, configPath: officialConfig, only: ["remotion-official-shapes", "remotion-official-light-leaks"]});
  const circle = officialIntake.items.find(row => row.componentExport === "Circle");
  const lightLeak = officialIntake.items.find(row => row.componentExport === "LightLeak");
  assert.ok(circle && lightLeak, "installed official package exports are enumerated through their generic adapters");
  assert.equal(circle.entryPoint, "generated");
  assert.equal(lightLeak.entryPoint, "generated");
  assert.equal(circle.schemaSource, "typescript-derived");
  assert.equal(lightLeak.schemaSource, "typescript-derived");
  assert.ok(circle.scanFiles.length > 0 && lightLeak.scanFiles.length > 0, "package adapters bind the export implementation source");

  const catalogRow = remotionCatalogRow(dynamic);
  assert.equal(catalogRow.entry, "src/index.tsx");
  assert.equal(catalogRow.compositionId, "fixture-dynamic");
  assert.equal(catalogRow.schemaSource, "composition-zod");
  assert.deepEqual(catalogRow.defaultProps, dynamic.defaultProps);
  assert.equal(catalogRow.calculatedMetadata.calculateMetadata, true);
  const layer = compileP10RemotionSidecarLayer({item: catalogRow.remotionItem, parameters: {label: "Evidence-backed label"}, width: 320, height: 180, fps: 6, durationInFrames: 4});
  assert.equal(layer.kind, "video");
  assert.equal(layer.renderer, "remotion-sidecar");
  assert.equal(layer.props.label, "Evidence-backed label");
  assert.equal(layer.props.frames, 2, "P10 keeps the composition's documented default props");
  assert.equal(layer.provenance.sourceRepo, fixtureSource.repoUrl);
  assert.equal(layer.provenance.ref, fixtureSource.pinnedRef);
  assert.equal(layer.provenance.licence, "MIT");
  assert.equal(layer.provenance.propsHash, layer.propsHash);
  assert.equal(probeRemotionHardwareEncoder("unused", () => ({status: 1, stdout: "", stderr: ""})).available, false);

  const tempCatalogRoot = path.join(temporary, "catalog-root");
  fs.mkdirSync(tempCatalogRoot, {recursive: true});
  fs.mkdirSync(path.join(tempCatalogRoot, "build/config"), {recursive: true});
  fs.copyFileSync(path.join(projectRoot, "package-lock.json"), path.join(tempCatalogRoot, "package-lock.json"));
  for (const file of REMOTION_QUALIFIER_FILES) {
    const from = path.join(projectRoot, file), to = path.join(tempCatalogRoot, file);
    fs.mkdirSync(path.dirname(to), {recursive: true}); fs.copyFileSync(from, to);
  }
  write(tempCatalogRoot, "build/config/licence_grants.json", {schemaVersion: 1, grants: []});
  write(tempCatalogRoot, evidencePath, "Fixture licence evidence.\n");
  write(tempCatalogRoot, REMOTION_CATALOG_INDEX_REL, {schemaVersion: 1, kind: "remotion-catalog-index", items: [dynamic]});
  const fakePass = {schemaVersion: 1, name: dynamic.id, kind: "remotion-sidecar-qualification", status: "PASS", itemHash: dynamic.itemHash,
    implementationHash: remotionQualifierImplementationHash(tempCatalogRoot), packageLockHash: remotionPackageLockHash(tempCatalogRoot)};
  write(tempCatalogRoot, `${REMOTION_QUALIFICATION_DIR_REL}/${dynamic.id}.json`, fakePass);
  const selectedRows = catalogTreatmentRows({root: tempCatalogRoot});
  const selected = selectedRows.find(row => row.catalogItemId === dynamic.id);
  assert.ok(selected && selected.catalogKind === "remotion-sidecar", "a current hash-bound PASS is surfaced to catalog selection");
  assert.equal(selected.kind, "catalog-generic");
  const staleIndex = JSON.parse(fs.readFileSync(path.join(tempCatalogRoot, REMOTION_CATALOG_INDEX_REL), "utf8"));
  staleIndex.items[0].itemHash = "e".repeat(64);
  write(tempCatalogRoot, REMOTION_CATALOG_INDEX_REL, staleIndex);
  assert.equal(catalogTreatmentRows({root: tempCatalogRoot}).some(row => row.catalogItemId === dynamic.id), false, "stale qualification is not selectable");
  process.stdout.write("W769b Remotion Root selection, calculated metadata, Zod validation, deterministic scan, two-render comparison, generic official adapters, catalog, and P10 checks passed.\n");
} finally {
  if (sharedBrowser) await sharedBrowser.close({silent: true});
  removeTempDirSafe(temporary);
}

const w769cTemp = makeTestTempDir("w769c-registration-contract-");
try {
  const w769cEvidence = write(projectRoot, `${relative(w769cTemp)}/evidence/license.md`, "Fixture licence evidence for W769c.\n");
  const w769cEvidencePath = relative(w769cEvidence);
  const w769cSources = [
    {id: "schema-less-repo", kind: "git-repository", repoUrl: "https://github.com/fixture/schema-less-repo", pinnedRef: "a".repeat(40),
      declaredLicense: "MIT", licenseEvidenceUrl: "https://raw.githubusercontent.com/fixture/schema-less-repo/LICENSE", licenseEvidencePath: w769cEvidencePath},
    {id: "official-transitions", kind: "official-package", packageName: "@remotion/transitions", version: "4.0.538",
      repoUrl: "https://github.com/remotion-dev/remotion", pinnedRef: "v4.0.538", declaredLicense: "Remotion Free License",
      licenseGrantId: "remotion-free-license", licenseEvidencePath: "build/config/licence_grants.json", compositionExports: ["TransitionSeries"]},
  ];
  const w769cConfig = `${relative(w769cTemp)}/intake.json`;
  write(projectRoot, w769cConfig, {schemaVersion: 1, kind: "remotion-library-intake-config", output: `${relative(w769cTemp)}/index.json`,
    cacheRoot: "build/runtime/test-remotion-cache", sources: w769cSources});
  const w769c = await intakeRemotionLibrary({root: projectRoot, configPath: w769cConfig, fixtureMode: true,
    fixtureRoot: "build/tools/fixtures/w769c", now: () => new Date("2026-10-26T00:00:00.000Z")});
  const schemaLess = w769c.items.find(item => item.entryPoint === "src/index.tsx");
  const secondEntry = w769c.items.find(item => item.entryPoint === "src/second-entry.tsx");
  assert.ok(schemaLess && secondEntry, "both registerRoot entrypoints are bundled and enumerated");
  assert.equal(secondEntry.compositionId, "w769c-schema-less", "duplicate registered ids remain distinct catalog items across entrypoints");
  assert.notEqual(secondEntry.id, schemaLess.id, "catalog ids are namespaced when independent roots reuse a Remotion id");
  assert.equal(schemaLess.entryPoint, "src/index.tsx");
  assert.equal(secondEntry.entryPoint, "src/second-entry.tsx");
  assert.equal(schemaLess.schemaSource, "defaultProps");
  assert.deepEqual(schemaLess.defaultProps, {title: "From registration", count: 7, accent: "#13579b"}, "evaluated defaults override deliberately stale manifest defaults");
  assert.deepEqual(Object.keys(schemaLess.propsSchema.properties).sort(), ["accent", "count", "title"]);
  assert.deepEqual(schemaLess.propsSchema.required, []);
  assert.equal(schemaLess.width, 80);
  assert.equal(schemaLess.durationInFrames, 24);
  assert.deepEqual(secondEntry.defaultProps, {caption: "Second registered entry", score: 13});
  assert.equal(secondEntry.schemaSource, "composition-zod");
  const w769cRow = remotionCatalogRow(schemaLess);
  assert.equal(w769cRow.entryPoint, "src/index.tsx");
  assert.equal(w769cRow.schemaSource, "defaultProps");
  assert.deepEqual(Object.keys(w769cRow.paramsSchema.properties).sort(), ["accent", "count", "title"]);
  const transitionSeries = w769c.excluded.find(row => row.id === "official-transitions-transitionseries");
  assert.equal(transitionSeries?.reasonCode, "not-a-composition", "container exports are classified rather than forced into composition intake");
  process.stdout.write("W769c evaluated defaults, schema-less composition, multi-entry enumeration, entry metadata, and helper classification passed.\n");
} finally {
  removeTempDirSafe(w769cTemp);
}

const w782Temp = makeTestTempDir("w782-remotion-install-");
try {
  const grants = JSON.parse(fs.readFileSync(path.join(projectRoot, "build/config/licence_grants.json"), "utf8")).grants;
  const remotionGrant = grants.find(row => row.id === "remotion-free-license");
  const enginePackage = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
  const engineRemotionPackages = [...Object.keys(enginePackage.dependencies || {}), ...Object.keys(enginePackage.devDependencies || {})]
    .filter(name => name === "remotion" || name.startsWith("@remotion/"));
  const w782DirectRemotionPackages = ["remotion", "@remotion/bundler", "@remotion/captions", "@remotion/cli", "@remotion/google-fonts",
    "@remotion/paths", "@remotion/player", "@remotion/renderer", "@remotion/studio-protocol", "@remotion/transitions", "@remotion/zod-types"];
  assert.deepEqual([...remotionGrant.npmPackages].sort(), [...new Set([...engineRemotionPackages, ...w782DirectRemotionPackages])].sort(),
    "the Remotion grant names every exact official package in the engine manifest and W782 direct-dependency table");
  assert.equal(remotionGrant.licenseId, "LicenseRef-Remotion-Free-License");
  assert.equal(remotionGrant.licenseFieldPattern, "^(SEE LICENSE IN LICENSE\\.md|Remotion License|UNLICENSED)$");

  const fixtureRoot = path.join(projectRoot, "build/tools/fixtures/w782");
  const bunSourceRoot = path.join(w782Temp, "bun-source");
  const npmSourceRoot = path.join(w782Temp, "npm-source");
  fs.cpSync(path.join(fixtureRoot, "bun"), bunSourceRoot, {recursive: true});
  fs.cpSync(path.join(fixtureRoot, "npm"), npmSourceRoot, {recursive: true});
  const bunPath = path.join(w782Temp, "bun.exe");
  fs.writeFileSync(bunPath, "fixture executable placeholder");
  const stateRoot = path.join(w782Temp, "install-state");
  const metadataFetch = license => async url => {
    const parts = new URL(url).pathname.split("/").filter(Boolean);
    const version = parts.at(-1);
    const name = parts.at(-2);
    return {json: {name, version, license}, sha256: "a".repeat(64)};
  };
  const source = (id, manager) => ({id, repoUrl: `https://github.com/fixture/${id}`, pinnedRef: `fixture-${manager}`});
  const spawnCalls = [];
  const injectedSpawn = (command, args, options) => {
    spawnCalls.push({command, args: [...args], cwd: options.cwd, shell: options.shell});
    assert.equal(options.shell, false, "dependency installers are invoked without a shell");
    if (args.includes("--version")) return {status: 0, stdout: command === bunPath ? "1.4.3\n" : "11.6.2\n", stderr: ""};
    if (args[0] === "install") assert.deepEqual(args, ["install", "--frozen-lockfile", "--ignore-scripts"]);
    else assert.deepEqual(args.slice(-2), ["ci", "--ignore-scripts"]);
    const manifest = JSON.parse(fs.readFileSync(path.join(options.cwd, "package.json"), "utf8"));
    for (const [name, version] of Object.entries(manifest.dependencies || {})) {
      const packageRoot = path.join(options.cwd, "node_modules", ...name.split("/"));
      fs.mkdirSync(packageRoot, {recursive: true});
      fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({name, version, license: "MIT"}));
      fs.writeFileSync(path.join(packageRoot, "LICENSE"), "Fixture package licence.\n");
    }
    fs.mkdirSync(path.join(options.cwd, "node_modules", "fixture-installed"), {recursive: true});
    fs.writeFileSync(path.join(options.cwd, "node_modules", "fixture-installed", "installed.txt"), "installed");
    return {status: 0, stdout: "", stderr: ""};
  };

  const bunResult = await prepareRemotionSourceDependencies({root: projectRoot, source: source("w782-bun", "bun"),
    sourceRoot: bunSourceRoot, bunPath, spawn: injectedSpawn, fetchJson: metadataFetch("MIT"), installStateRoot: stateRoot});
  assert.equal(bunResult.status, "ready");
  assert.equal(bunResult.dependencyInstall.lockfileKind, "bun.lock");
  assert.equal(bunResult.dependencyInstall.installer, "bun");
  assert.equal(bunResult.dependencyInstall.installerVersion, "1.4.3");
  assert.equal(bunResult.record.directDependencies[0].licenseVerified, true);
  assert.ok(bunResult.record.installedSizeBytes > 9);
  const bunInstallCalls = spawnCalls.filter(call => call.command === bunPath && call.args[0] === "install");
  assert.equal(bunInstallCalls.length, 1, "bun.lock sources run one frozen install with lifecycle scripts disabled");

  const reusedBun = await prepareRemotionSourceDependencies({root: projectRoot, source: source("w782-bun", "bun"),
    sourceRoot: bunSourceRoot, bunPath, spawn: injectedSpawn, fetchJson: metadataFetch("MIT"), installStateRoot: stateRoot});
  assert.equal(reusedBun.status, "ready");
  assert.equal(reusedBun.dependencyInstall.reused, true, "an unchanged lockfile reuses its completed install");
  assert.equal(spawnCalls.filter(call => call.command === bunPath && call.args[0] === "install").length, 1);

  const npmResult = await prepareRemotionSourceDependencies({root: projectRoot, source: source("w782-npm", "npm"),
    sourceRoot: npmSourceRoot, spawn: injectedSpawn, fetchJson: metadataFetch("(MIT OR Apache-2.0)"), installStateRoot: stateRoot});
  assert.equal(npmResult.status, "ready");
  assert.equal(npmResult.dependencyInstall.lockfileKind, "package-lock.json");
  assert.equal(npmResult.dependencyInstall.installer, "npm");
  assert.equal(npmResult.record.directDependencies[0].licenseVerified, true, "a compound OR expression is allowed when each choice is allow-listed");
  const npmInstallCall = spawnCalls.find(call => call.args.includes("ci"));
  assert.ok(npmInstallCall, "package-lock sources use npm ci");
  assert.deepEqual(npmInstallCall.args.slice(-2), ["ci", "--ignore-scripts"]);

  const missingBun = await prepareRemotionSourceDependencies({root: projectRoot, source: source("w782-no-bun", "bun"),
    sourceRoot: bunSourceRoot, bunPath: null, spawn: () => { throw new Error("spawn must not run without Bun"); },
    fetchJson: metadataFetch("MIT"), installStateRoot: stateRoot});
  assert.equal(missingBun.reasonCode, "requires-bun-runtime");

  const disallowed = await prepareRemotionSourceDependencies({root: projectRoot, source: source("w782-disallowed", "npm"),
    sourceRoot: npmSourceRoot, spawn: injectedSpawn,
    fetchJson: metadataFetch("UNLICENSED"), installStateRoot: stateRoot});
  assert.equal(disallowed.status, "ready", "unverified direct dependencies still install under the frozen lockfile");
  assert.equal(disallowed.record.directDependencies[0].reason, "licence-unverified:fixture-npm-dep");
  assert.ok(disallowed.record.installedSizeBytes > 0);

  const scopeRoot = path.join(projectRoot, "build/tools/fixtures/w782b/scope");
  const rootA = entrypointImportClosure(scopeRoot, "RootA.tsx");
  assert.ok(rootA.files.includes("shared/branch.ts") && rootA.files.includes("leaf.ts"), "relative imports are resolved throughout the checkout");
  assert.deepEqual(rootA.packages, ["@scope/unverified-lib", "nested-unverified", "plain-safe"], "subpaths normalize to exact package names and type-only/builtin imports are ignored");
  assert.equal(rootA.unscoped, false);
  const rootAScope = unverifiedDependencyReachedByEntry(scopeRoot, "RootA.tsx", {directDependencies: [
    {name: "type-only-package", licenseVerified: false}, {name: "nested-unverified", licenseVerified: false},
  ]});
  assert.equal(rootAScope.blockedDependency.name, "nested-unverified", "a nested local import scopes the matching unverified package to this entrypoint");
  const safeScope = unverifiedDependencyReachedByEntry(scopeRoot, "RootSafe.tsx", {directDependencies: [
    {name: "nested-unverified", licenseVerified: false},
  ]});
  assert.equal(safeScope.blockedDependency, null, "unrelated entrypoints remain eligible");
  const typeOnlyScope = unverifiedDependencyReachedByEntry(scopeRoot, "RootA.tsx", {directDependencies: [
    {name: "type-only-package", licenseVerified: false},
  ]});
  assert.equal(typeOnlyScope.blockedDependency, null, "type-only packages do not enter the runtime import closure");
  const dynamicScope = unverifiedDependencyReachedByEntry(scopeRoot, "RootDynamic.tsx", {directDependencies: [
    {name: "not-statically-named-package", licenseVerified: false},
  ]});
  assert.equal(dynamicScope.scope.unscoped, true);
  assert.equal(dynamicScope.blockedDependency.name, "not-statically-named-package", "non-literal dynamic imports use the whole-source licence rule");

  const licenseFixtureRoot = path.join(w782Temp, "license-project");
  const licenseSourceRoot = path.join(w782Temp, "license-source");
  fs.mkdirSync(path.join(licenseFixtureRoot, "build/config"), {recursive: true});
  fs.cpSync(path.join(projectRoot, "build/tools/fixtures/w782b/license"), licenseSourceRoot, {recursive: true});
  const fixtureLicenseText = "Fixture accepted licence text.\n";
  const fixtureLicenseHash = crypto.createHash("sha256").update(fixtureLicenseText).digest("hex");
  write(licenseFixtureRoot, "build/config/licence_grants.json", {schemaVersion: 1, grants: [{
    id: "fixture-exact-package-grant", npmPackages: ["fixture-granted-dep", "fixture-versioned-dep"], npmVersions: ["1.2.3"],
    licenseId: "LicenseRef-Fixture", licenseFieldPattern: "^SEE LICENSE IN LICENSE\\.md$", licenseTextSha256: fixtureLicenseHash,
  }]});
  const licenseSpawnCalls = [];
  const licenseSpawn = (command, args, options) => {
    licenseSpawnCalls.push([...args]);
    assert.equal(options.shell, false);
    if (args.includes("--version")) return {status: 0, stdout: "11.6.2\n", stderr: ""};
    assert.deepEqual(args.slice(-2), ["ci", "--ignore-scripts"]);
    const manifest = JSON.parse(fs.readFileSync(path.join(options.cwd, "package.json"), "utf8"));
    for (const [name, version] of Object.entries(manifest.dependencies || {})) {
      const packageRoot = path.join(options.cwd, "node_modules", ...name.split("/"));
      fs.mkdirSync(packageRoot, {recursive: true});
      fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({name, version}));
      fs.writeFileSync(path.join(packageRoot, "LICENSE.md"), fixtureLicenseText);
    }
    return {status: 0, stdout: "", stderr: ""};
  };
  const grantMetadata = async url => {
    const parts = new URL(url).pathname.split("/").filter(Boolean);
    const version = parts.at(-1), packageName = parts[0].startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
    return {json: {name: packageName, version, license: "SEE LICENSE IN LICENSE.md"}, sha256: "c".repeat(64)};
  };
  const granted = await prepareRemotionSourceDependencies({root: licenseFixtureRoot,
    source: source("w782b-grant-fixture", "npm"), sourceRoot: licenseSourceRoot, spawn: licenseSpawn,
    fetchJson: grantMetadata, installStateRoot: path.join(w782Temp, "license-install-state")});
  assert.equal(granted.status, "ready", "unverified package rows do not prevent locked installation");
  assert.ok(licenseSpawnCalls.some(args => args.includes("ci")), "npm ci runs even when some direct packages remain unverified");
  const grantedDecision = granted.record.directDependencies.find(row => row.name === "fixture-granted-dep");
  assert.equal(grantedDecision.licenseVerified, true, "an exact package/version/field grant also verifies its installed licence text hash");
  assert.equal(grantedDecision.licenseTextEvidence.startsWith("LICENSE.md#sha256="), true);
  const strangerDecision = granted.record.directDependencies.find(row => row.name === "fixture-license-stranger");
  assert.equal(strangerDecision.licenseVerified, false, "matching licence text alone grants no package-name wildcard");
  const versionDecision = granted.record.directDependencies.find(row => row.name === "fixture-versioned-dep");
  assert.equal(versionDecision.licenseVerified, false, "a grant with npmVersions rejects a different exact lock version");
  const grantedLicenseFile = path.join(licenseSourceRoot, "node_modules/fixture-granted-dep/LICENSE.md");
  fs.writeFileSync(grantedLicenseFile, "tampered licence text.\n");
  const hashMismatch = await prepareRemotionSourceDependencies({root: licenseFixtureRoot,
    source: source("w782b-grant-fixture", "npm"), sourceRoot: licenseSourceRoot,
    spawn: (_command, args) => args.includes("--version") ? {status: 0, stdout: "11.6.2\n", stderr: ""} : {status: 1},
    fetchJson: grantMetadata, installStateRoot: path.join(w782Temp, "license-install-state")});
  assert.equal(hashMismatch.record.directDependencies.find(row => row.name === "fixture-granted-dep").licenseVerified, false,
    "a cached install is rechecked and a changed licence hash becomes unverified");
  fs.rmSync(grantedLicenseFile);
  const missingLicense = await prepareRemotionSourceDependencies({root: licenseFixtureRoot,
    source: source("w782b-grant-fixture", "npm"), sourceRoot: licenseSourceRoot,
    spawn: (_command, args) => args.includes("--version") ? {status: 0, stdout: "11.6.2\n", stderr: ""} : {status: 1},
    fetchJson: grantMetadata, installStateRoot: path.join(w782Temp, "license-install-state")});
  assert.equal(missingLicense.record.directDependencies.find(row => row.name === "fixture-granted-dep").licenseVerified, false,
    "a missing installed licence text file becomes unverified");

  const unlicenseAsset = await cdnPackageLicense("https://cdn.jsdelivr.net/npm/fixture-public-domain@1.0.0/dist/index.js", {
    fetchJson: async () => ({json: {name: "fixture-public-domain", version: "1.0.0", license: "Unlicense"}, sha256: "d".repeat(64)}),
  });
  assert.equal(unlicenseAsset.license, "Unlicense", "Unlicense is allowed for version-pinned npm CDN assets");

  const provenance = {lockfileKind: "bun.lock", lockfileSha256: "b".repeat(64), installer: "bun", installerVersion: "1.4.3"};
  assert.deepEqual(remotionCatalogRow({id: "w782-provenance", kind: "remotion-sidecar", propsSchema: {properties: {}}, dependencyInstall: provenance}).dependencyInstall, provenance,
    "catalog rows retain dependency install provenance");
  process.stdout.write("W782b exact package/version/text-hash grants, per-entry static import scoping, dynamic-import fallback, locked installs, and Unlicense CDN handling passed.\n");
} finally {
  removeTempDirSafe(w782Temp);
}
