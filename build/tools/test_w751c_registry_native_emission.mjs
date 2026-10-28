import { HYPERFRAMES_VERSION } from "./lib/hyperframes_version.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {compileP10CatalogGenericTreatment} from "./p10_lock_compile.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w751c-registry-native-"));

function write(file, contents) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, contents);
}

function compileFixture({name, type, filename, html}) {
  const itemHash = sha(`${name}@${HYPERFRAMES_VERSION}:${html}`), pin = HYPERFRAMES_VERSION;
  const relative = `compositions/${type === "component" ? "components/" : ""}${filename}`;
  const cacheDir = path.join(tempRoot, "build/runtime/catalog-cache", `${name}@${itemHash}`);
  const cachedHtml = path.join(cacheDir, relative);
  write(cachedHtml, html);
  const fileHash = sha(fs.readFileSync(cachedHtml));
  const media = {
    treatmentId: `catalog:${name}`,
    treatmentParams: {text: {title: `Bound ${name}`}},
    brandTokens: {brand: "#16324f", accent: "#f2a900"},
    catalogItem: {
      id: `catalog:${name}`, version: pin, tier: "catalog", brandTokens: {brand: "#16324f", accent: "#f2a900"},
      registry: {pin, itemHash, type, files: [{path: relative, sha256: fileHash}]},
    },
  };
  const episodeRoot = path.join(tempRoot, "build/runtime/pipeline/EPFIX");
  const chapterDir = path.join(episodeRoot, "chapters", "CHFIX");
  const result = compileP10CatalogGenericTreatment({root: tempRoot, media, episodeRoot, chapterDir, beatId: `beat-${name}`, startSec: 1.25, durationSec: 2.5, track: 7, width: 1280, height: 720});
  assert.equal(result.verification.status, "verified");
  assert.equal(result.verification.verified, 1);
  assert.match(result.chapterHtml, /connect-src 'none'/, "catalog chapter carries the isolation CSP");
  assert.match(result.markup, /data-start="1\.2500" data-duration="2\.5000" data-track-index="7" data-width="1280" data-height="720"/);
  assert.ok(result.markup.includes(`data-catalog-item-version="${HYPERFRAMES_VERSION}"`));
  if (type === "block") assert.match(result.markup, /data-composition-src="\.\.\/\.\.\/catalog\//);
  else {
    assert.match(result.markup, /generic-catalog-component/);
    assert.match(result.markup, /data-composition-src="compositions\/fixture-component-[a-f0-9]+\.html"/);
    assert.doesNotMatch(result.markup, /Bound fixture-component|--brand-brand/);
    assert.equal(result.componentScenePath, result.src);
    const scene = fs.readFileSync(path.join(tempRoot,"build/runtime/pipeline/EPFIX/chapters/CHFIX",result.componentScenePath),"utf8");
    assert.match(scene, /^<template>[\s\S]*Bound fixture-component/);
    assert.match(scene, /--brand-brand:#16324f/);
    assert.match(result.timeline, /window\.__timelines\[sceneId\]=tl/);
  }
  return result;
}

const block = compileFixture({
  name: "fixture-block", type: "block", filename: "fixture-block.html",
  html: `<!doctype html><html><head></head><body><template><div data-composition-id="fixture-block"><p data-hf-slot="text:title">{{text.title}}</p></div></template></body></html>`,
});
const component = compileFixture({
  name: "fixture-component", type: "component", filename: "fixture-component.html",
  html: `<div class="fixture-component"><span data-hf-slot="text:title">{{text.title}}</span></div><style>.fixture-component{color:var(--brand,#fff)}</style><script>window.__timelines=window.__timelines||{};window.__timelines["fixture-component"]=gsap.timeline({paused:true});</script>`,
});
assert.equal(block.type, "block");
assert.equal(component.type, "component");

// Director 2026-10-25: the W69 ports stay on their engine renderers; a registry demo component does not bind our media (push-in
// rendered its own placeholder card instead of the still), so ports switch only through slot binding plus visual QA.
console.log("test_w751c_registry_native_emission: PASS (P10 catalog-generic block and component verified)");
