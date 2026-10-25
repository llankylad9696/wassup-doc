import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {fileURLToPath} from "node:url";
import {compareUpstreamToMap, makeMap} from "./ecosystem_census.mjs";
import {classifyRepositoryLicenseText, nonInstallableReason, sourceRecords} from "./lib/ecosystem_sources.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const generatedAt = "2026-10-25T12:00:00.000Z";
assert.equal(classifyRepositoryLicenseText("MIT License\nPermission is hereby granted, free of charge, to any person obtaining a copy.\nThe above copyright notice and this permission notice shall be included in all copies."), "MIT", "MIT LICENSE file text resolves to MIT");
assert.equal(nonInstallableReason({ecosystem:"remotion", kind:"template", title:"Remotion Bits item", url:"https://remotion-bits.dev/items/example", repository:"https://github.com/av/remotion-bits"}), null, "a site listing with an identified source repository remains installable");
const fixture = {
  generatedAt,
  sources:[{name:"fixture", url:"https://fixture.invalid/catalog.json", fetchedAt:generatedAt}],
  hyperframesRegistry:[
    {name:"light-sweep-pass", type:"component", title:"Light Sweep Pass", description:"A deterministic light sweep transition.", tags:["transition"], license:"Apache-2.0", url:"https://hyperframes.app/catalog/components/light-sweep-pass"},
    {name:"fixture-new-block", type:"block", title:"Fixture New Block", description:"A new upstream chart scene.", tags:["chart"], license:"Apache-2.0", url:"https://hyperframes.app/catalog/blocks/fixture-new-block"},
  ],
  hyperframesCli:[], hyperframesSkills:[], hyperframesMediaTools:[],
  remotionResources:[{
    title:"RenderComp Free", section:"Templates", license:"MIT", url:"https://github.com/RenderComp/free-remotion-templates",
    sourceFetchedAt:generatedAt,
    children:[{name:"KPI Counter", title:"KPI Counter", description:"An animated metric counter.", license:"MIT", url:"https://github.com/RenderComp/free-remotion-templates/tree/main/src/components/kpi-counter", sourceFetchedAt:generatedAt}],
  },
    {name:"fixture-mit-repository", title:"Fixture MIT Repository", section:"Community", description:"Reusable transition sample.", tags:["transition"], license:"MIT", licenseEvidence:"https://github.com/fixture/mit-repository/blob/abc/LICENSE", url:"https://github.com/fixture/mit-repository", sourceFetchedAt:generatedAt},
    {name:"fixture-no-license-repository", title:"Fixture No License Repository", section:"Community", description:"Reusable transition sample.", tags:["transition"], license:"NONE", licenseBasis:"NO-LICENCE (user risk accepted 2026-10-25)", licenseEvidence:"https://github.com/fixture/no-license/commit/abc (no LICENSE file or package.json)", url:"https://github.com/fixture/no-license", sourceFetchedAt:generatedAt},
    {name:"fixture-nc-repository", title:"Fixture NC Repository", section:"Community", license:"CC-BY-NC-4.0", licenseEvidence:"https://github.com/fixture/nc-repository/blob/abc/LICENSE", url:"https://github.com/fixture/nc-repository", sourceFetchedAt:generatedAt},
    {name:"fixture-saas-product", title:"Fixture SaaS Product", section:"Products", license:"UNKNOWN", url:"https://fixture-saas.invalid/", sourceFetchedAt:generatedAt},
  ],
  remotionElements:[
    {name:"fixture-element", title:"Fixture Element", category:"Transitions", collection:"Remotion Elements", license:"Remotion license (terms apply)", url:"https://www.remotion.dev/elements/transitions/fixture-element", sourceFetchedAt:generatedAt},
  ],
  remotionPackages:[
    {name:"@remotion/bundler", title:"@remotion/bundler", description:"Bundle compositions from Node.js", license:"Remotion License", url:"https://www.remotion.dev/docs/bundler"},
    {name:"@remotion/fixture-unplanned", title:"@remotion/fixture-unplanned", description:"Fixture API package", license:"MIT", url:"https://www.remotion.dev/docs/fixture"},
    {name:"@remotion/fixture-unknown-license", title:"@remotion/fixture-unknown-license", description:"Fixture package with unknown license", license:"UNKNOWN", url:"https://www.remotion.dev/docs/fixture-unknown"},
    {name:"@remotion/fixture-unlicensed", title:"@remotion/fixture-unlicensed", description:"Fixture package without a declared license", license:"UNLICENSED", url:"https://www.remotion.dev/docs/fixture-unlicensed"},
  ],
  remotionSkills:[
    {name:"remotion-maps", title:"remotion-maps", description:"Map animations", license:"MIT", url:"https://www.remotion.dev/docs/ai/skills"},
  ],
};

