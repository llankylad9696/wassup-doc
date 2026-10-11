#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {TREATMENT_ID, PARAMS_SCHEMA, render, validateParams} from "../treatments/video.mjs";
import {legacyVideoFragment} from "./render_treatment_fixture.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/treatment_registry.json"), "utf8"));
const entry = registry.treatments.find(row => row.id === "video");
assert.equal(TREATMENT_ID, "video");
assert.deepEqual(entry.paramsSchema, PARAMS_SCHEMA);
assert.deepEqual(entry.renderer, {kind:"subcomposition",module:"build/treatments/video.mjs",legacyRenderer:"build/gen.mjs",active:"module"});
// Status follows the published receipt (publish_treatment_qualification owns it), not a frozen literal.
{const receipt=JSON.parse(fs.readFileSync(path.join(ROOT,"build/qualification/treatments/receipts/video.json"),"utf8"));
assert.equal(entry.status, receipt.verdict === "PASS" ? "qualified" : "blocked");
if (entry.status === "blocked") assert.deepEqual(entry.qualificationRefs, []); else assert.ok(entry.qualificationRefs.length > 0);}

const input = {
  params: {hostId:"fixture_vid",fit:"cover",trackIndex:2,treatmentAttrs:'data-treatment-id="video"'},
  media: {file:"source/fixture.mp4",sha256:"a".repeat(64),durationSec:3,sourceStart:.5,creditText:"Synthetic source"},
  beat: {id:"fixture-beat",startSec:4,durationSec:2}, canvas:{width:1920,height:1080},
};
assert.deepEqual(validateParams(input.params,input), {valid:true,errors:[]});
const fragment = render(input);
assert.match(fragment.html, /^<div class="tr-video" data-treatment="video"/);
assert.ok(fragment.html.includes(fragment.videoHostHtml));
assert.match(fragment.videoHostHtml, /class="clip storyboard-media"/);
assert.match(fragment.videoHostHtml, / muted playsinline /);
assert.match(fragment.videoHostHtml, /data-start="4\.0000" data-duration="2\.0000" data-media-offset="0\.500"/);
assert.match(fragment.videoHostHtml, /data-credit-required="true" data-credit-for="fixture_vid" data-credit-audio-policy="stripped"/);
assert.match(fragment.videoHostHtml, /object-fit:cover/);
assert.match(fragment.html, /data-credit-position="bottom-left">CREDIT: Synthetic source/);
assert.equal(fragment.assets[0].file, "source/fixture.mp4");
assert.equal(fragment.timeline, "");
assert.equal(validateParams(input.params,{...input,media:{...input.media,creditText:"",sourceStart:2}}).valid,false);
assert.equal(validateParams(input.params,{...input,media:{...input.media,creditText:undefined}}).valid,false);

// The legacy branch retains the original inline template verbatim, including its spacing
// and absence of data-media-offset. A future edit here requires a conscious baseline update.
const gen = fs.readFileSync(path.join(ROOT,"build/gen.mjs"),"utf8");
assert.match(gen, /if \(registered\.id === "video" && registered\.renderer\.active === "module"\)[\s\S]*?hosts\.push\(renderedVideo\.videoHostHtml\);[\s\S]*?} else \{\s*hosts\.push\(`<video id="\$\{id\}" class="clip storyboard-media"/);
const legacy = gen.match(/} else \{\s*hosts\.push\(`(<video id="\$\{id\}" class="clip storyboard-media"[^`]+)`\);\s*}\s*tlines\.push\(`tl\.fromTo\('#\$\{id\}'/);
assert.ok(legacy, "storyboard video legacy host must remain inline");
assert.equal(legacy[1], '<video id="${id}" class="clip storyboard-media" data-storyboard-media="true" data-storyboard-beat="${esc(b.id)}" ${creditAttrs} ${treatmentAttrs} src="${esc(asset)}" muted playsinline data-start="${cursor.toFixed(4)}" data-duration="${dur.toFixed(4)}" data-track-index="2" style="position:absolute;left:0;top:0;width:1920px;height:1080px;${framedFit(asset)};z-index:6;"></video>');
const baseline = legacyVideoFragment({media:{file:"source/fixture.mp4",sha256:"a".repeat(64),creditText:"CREDIT: Synthetic source"}}, {id:"fixture-beat",startSec:4,durationSec:2});
assert.match(baseline.html, /muted playsinline data-start="4\.0000" data-duration="2\.0000" data-track-index="2"/);
assert.doesNotMatch(baseline.html, /data-media-offset/);
assert.match(baseline.html, /data-credit-audio-policy="stripped"/);
console.log("video treatment contract PASS");
