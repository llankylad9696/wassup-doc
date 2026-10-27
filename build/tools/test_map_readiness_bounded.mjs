#!/usr/bin/env node
// map-readiness-bounded (W785, user-approved 2026-10-27): a map treatment never waits unbounded for MapLibre's `load` event, registers
// with the HyperFrames maplibre adapter only once ready, exposes its real readiness to window.__hf.buildReady, and fails with a
// map-specific window.__hfStartupError instead of a generic 180 s "zero duration" timeout.
import assert from "node:assert/strict";
import {mapRuntimeTimeline} from "../treatments/map-common.mjs";

const script = mapRuntimeTimeline({
  selector: "#map-root", rootId: "map-root", mode: "locator", duration: 4,
  params: {styleFile: "style.json", pmtilesFile: "basemap.pmtiles", wideCamera: {center: [0, 0], zoom: 1}, targetCamera: {center: [1, 1], zoom: 3}},
  theme: {water: "#000", land: "#111", road: "#222", accent: "#f00", displayFont: "Inter"},
});

assert.doesNotMatch(script, /map\.once\("load",resolve\)/, "no unbounded wait for the MapLibre load event");
for (const event of ["load", "styledata", "sourcedata", "idle"]) assert.ok(script.includes(`"${event}"`), `readiness rechecks on ${event}`);
assert.match(script, /isStyleLoaded\(\)/, "style readiness is checked");
assert.match(script, /areTilesLoaded\(\)/, "tile readiness is checked");
assert.match(script, /setRealTimeout\(tick,250\)/, "readiness polls on real time");
assert.match(script, /},20000\);/, "one recovery step at 20 s");
assert.match(script, /not ready after 60s/, "a bounded, map-specific failure at 60 s");
assert.match(script, /"map treatment "\+__wdData\.rootId\+" not ready/, "the failure names the map");

const ready = script.indexOf("not ready after 60s"), register = script.indexOf("(window.__hfMaplibre ||= []).push(map)");
assert.ok(register > ready, "the map joins window.__hfMaplibre only after its bounded readiness");
assert.equal(script.split("(window.__hfMaplibre ||= []).push(map)").length - 1, 1, "registered exactly once");

assert.doesNotMatch(script, /buildReady\["map-"\+__wdData\.rootId\]=Promise\.resolve\(\)/, "buildReady reflects the real map readiness");
assert.match(script, /buildReady\["map-"\+__wdData\.rootId\]=__wdBuild/, "buildReady is the bounded readiness promise");
assert.match(script, /window\.__hfStartupError="\[map-treatment\] "/, "a map failure surfaces as the engine startup error");
console.log("test_map_readiness_bounded: PASS");
