import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {fileURLToPath} from "node:url";
import {compareUpstreamToMap, makeMap} from "./ecosystem_census.mjs";
import {sourceRecords} from "./lib/ecosystem_sources.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const generatedAt = "2026-10-25T12:00:00.000Z";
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
  }],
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
assert.equal(find("remotion:package:remotion-fixture-unknown-license")?.engineStatus, "GAP-LICENCE", "unknown license fails closed");
assert.equal(find("remotion:package:remotion-fixture-unlicensed")?.engineStatus, "GAP-LICENCE", "unlicensed packages fail closed");
assert.equal(find("remotion:template:kpi-counter")?.engineStatus, "INTAKE", "a named third-party collection item inherits its collection intake order");
assert.equal(find("remotion:template:kpi-counter")?.url, "https://github.com/RenderComp/free-remotion-templates/tree/main/src/components/kpi-counter", "individual library items retain their own URL");
assert.equal(find("remotion:template:fixture-element")?.engineStatus, "INTAKE", "the open W755 order names the Remotion Elements collection");
assert.ok(find("remotion:skill:remotion-maps"), "Remotion skills enter the map");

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