const records = sourceRecords(fixture);
assert.ok(records.every(row => row.ecosystem && row.kind && row.title));
const map = makeMap({sources:fixture, root:ROOT, generatedAt});
const find = fragment => map.capabilities.find(row => row.id.includes(fragment));
assert.equal(find("hyperframes:component:light-sweep-pass")?.engineStatus, "INTEGRATED", "adopted HyperFrames treatment is integrated");
assert.equal(find("hyperframes:block:fixture-new-block")?.engineStatus, "INTAKE", "the open W751 registry intake names future registry items");
assert.equal(find("remotion:package:remotion-bundler")?.engineStatus, "INTAKE", "W755 names the Remotion bundler package");
assert.equal(find("remotion:package:remotion-fixture-unplanned")?.engineStatus, "GAP", "a known-license package absent from engine routes and open orders is a gap");
assert.equal(find("remotion:package:remotion-fixture-unknown-license")?.engineStatus, "GAP", "the Remotion grant clears official packages despite unknown registry metadata");
assert.equal(find("remotion:package:remotion-fixture-unknown-license")?.licenceBasis, "remotion-free-license");
assert.equal(find("remotion:package:remotion-fixture-unlicensed")?.engineStatus, "GAP", "the Remotion grant clears packages marked UNLICENSED in npm metadata");
assert.equal(find("remotion:package:remotion-fixture-unlicensed")?.licenceBasis, "remotion-free-license");
assert.equal(find("remotion:template:kpi-counter")?.engineStatus, "INTAKE", "a named third-party collection item inherits its collection intake order");
assert.equal(find("remotion:template:kpi-counter")?.url, "https://github.com/RenderComp/free-remotion-templates/tree/main/src/components/kpi-counter", "individual library items retain their own URL");
assert.notEqual(find("remotion:template:fixture-element")?.engineStatus, "GAP-LICENCE", "official Remotion Elements under the Remotion license are cleared by the Free License grant");
assert.equal(find("remotion:template:fixture-element")?.licenceBasis, "remotion-free-license");
assert.equal(find("remotion:skill:remotion-maps")?.licenceBasis, "remotion-free-license", "the grant covers official Remotion skills");
assert.equal(find("remotion:template:fixture-mit-repository")?.engineStatus, "INTAKE", "a permissive repository licence is cleared and follows existing intake rules");
assert.equal(find("remotion:template:fixture-nc-repository")?.engineStatus, "GAP-LICENCE", "non-commercial repository terms remain blocked");
assert.equal(find("remotion:template:fixture-no-license-repository")?.engineStatus, "GAP", "a no-licence repository is risk-accepted without changing its licence");
assert.equal(find("remotion:template:fixture-no-license-repository")?.licence, "NONE");
assert.equal(find("remotion:template:fixture-no-license-repository")?.licenceBasis, "NO-LICENCE (user risk accepted 2026-10-25)");
assert.match(find("remotion:template:fixture-no-license-repository")?.licenceEvidence || "", /github\.com\/fixture\/no-license/);
assert.equal(find("remotion:integration:fixture-saas-product")?.engineStatus, "NOT-INSTALLABLE", "SaaS rows are reclassified outside licence gaps");
const mitIndex = map.capabilities.findIndex(row => row.id === "remotion:template:fixture-mit-repository");
const noLicenseIndex = map.capabilities.findIndex(row => row.id === "remotion:template:fixture-no-license-repository");
assert.equal(find("remotion:template:fixture-mit-repository")?.licenceSelectionPriority, 0);
assert.equal(find("remotion:template:fixture-no-license-repository")?.licenceSelectionPriority, 1);
assert.ok(mitIndex < noLicenseIndex, "licensed equivalent ranks ahead of accepted NONE for the same beat tags");

const incompleteMap = {capabilities:map.capabilities.filter(row => row.id !== "hyperframes:block:fixture-new-block")};
const missing = compareUpstreamToMap({sources:fixture, map:incompleteMap}).missing;
assert.deepEqual(missing, ["hyperframes:block:fixture-new-block"], "--check detects an upstream capability missing from the map");

const fixtureDirectory = path.join(ROOT, "plan/orders/W757/inventory");
const fixtureSourcesPath = path.join(fixtureDirectory, `w757-test-sources-${randomUUID()}.json`);
const fixtureMapPath = path.join(fixtureDirectory, `w757-test-map-${randomUUID()}.json`);
try {
  fs.writeFileSync(fixtureSourcesPath, `${JSON.stringify(fixture)}\n`);
  fs.writeFileSync(fixtureMapPath, `${JSON.stringify(incompleteMap)}\n`);
  const checkRun = spawnSync(process.execPath, [
    path.join(ROOT, "build/tools/ecosystem_census.mjs"), "--check", "--sources", fixtureSourcesPath, "--map", fixtureMapPath,
  ], {cwd:ROOT, encoding:"utf8", windowsHide:true, timeout:30000});
  assert.equal(checkRun.status, 1, "the live --check command fails for a new upstream item missing from the map");
  assert.match(checkRun.stdout, /MISSING hyperframes:block:fixture-new-block/);
} finally {
  fs.rmSync(fixtureSourcesPath, {force:true});
  fs.rmSync(fixtureMapPath, {force:true});
}

const duplicateMap = {capabilities:[...map.capabilities, map.capabilities[0]]};
assert.ok(compareUpstreamToMap({sources:fixture, map:duplicateMap}).duplicates.length, "--check rejects duplicate capability IDs");

process.stdout.write(`W757 ecosystem census fixtures passed (${map.capabilityCount} rows).\n`);
