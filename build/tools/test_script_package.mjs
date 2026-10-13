import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {FIXTURE_EPISODE_RE} from "./lib/fixture_episode.mjs";
import {convertRetainedScript, validateScriptPackage, writeScriptPackageAtomic} from "./lib/script_package.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const scriptText = "# Hoover Dam\r\n\r\nConstruction workers excavate the Hoover Dam site.\r\n";
const episode = `EP9${String(Date.now()%100).padStart(2,"0")}`;
assert.match(episode,FIXTURE_EPISODE_RE);
const beats = {episode, beats: [{id: "workers", narration: "Construction workers excavate the Hoover Dam site.", sectionStart: true, sectionTitle: "The workers", claimIds: ["claim-workers"], entityIds: ["construction-workers"], dateIds: ["dam-era"], placeIds: ["dam-site"], actionIds: ["excavate"], sourceIds: ["source-dam"], negativeContextIds: ["avoid-anachronisms"]}]};
const records = {
  claims: [{claimId: "claim-workers", text: "Construction workers worked at the Hoover Dam site during construction.", sourceRefIds: ["source-dam"]}],
  entities: [{entityId: "construction-workers", name: "Construction workers", type: "group"}, {entityId: "office-workers", name: "Office workers", type: "group", conflictsWith: ["construction-workers"]}],
  aliases: [{aliasId: "workers-alias", entityId: "construction-workers", value: "Hoover workers"}],
  dates: [{dateId: "dam-era", label: "Hoover Dam construction", startYear: 1931, endYear: 1936}],
  places: [{placeId: "dam-site", label: "Hoover Dam site"}],
  actions: [{actionId: "excavate", label: "Excavate"}, {actionId: "pour-concrete", label: "Pour concrete"}],
  sourceRefs: [{sourceRefId: "source-dam", url: "https://example.org/hoover", title: "Hoover Dam construction history", accessedAt: "2026-10-02"}],
  pronunciations: [{term: "Hoover Dam", pronunciation: "HOO-ver dam", locale: "en-GB", entityId: "construction-workers"}],
  negativeContext: [{negativeContextId: "avoid-anachronisms", mustAvoid: ["office workers", "modern equipment"]}],
};
const pkg = convertRetainedScript({scriptText, beats, ...records, standards: {status: "PASS"}});
assert.equal(pkg.scriptText, scriptText, "retained prose remains byte-for-byte unchanged");
assert.equal(pkg.scriptHash, crypto.createHash("sha256").update(scriptText, "utf8").digest("hex"));
assert.deepEqual(pkg.chapters.map(row => row.beatIds).flat(), ["workers"]);
assert.deepEqual(pkg.beats[0].entityIds, ["construction-workers"]);
assert.deepEqual(pkg.dates[0], {dateId: "dam-era", label: "Hoover Dam construction", startYear: 1931, endYear: 1936});
assert.deepEqual(pkg.actions.map(row => row.label), ["Excavate", "Pour concrete"]);
assert.deepEqual(pkg.negativeContext[0].mustAvoid, ["office workers", "modern equipment"]);
assert.equal(validateScriptPackage(pkg).valid, true);
const retainedShapes = convertRetainedScript({scriptText, beats, ...records,
  claims: [{id: "claim-workers", claim: records.claims[0].text, sourceIds: ["source-dam"]}],
  sourceRefs: [{id: "source-dam", url: "https://example.org/hoover", title: "Hoover Dam construction history", accessedAt: "2026-10-02"}],
  pronunciations: [{term: "Hoover Dam", ipaOrPhonetic: "HOO-ver dam", note: "retained legacy note"}], standards: {status: "PASS"}});
assert.equal(retainedShapes.pronunciations[0].pronunciation, "HOO-ver dam");
assert.equal(retainedShapes.claims[0].sourceRefIds[0], "source-dam");

const keywordOnly = structuredClone(pkg);
keywordOnly.beats[0].entityIds = [];
const keywordErrors = validateScriptPackage(keywordOnly).errors;
assert(keywordErrors.some(error => error.code === "KEYWORD_ONLY_CONTEXT"));

const conflict = structuredClone(pkg);
conflict.beats[0].entityIds.push("office-workers");
const conflictErrors = validateScriptPackage(conflict).errors;
assert(conflictErrors.some(error => error.code === "CONTEXT_CONFLICT"));

const noStandards = convertRetainedScript({scriptText, beats, ...records});
assert.equal(noStandards.standardsStatus, "BLOCKED");
assert.equal(validateScriptPackage(noStandards).valid, true);
assert(validateScriptPackage(noStandards, {requireStandards: true}).errors.some(error => error.code === "MISSING_FIELD"));
const editedWithoutStandards = structuredClone(pkg);
editedWithoutStandards.standardsStatus = "BLOCKED";
assert.equal(validateScriptPackage(editedWithoutStandards, {requireStandards:true}).valid, false,
  "W545 final script revalidation refuses an edit lacking channel standards approval");
for(const status of ["FAIL","PENDING"]){
  const edited=structuredClone(pkg);edited.standardsStatus=status;
  assert.equal(validateScriptPackage(edited,{requireStandards:true}).valid,false,
    `W545 final script refuses ${status} standards even when an evidence field exists`);
}
const unsupportedClaim=structuredClone(pkg);unsupportedClaim.claims[0].sourceRefIds=[];
assert.equal(validateScriptPackage(unsupportedClaim,{requireStandards:true}).valid,false,
  "W545 final script refuses a claim without bound source evidence");

const missing = structuredClone(pkg);
delete missing.sourceRefs;
assert(validateScriptPackage(missing).errors.some(error => error.code === "MISSING_FIELD"));

const tempRoot = makeTestTempDir("script-package-v2-");
try {
  const output = writeScriptPackageAtomic({root: tempRoot, episode, package: pkg});
  assert.equal(path.relative(tempRoot, output), path.join("scripts", episode, "script_package.v2.json"));
  assert.deepEqual(JSON.parse(fs.readFileSync(output, "utf8")), pkg);
} finally { removeTempDirSafe(tempRoot); }

const schema = JSON.parse(fs.readFileSync(new URL("../schemas/ScriptPackageV2.schema.json", import.meta.url), "utf8"));
assert.equal(schema.title, "ScriptPackageV2");
assert.equal(schema.additionalProperties, false);
assert(schema.required.includes("standardsStatus"));
console.log("test_script_package: PASS");
