#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { loadTreatmentRegistry, loadTreatmentRenderer, renderTreatmentFragment, stageTreatmentFragmentAssets } from "./lib/treatment_registry.mjs";
import { computeRegistryHash } from "./lib/capability_registry.mjs";
import { renderHyperFramesGpu } from "./lib/hyperframes_render_wrapper.mjs";
import { resolveHyperframesBinaries } from "./lib/hyperframes_binaries.mjs";
import { assertFixtureEpisode, FIXTURE_RANGE_LABEL } from "./lib/fixture_episode.mjs";
import {caseContentSha256, identityCss, runTreatmentFixtureQa} from "./lib/treatment_fixture_qa.mjs";
import {treatmentGateToolSha} from "./lib/treatment_check_gate.mjs";
import { COMPARISON_COLOR_SPACE } from "../treatments/catalog_adopted.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
// One stable fixture root (as render_treatment_fixture.mjs): a module-level mkdtemp leaked a ~30 MB %TEMP% dir on every import,
// including each test run. Each build clears its project and contact sheets first; fixture runs are serial.
export const PROTO_ROOT = path.join(os.tmpdir(), "wassupdoc-catalog-fixture");
fs.mkdirSync(PROTO_ROOT, { recursive: true });
const PROJECT = path.join(PROTO_ROOT, "catalog_fixture_project");
const FRAME_DIR = path.join(PROJECT, "frames");
const CONTACT_DIR = path.join(PROTO_ROOT, "contact-sheets");
const FPS = 2;
const DURATION = 6;
const FIXTURE_EPISODE = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1), "build catalog fixture inputs");
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const usFixtureFile = path.join(ROOT, "build", "fixtures", "maps", "us", "lower48_50m.json");
const usFixture = JSON.parse(fs.readFileSync(usFixtureFile, "utf8"));
const usFixtureSha = sha(fs.readFileSync(usFixtureFile));
const { ffmpegPath } = resolveHyperframesBinaries(ROOT);

function write(file, content) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); }

async function normalizedAlphaBounds(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let left = info.width, top = info.height, right = -1, bottom = -1;
  for (let y = 0; y < info.height; y += 1) for (let x = 0; x < info.width; x += 1) {
    if (data[(y * info.width + x) * info.channels + 3] > 0) {
      left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
    }
  }
  if (right < left || bottom < top) throw new Error("catalog fixture foreground cutout has no non-transparent pixels");
  return { x: left / info.width, y: top / info.height, w: (right - left + 1) / info.width, h: (bottom - top + 1) / info.height };
}

async function padCameraSourceSet({ source, depthMap, foreground, prefix }) {
  const foregroundBounds = await normalizedAlphaBounds(foreground.file);
  const metadata = await Promise.all([source.file, depthMap.file, foreground.file].map(file => sharp(file).metadata()));
  if (metadata.some(image => !image.width || !image.height)) throw new Error("camera fixture source set contains an image with missing dimensions");
  const horizontalScale = Math.max(1, foregroundBounds.w / .7);
  const verticalScale = Math.max(1, foregroundBounds.h / .7);
  const { width: sourceWidth, height: sourceHeight } = metadata[0];
  const sourcePixels = await sharp(source.file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const channels = sourcePixels.info.channels;
  const edgeTotals = [0, 0, 0];
  let edgeSamples = 0;
  const addEdge = (x, y) => {
    const offset = (y * sourceWidth + x) * channels;
    for (let channel = 0; channel < 3; channel += 1) edgeTotals[channel] += sourcePixels.data[offset + channel];
    edgeSamples += 1;
  };
  for (let x = 0; x < sourceWidth; x += 1) { addEdge(x, 0); addEdge(x, sourceHeight - 1); }
  for (let y = 1; y < sourceHeight - 1; y += 1) { addEdge(0, y); addEdge(sourceWidth - 1, y); }
  const edgeMean = { r: Math.round(edgeTotals[0] / edgeSamples), g: Math.round(edgeTotals[1] / edgeSamples), b: Math.round(edgeTotals[2] / edgeSamples), alpha: 1 };
  const padded = {};
  for (const [index, [name, asset, background]] of [
    ["source", source, edgeMean],
    ["depthMap", depthMap, { r: 0, g: 0, b: 0, alpha: 1 }],
    ["foreground", foreground, { r: 0, g: 0, b: 0, alpha: 0 }],
  ].entries()) {
    const { width, height } = metadata[index];
    const horizontalPadding = Math.ceil(width * (horizontalScale - 1));
    const verticalPadding = Math.ceil(height * (verticalScale - 1));
    const left = Math.ceil(horizontalPadding / 2), right = Math.floor(horizontalPadding / 2);
    const top = Math.ceil(verticalPadding / 2), bottom = Math.floor(verticalPadding / 2);
    const file = path.join(PROTO_ROOT, `${prefix}-${name}-padded.png`);
    await sharp(asset.file).extend({ left, right, top, bottom, background }).resize(width, height, { fit: "fill" }).png().toFile(file);
    padded[name] = { file, relative: path.basename(file), sha256: sha(fs.readFileSync(file)) };
  }
  const bounds = await normalizedAlphaBounds(padded.foreground.file);
  if (bounds.w > .70 || bounds.h > .70) throw new Error(`padded camera fixture subject exceeds 70% of frame (${bounds.w.toFixed(4)} x ${bounds.h.toFixed(4)})`);
  return { ...padded, target: bounds };
}

function stageCatalogMediaFile(relative) {
  const source = path.resolve(PROTO_ROOT, relative);
  const target = path.resolve(PROJECT, relative);
  if (!target.startsWith(`${PROJECT}${path.sep}`)) throw new Error("fixture media target escaped its composition directory");
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`fixture media source is missing: ${relative}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const sourceHash = sha(fs.readFileSync(source));
  if (!fs.existsSync(target)) fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
  if (sha(fs.readFileSync(target)) !== sourceHash) throw new Error(`fixture media staging hash mismatch: ${relative}`);
}

function stageFixtureAssetSources(fragment) {
  for (const asset of fragment.assets || []) {
    const relative = String(asset.file || "").replaceAll("\\", "/");
    if (!relative || path.isAbsolute(relative) || relative.split("/").includes("..")) throw new Error("fixture asset path must remain relative to its isolated input root");
    const source = path.resolve(ROOT, relative), target = path.resolve(PROTO_ROOT, relative);
    if (!target.startsWith(`${PROTO_ROOT}${path.sep}`)) throw new Error("fixture asset target escaped its os.tmpdir root");
    if (!fs.existsSync(target) && fs.existsSync(source) && fs.statSync(source).isFile()) {
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    }
  }
}

function fixturePayload(id, family, sourceSha, subjectSha, cameraDollyZoom) {
  const source = { sourceId: `SYNTH-${FIXTURE_EPISODE}-W69-${id}`, sourceType: family === "archival-texture" ? "archival-image" : family === "document" ? "archival-document" : ["annotation", "still-camera"].includes(family) ? "image" : "synthetic-fixture", citation: `Public-domain test still from the reviewed fixture rights record; used only for ${id} visual qualification.`, sha256: sourceSha, dateSourceId: `SYNTH-${FIXTURE_EPISODE}-W69-${id}` };
  const target = { x: .36, y: .28, w: .28, h: .38 };
  if (id === "outline-draw") target.points = [[.34, .28], [.64, .3], [.68, .54], [.4, .61]];
  const rows = [{ label: "Capacity A", value: 47, unit: "MW", sourceId: source.sourceId }, { label: "Capacity B", value: 32, unit: "MW", sourceId: source.sourceId }];
  if (id === "hw-path-text") return { source, target, pathPoints: [[.18, .76], [.44, .69], [.7, .76]], label: "Synthetic component", fontPxAt1080: 42 };
  if (family === "annotation") return { source, target, label: "Synthetic component", fontPxAt1080: 42 };
  if (family === "still-camera") {
    const depthAsset = { file: id === "camera-dolly-zoom" ? cameraDollyZoom.depthMap.relative : "synthetic-depth.svg", sha256: id === "camera-dolly-zoom" ? cameraDollyZoom.depthMap.sha256 : sha(fs.readFileSync(path.join(PROTO_ROOT, "synthetic-depth.svg"))), maskConfidence: .96 };
    const depthTreatment = ["camera-rig-depth-stack", "parallax-zoom", "parallax-unzoom", "rack-focus", "camera-dolly-zoom"].includes(id);
    const params = { source: id === "camera-dolly-zoom" ? { ...source, sha256: cameraDollyZoom.source.sha256 } : source, target, label: "Illustrative reconstruction", reconstruction: true, reconstructionLabel: "Illustrative reconstruction", cameraFovDegrees: 32, frameMarginFraction: .1, fontPxAt1080: 42, ...(depthTreatment ? { depthMap: depthAsset, foregroundFile: id === "camera-dolly-zoom" ? cameraDollyZoom.foreground.relative : "commons-public-domain-subject.png", foregroundSha256: id === "camera-dolly-zoom" ? cameraDollyZoom.foreground.sha256 : subjectSha } : {}) };
    if (id === "rack-focus") params.focusPlanes = [{ label: "Foreground test plane", sourceId: source.sourceId }, { label: "Background test plane", sourceId: source.sourceId }];
    if (id === "camera-dolly-zoom") { params.heroMoment = true; params.target = cameraDollyZoom.target; params.frameMarginFraction = .09; }
    return params;
  }
  if (family === "data-viz") {
    const claimId = `SYNTH-W69-claim-${id}`;
    source.sha256 = sha(Buffer.from(JSON.stringify({ fixtureId: `W69-${id}`, values: [47, 32, 35, 48] })));
    const dataRows = rows.map(row => ({ ...row, claimId }));
    const base = { source, claimId, label: id === "before-after-wipe" ? "Synthetic before / after" : id === "count-up" || id === "number-wheel" ? "Synthetic capacity target: 47 MW" : "Synthetic capacity trend", value: 47, unit: "MW", points: dataRows, locale: "en-US", numberFormat: { maximumFractionDigits: 2 }, durationSec: 4, easing: "power1.out", missingDataPolicy: "error", fontPxAt1080: 42 };
    if (id === "comparison-split") {
      const pairId = `${FIXTURE_EPISODE}:fixture-comparison-pair`;
      base.pairId = pairId;
      base.colorSpace = COMPARISON_COLOR_SPACE;
      base.rows = dataRows.map((row, index) => ({
        ...row,
        sourceId: `${source.sourceId}:row-${index + 1}`,
        pairId,
        sourceSha256: sha(Buffer.from(JSON.stringify({ fixtureEpisode: FIXTURE_EPISODE, id, index, value: row.value }))),
        rightsReceipt: sha(Buffer.from(JSON.stringify({ fixtureEpisode: FIXTURE_EPISODE, id, index, rights: "synthetic fixture only" }))),
      }));
      base.source.rightsReceipt = sha(Buffer.from(JSON.stringify({ fixtureEpisode: FIXTURE_EPISODE, id, rights: "synthetic fixture only" })));
    }
    if (id === "bar-chart-race") base.frames = [
      { date: "2020", dateSourceId: source.dateSourceId, rows: [{ ...dataRows[0], value: 47 }, { ...dataRows[1], value: 32 }] },
      { date: "2024", dateSourceId: source.dateSourceId, rows: [{ ...dataRows[0], value: 35 }, { ...dataRows[1], value: 48 }] },
    ];
    if (id === "before-after-wipe") {
      const pairId = `${FIXTURE_EPISODE}:fixture-before-after-pair`;
      const afterSha = sha(fs.readFileSync(path.join(PROTO_ROOT, "synthetic-same-place-later.jpg")));
      base.pairId = pairId;
      base.colorSpace = COMPARISON_COLOR_SPACE;
      base.transitionDurationSec = .5;
      base.transitionEasing = "power1.inOut";
      base.states = [
        { file: "commons-public-domain-depth-photo.jpg", sha256: sourceSha, label: "Before state", date: "2020", dateSourceId: source.dateSourceId, sourceId: `${source.sourceId}:before`, citation: source.citation, rightsReceipt: sha(Buffer.from(`${FIXTURE_EPISODE}:before:rights`)), pairId, colorSpace: COMPARISON_COLOR_SPACE, placeId: "fixture-place", viewpointId: "fixture-viewpoint", subjectId: "fixture-subject", width: 1920, height: 1080 },
        { file: "synthetic-same-place-later.jpg", sha256: afterSha, label: "After state", date: "2024", dateSourceId: source.dateSourceId, sourceId: `${source.sourceId}:after`, citation: source.citation, rightsReceipt: sha(Buffer.from(`${FIXTURE_EPISODE}:after:rights`)), pairId, colorSpace: COMPARISON_COLOR_SPACE, placeId: "fixture-place", viewpointId: "fixture-viewpoint", subjectId: "fixture-subject", width: 1920, height: 1080 },
      ];
      base.samePlaceAndAngle = true;
    }
    return base;
  }
  if (family === "map") return { source: { ...source, sourceId: usFixture.sourceId, citation: "Natural Earth admin-1 states and Colorado River centerline, public domain.", sha256: usFixtureSha }, label: id === "us-map-flow" ? "Colorado River basin · flow" : "Colorado River basin · states", geometry: { sourceId: usFixture.sourceId, sha256: usFixtureSha, credit: "Natural Earth", states: usFixture.states }, highlightedStates: ["AZ", "CA", "CO", "NV", "NM", "UT", "WY"], ...(id === "us-map-flow" ? { flow: usFixture.flow } : {}) };
  if (family === "document") return { source, target, quote: "Synthetic source text", replacement: "Synthetic revised text", label: "Synthetic source text", fontPxAt1080: 42 };
  if (family === "archival-texture") {
    const params = { source, label: "Synthetic archival frame", fontPxAt1080: 42 };
    if (id === "grade-split-reveal") {
      params.colorSpace = COMPARISON_COLOR_SPACE;
      params.states = [
        { file: "commons-public-domain-depth-photo.jpg", sha256: sourceSha, label: "Original grade", sourceId: source.sourceId, citation: source.citation, colorSpace: COMPARISON_COLOR_SPACE, rightsReceipt: sha(Buffer.from(`${FIXTURE_EPISODE}:grade:rights`)) },
        { file: "commons-public-domain-depth-photo.jpg", sha256: sourceSha, label: "Adjusted grade", sourceId: source.sourceId, citation: source.citation, colorSpace: COMPARISON_COLOR_SPACE, rightsReceipt: sha(Buffer.from(`${FIXTURE_EPISODE}:grade:rights`)) },
      ];
      params.sameSourceId = source.sourceId;
    }
    return params;
  }
  if (family === "structure") {
    const base = { source, title: "SYNTHETIC CHAPTER", label: "SYNTHETIC CHAPTER", place: "TEST PLACE", date: "20XX", fontPxAt1080: 42 };
    if (id === "pan-stations") base.stations = [
      { x: .18, y: .42, label: "North station", sourceId: source.sourceId, citation: source.citation },
      { x: .52, y: .6, label: "Works station", sourceId: source.sourceId, citation: source.citation },
      { x: .82, y: .38, label: "South station", sourceId: source.sourceId, citation: source.citation },
    ];
    if (id === "scroll-camera-story") base.chapters = [
      { title: "First synthetic stage", file: "commons-public-domain-depth-photo.jpg", sha256: sourceSha, sourceId: source.sourceId, citation: source.citation },
      { title: "Second synthetic stage", file: "synthetic-source-after.svg", sha256: sha(fs.readFileSync(path.join(PROTO_ROOT, "synthetic-source-after.svg"))), sourceId: source.sourceId, citation: source.citation },
    ];
    return base;
  }
  const axis = id === "text-match-cut" ? "text" : id === "match-cut" ? "scale" : "direction";
  return { seam: { incomingBeatId: `fixture-before-${id}`, outgoingBeatId: `fixture-after-${id}`, matchAxis: axis, direction: "forward", transitionWindowSec: id === "fade-through" ? .8 : .4, motionAligned: true, speedRatio: 1, matchEvidence: "Synthetic fixture has an aligned visual axis.", textMatch: true, exactText: "SYNTHETIC LABEL", cutAtMotionFraction: .5, resetReason: "Synthetic chapter/time reset.", ...(["cut-the-curve", "text-match-cut", "directional-wipe", "light-sweep-pass", "fade-through", "match-cut"].includes(id) ? { outgoingSubject: { label: "Outgoing address", sourceId: "SYNTH-source-address", file: "commons-public-domain-depth-photo.jpg", sha256: sourceSha }, incomingSubject: { label: "Incoming diagram", sourceId: "SYNTH-source-diagram", file: "synthetic-source-after.svg", sha256: sha(fs.readFileSync(path.join(PROTO_ROOT, "synthetic-source-after.svg"))) } } : {}) }, sparingApproval: id === "light-sweep-pass" };
}

function mimeSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080"><defs><linearGradient id="bg" x2="0" y2="1"><stop stop-color="#1d3241"/><stop offset="1" stop-color="#344b58"/></linearGradient></defs><rect width="1920" height="1080" fill="url(#bg)"/><path d="M0 850 H1920 M260 840 V250 H460 V840 M1460 840 V190 H1650 V840" fill="none" stroke="#617b87" stroke-width="26"/><rect x="750" y="360" width="440" height="260" rx="34" fill="#496b7d" stroke="#b8cbd1" stroke-width="10"/><circle cx="930" cy="490" r="112" fill="#f2a900" opacity=".76"/><path d="M1190 490 H1410 V700 H1660" fill="none" stroke="#b8cbd1" stroke-width="24"/></svg>`;
}

export async function buildCatalogAdoptedFixtureComposition({ only = null } = {}) {
  fs.rmSync(PROJECT, { recursive: true, force: true });
  fs.rmSync(CONTACT_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(PROJECT, "assets", "vendor"), { recursive: true });
  fs.mkdirSync(FRAME_DIR, { recursive: true });
  fs.mkdirSync(CONTACT_DIR, { recursive: true });
  const sourceRel = "commons-public-domain-depth-photo.jpg";
  const depthRel = "synthetic-depth.svg";
  const foregroundRel = "commons-public-domain-subject.png";
  const reviewedStill = path.join(ROOT, "build", "fixtures", "treatments", "parallax-depth", "commons-public-domain-depth-photo.jpg");
  const reviewedRights = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "fixtures", "treatments", "parallax-depth", "rights.json"), "utf8"));
  if (sha(fs.readFileSync(reviewedStill)) !== reviewedRights.materialization?.sha256 || reviewedRights.rights?.license !== "public-domain") throw new Error("catalog fixture public-domain still or rights receipt is stale");
  // Copy only when missing or different: rewriting an identical file in the stable root failed under a Windows file lock (errno -4094).
  const stagedStill = path.join(PROTO_ROOT, sourceRel);
  if (!fs.existsSync(stagedStill) || sha(fs.readFileSync(stagedStill)) !== reviewedRights.materialization.sha256) fs.copyFileSync(reviewedStill, stagedStill);
  const subjectMask = Buffer.from(`<svg width="960" height="640" xmlns="http://www.w3.org/2000/svg"><defs><filter id="soft"><feGaussianBlur stdDeviation=".7"/></filter></defs><path filter="url(#soft)" fill="white" d="M298 484 C315 458 340 410 392 375 C400 350 414 330 438 315 C446 295 452 270 455 244 C454 226 451 210 452 190 C453 138 468 88 510 76 C558 67 589 101 594 145 C600 170 600 190 610 205 C615 222 606 240 589 247 C588 259 602 267 635 273 C678 283 700 311 715 366 C729 412 715 460 689 478 C657 500 611 506 574 522 C552 534 541 545 519 546 L403 546 C376 538 350 534 329 527 C311 522 302 514 300 501 C267 542 230 544 208 530 C191 519 197 489 211 480 C231 466 256 472 278 480 Z"/></svg>`);
  await sharp(reviewedStill).resize(1920, 1080, {fit: "cover", position: "centre"}).composite([{input: await sharp(subjectMask).png().resize(1920, 1080, {fit: "cover", position: "centre"}).png().toBuffer(), blend: "dest-in"}]).png().toFile(path.join(PROTO_ROOT, foregroundRel));
  write(path.join(PROTO_ROOT, depthRel), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080"><defs><linearGradient id="d"><stop stop-color="black"/><stop offset=".5" stop-color="gray"/><stop offset="1" stop-color="white"/></linearGradient></defs><rect width="1920" height="1080" fill="url(#d)"/></svg>`);
  const subjectSha = sha(fs.readFileSync(path.join(PROTO_ROOT, foregroundRel)));
  const cameraDollyZoom = await padCameraSourceSet({
    source: { file: path.join(PROTO_ROOT, sourceRel) },
    depthMap: { file: path.join(PROTO_ROOT, depthRel) },
    foreground: { file: path.join(PROTO_ROOT, foregroundRel) },
    prefix: "camera-dolly-zoom",
  });
  write(path.join(PROTO_ROOT, "synthetic-source-after.svg"), mimeSvg().replace("#26384a", "#33495a").replace("#b8cbd1", "#f2a900").replace("x=\"1010\"", "x=\"840\""));
  // Before/after must show the SAME place at two times: the later state is the same reviewed still with a clearly different grade
  // (a fixture stand-in for real dated imagery, never an unrelated image). 2026-10-17: a composited framed picture read as an image
  // placeholder to the reviewer, so the stand-in is a grade change only.
  await sharp(reviewedStill).resize(1920, 1080, {fit: "cover", position: "centre"}).modulate({saturation: 1.45, brightness: 1.14, hue: -14}).linear(1.08, -6)
    .jpeg({quality: 88}).toFile(path.join(PROTO_ROOT, "synthetic-same-place-later.jpg"));
  for (const relative of [sourceRel, foregroundRel, depthRel, "synthetic-source-after.svg", "synthetic-same-place-later.jpg", cameraDollyZoom.source.relative, cameraDollyZoom.depthMap.relative, cameraDollyZoom.foreground.relative]) stageCatalogMediaFile(relative);
  const sourceSha = sha(fs.readFileSync(path.join(PROTO_ROOT, sourceRel)));
  const registry = loadTreatmentRegistry(ROOT);
  const registryHash = computeRegistryHash(JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/treatment_registry.json"), "utf8")));
  const qaProfilesPath = path.join(ROOT, "build/config/treatment_qa_profiles.json");
  const qaProfilesDoc = JSON.parse(fs.readFileSync(qaProfilesPath, "utf8"));
  const qaProfilesHash = sha(fs.readFileSync(qaProfilesPath));
  const approved = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/hyperframes_catalog_adopted.json"), "utf8"));
  const rows = [], css = [], timelines = [], clips = [];
  const onlyIds = only?.length ? new Set(only) : null;
  const items = onlyIds ? approved.items.filter(item => onlyIds.has(item.id)) : approved.items;
  if (onlyIds && items.length !== onlyIds.size) throw new Error(`fixture --only: unknown treatment id(s): ${[...onlyIds].filter(id => !approved.items.some(item => item.id === id)).join(", ")}`);
  for (const [index, item] of items.entries()) {
    const treatment = registry.treatments.find(row => row.id === item.id);
    if (!treatment) throw new Error(`fixture: missing treatment registry row ${item.id}`);
    const qaProfile = qaProfilesDoc.profiles?.[treatment.qaProfile];
    if (!qaProfile || !Array.isArray(qaProfile.checks) || !qaProfile.checks.length) throw new Error(`fixture: missing treatment QA profile ${treatment.qaProfile} for ${item.id}`);
    const loaded = await loadTreatmentRenderer(ROOT, treatment);
    const beat = { id: `${FIXTURE_EPISODE.toLowerCase()}-w69-${item.id}`, durationSec: DURATION, heroMoment: item.id === "camera-dolly-zoom" };
    const params = fixturePayload(item.id, item.family, sourceSha, subjectSha, cameraDollyZoom);
    const media = { mediaType: "image", sourceType: item.family === "archival-texture" ? "archival-image" : item.family === "document" ? "archival-document" : "synthetic-fixture", file: item.id === "camera-dolly-zoom" ? cameraDollyZoom.source.relative : sourceRel, sha256: item.id === "camera-dolly-zoom" ? cameraDollyZoom.source.sha256 : sourceSha };
    if (item.family === "still-camera" || item.family === "annotation" || item.family === "document" || item.family === "archival-texture") media.sourceType = item.family === "archival-texture" ? "archival-image" : item.family === "document" ? "archival-document" : "image";
    const checked = loaded.renderer.validateParams(params, { media, beat });
    if (item.id === "camera-dolly-zoom" && checked?.valid !== true) throw new Error(`camera-dolly-zoom fixture params rejected before render: ${(checked?.errors || ["validator returned no valid result"]).join("; ")}`);
    if (!checked?.valid) throw new Error(`fixture input invalid for ${item.id}: ${(checked?.errors || ["validator returned no valid result"]).join("; ")}`);
    let fragment = renderTreatmentFragment(loaded, { params, look: { palette: { ink: "#071A2B", paper: "#E7F2F5", signal: "#F2A900", muted: "#6B8794" }, typography: { body: "Inter WD", display: "Barlow Condensed WD", mono: "IBM Plex Mono WD" } }, media, beat, canvas: { width: 1920, height: 1080, fps: 30 } });
    stageFixtureAssetSources(fragment);
    fragment = stageTreatmentFragmentAssets(PROTO_ROOT, PROJECT, item.id, fragment);
    const start = index * DURATION;
    const sourceBearing = ["annotation", "still-camera", "document", "archival-texture"].includes(item.family);
    const incomingFixture = "";
    clips.push(`<section id="fixture-${item.id}" class="clip" data-catalog-fixture="${item.id}" data-source-bearing="${sourceBearing}" data-start="${start.toFixed(3)}" data-duration="${DURATION.toFixed(3)}" data-track-index="1" style="position:absolute;inset:0;width:1920px;height:1080px;overflow:hidden;background:#071A2B">${incomingFixture}${fragment.html}</section>`);
    if (fragment.css.trim()) css.push(fragment.css);
    timelines.push(`{const t0=${start.toFixed(3)};${fragment.timeline}\n}`);
    rows.push({
      id: item.id,
      family: item.family,
      qaProfile: treatment.qaProfile,
      qaChecks: qaProfile.checks,
      completenessFrame: qaProfile.completenessFrame || "final",
      legibilityFrames: qaProfile.legibilityFrames || ["final"],
      startSec: start,
      durationSec: DURATION,
      ...(item.id === "fade-through" ? { sampleOffsetSec: Math.ceil((Number(params.seam.transitionWindowSec) / 2) * FPS) / FPS } : {}),
      expectedText: fragment.qa.expectText,
      expectedElements: fragment.qa.expectElements,
      syntheticData: true,
      params,
      rendererModule: treatment.renderer?.module || null,
      // Content identity inputs (hashed once the shell is known). The catalog renderer emits one shared CSS block into every
      // fragment; only the rules that can reach #catalog-<this id> count, so editing another treatment's rule reuses this one.
      contentParts: { markup: clips.at(-1), timeline: timelines.at(-1), css: identityCss(fragment.css, { rootIdPrefix: "#catalog-", ownId: item.id }), assets: fragment.assets || [] },
    });
  }
  const gsapSource = fs.readFileSync(path.join(ROOT, "assets/vendor/gsap.min.js"), "utf8");
  const strictSafeGsap = gsapSource.replace("e((t=t||self).window=t.window||{})", "e((t=t||self).window||{})");
  if (strictSafeGsap === gsapSource) throw new Error("fixture GSAP compatibility wrapper was not found");
  write(path.join(PROJECT, "assets/vendor/gsap.min.js"), strictSafeGsap);
  const total = items.length * DURATION;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#071A2B}#stage{position:relative;width:1920px;height:1080px;overflow:hidden}.catalog-fixture-incoming{position:absolute;inset:0;background:linear-gradient(135deg,#19354a,#52717a 58%,#d2a64f)}.catalog-fixture-incoming-copy{position:absolute;left:220px;bottom:150px;display:grid;gap:18px;padding:34px 42px;background:#071a2bf2;color:#e7f2f5;font-family:Inter,sans-serif}.catalog-fixture-incoming-copy small{font:600 24px 'IBM Plex Mono WD',monospace;color:#f2a900}.catalog-fixture-incoming-copy strong{font:700 58px 'Barlow Condensed WD',sans-serif}.catalog-fixture-incoming-copy span{font:24px 'IBM Plex Mono WD',monospace}${css.join("\n")}</style></head><body><main id="stage" data-composition-id="w69-catalog-fixture" data-start="0" data-duration="${total}" data-fps="30" data-width="1920" data-height="1080">${clips.join("\n")}<script src="./assets/vendor/gsap.min.js"></script><script>(function(){var tl=window.gsap.timeline({paused:true});${timelines.join("\n")}tl.set({},{},${total});window.__timelines=window.__timelines||{};window.__timelines["w69-catalog-fixture"]=tl;if(window.__HF_RENDER_CAPTURE_MODE){const timer=window.__HF_VIRTUAL_TIME__?.originalSetTimeout||window.setTimeout.bind(window);Promise.all(Object.values(window.__hf?.buildReady||{})).then(()=>timer(()=>{tl.duration();const sections=[...document.querySelectorAll('[data-source-bearing="true"]')];for(const section of sections)if(!section.querySelector('img[src]'))throw new Error('catalog fixture source image element is missing: '+section.dataset.catalogFixture);const images=sections.flatMap(section=>[...section.querySelectorAll('img[src]')]);Promise.all(images.map(async image=>{await image.decode();if(!image.complete||image.naturalWidth<=0)throw new Error('catalog fixture source image failed decode: '+image.closest('[data-catalog-fixture]')?.dataset.catalogFixture+' '+image.currentSrc);})).then(()=>{window.dispatchEvent(new CustomEvent("hf-timelines-built"));window.__renderReady=true;});},0));}})();</script></main></body></html>`;
  // The shell is the page minus every row's own markup/CSS/timeline (base styles, vendor GSAP, stage, total duration).
  const shellSha256 = crypto.createHash("sha256").update(html.replace(css.join("\n"), "").replace(clips.join("\n"), "").replace(timelines.join("\n"), "") + strictSafeGsap).digest("hex");
  for (const row of rows) {
    row.contentSha256 = caseContentSha256({ ...row.contentParts, assetRoot: PROJECT, shellSha256 });
    delete row.contentParts;
  }
  write(path.join(PROJECT, "index.html"), html);
  return { rows, total, registryHash, qaProfilesHash };
}

function extractFrame(video, time, out) {
  const result = spawnSync(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-ss", String(time), "-i", video, "-frames:v", "1", "-pred", "mixed", "-compression_level", "9", "-y", out], { encoding: "utf8", timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0 || !fs.existsSync(out)) throw new Error(`fixture frame extraction failed at ${time}s: ${result.stderr || result.error?.message || "no output"}`);
}

async function makeSemanticContactSheet(row, video) {
  const samples = [
    {label: "10%", fraction: .1},
    {label: "50%", fraction: .5},
    {label: "90%", fraction: .9},
  ];
  const composite = [];
  for (const [index, sample] of samples.entries()) {
    const time = row.startSec + row.durationSec * sample.fraction;
    const frame = path.join(FRAME_DIR, `${row.id}-${sample.label.replace("%", "")}.png`);
    extractFrame(video, time, frame);
    composite.push({input: await sharp(frame).resize(480, 270, {fit: "cover"}).png().toBuffer(), left: index * 480, top: 40});
    const header = Buffer.from(`<svg width="480" height="40" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#071A2B"/><text x="18" y="28" fill="#fff" font-family="Arial" font-size="22" font-weight="700">${sample.label}</text></svg>`);
    composite.push({input: header, left: index * 480, top: 0});
    sample.timeSec = time;
    sample.file = frame;
    sample.frameSha256 = sha(fs.readFileSync(frame));
  }
  const output = path.join(CONTACT_DIR, `${row.id}.jpg`);
  await sharp({create: {width: 1440, height: 310, channels: 3, background: "#071A2B"}})
    .composite(composite)
    .jpeg({quality: 62, mozjpeg: true})
    .toFile(output);
  return {file: output, samples};
}

async function frameVariance(file) {
  const { data } = await sharp(file).resize(24, 14).greyscale().raw().toBuffer({ resolveWithObject: true });
  const mean = data.reduce((sum, value) => sum + value, 0) / data.length;
  return data.reduce((sum, value) => sum + (value - mean) ** 2, 0) / data.length;
}

// Gate descriptor per catalog case: root section, probes for numeric precision and marker overlap, and the outgoing/incoming
// selectors for seam transitions (every catalog seam renders both shots it joins).
const CATALOG_TRANSITIONS = {
  "cut-the-curve": {outgoing: "#catalog-cut-the-curve .catalog-curve-outgoing", incoming: "#catalog-cut-the-curve .catalog-curve-incoming"},
  "text-match-cut": {outgoing: "#catalog-text-match-cut .catalog-match-shot-outgoing", incoming: "#catalog-text-match-cut .catalog-match-shot-incoming"},
  "fade-through": {outgoing: "#catalog-fade-through .catalog-seam-outgoing", incoming: "#catalog-fade-through .catalog-seam-incoming"},
  "match-cut": {outgoing: "#catalog-match-cut .catalog-match-cut-outgoing", incoming: "#catalog-match-cut .catalog-match-cut-incoming"},
  "directional-wipe": {outgoing: "#catalog-directional-wipe .catalog-seam-outgoing", incoming: "#catalog-directional-wipe .catalog-seam-incoming"},
  "light-sweep-pass": {outgoing: "#catalog-light-sweep-pass .catalog-seam-outgoing", incoming: "#catalog-light-sweep-pass .catalog-seam-incoming"},
};
export function catalogGateDescriptor(row) {
  const descriptor = {family: row.family, rootSelector: `#fixture-${row.id}`, startSec: row.startSec, durationSec: row.durationSec, params: row.params};
  if (["count-up", "number-wheel"].includes(row.id)) descriptor.numeric = {selector: `#catalog-${row.id} .catalog-value`, target: Number(row.params?.value)};
  if (row.id === "marker-highlight") descriptor.marker = {boxSelector: "#catalog-marker-highlight .catalog-marker-highlight-fill", textSelector: "#catalog-marker-highlight .catalog-marker-highlight-text"};
  if (CATALOG_TRANSITIONS[row.id]) descriptor.transition = CATALOG_TRANSITIONS[row.id];
  return descriptor;
}

export async function buildAndRenderCatalogAdoptedFixture({ only = null } = {}) {
  const phaseMs = {}, started = Date.now(); let mark = started;
  const lap = name => { const now = Date.now(); phaseMs[name] = now - mark; mark = now; };
  const built = await buildCatalogAdoptedFixtureComposition({ only });
  lap("build");
  const video = path.join(PROTO_ROOT, "catalog-adopted-fixture.mp4");
  const render = renderHyperFramesGpu({ root: ROOT, projectDir: PROJECT, outputFile: video, fixtureTempRoot: PROTO_ROOT, fps: FPS, timeoutMs: 30 * 60 * 1000, quality: "draft" });
  lap("render");
  const results = [];
  const reviewInputs = [];
  for (const row of built.rows) {
    const raw = path.join(FRAME_DIR, `${row.id}.png`);
    const sampleOffset = Number.isFinite(row.sampleOffsetSec) ? row.sampleOffsetSec : row.id === "count-up" ? DURATION - .1 : row.id === "number-wheel" ? DURATION - 1 : ["bar-chart-race", "scroll-camera-story", "us-map-flow"].includes(row.id) ? DURATION * .75 : DURATION / 2;
    const time = row.startSec + sampleOffset;
    extractFrame(video, time, raw);
    const pixelSample = path.join(FRAME_DIR, `${row.id}-pixel-sample.jpg`);
    await sharp(raw).resize(480, 270, {fit: "cover"}).jpeg({quality: 65, mozjpeg: true}).toFile(pixelSample);
    const variance = await frameVariance(pixelSample);
    const sheet = await makeSemanticContactSheet(row, video);
    const stat = fs.statSync(sheet.file);
    // This restrained grid card is text and hairline rules only, so its nonblank floor is calibrated to the actual 480px sample.
    const nonBlankFloor = row.id === "swiss-grid" ? 4.5 : 5;
    const result = { ...row, sampleTimeSec: time, lumaVariance: Number(variance.toFixed(2)), nonBlankFloor, contactSheet: path.relative(ROOT, sheet.file).replaceAll("\\", "/"), contactSha256: sha(fs.readFileSync(sheet.file)), contactBytes: stat.size, contactFrameSamples: sheet.samples, rendered: variance >= nonBlankFloor && stat.size < 180_000 };
    results.push(result);
    reviewInputs.push({row, result, sheet});
  }
  lap("framesAndSheets");
  // Deterministic HyperFrames check gate over every case, then the pinned semantic review on the full-resolution frames (W629).
  const qa = await runTreatmentFixtureQa({
    root: ROOT, projectDir: PROJECT, episode: FIXTURE_EPISODE, qaProfileSha256: built.qaProfilesHash, gateToolSha: treatmentGateToolSha({root: ROOT}),
    cases: reviewInputs.map(({row, sheet}) => ({caseId: row.id, treatmentId: row.id, contentSha256: row.contentSha256, ...catalogGateDescriptor(row), frames: sheet.samples.map(sample => ({label: sample.label, file: sample.file, timeSec: sample.timeSec}))})),
    treatments: Object.fromEntries(reviewInputs.map(({row, result, sheet}) => [row.id, {qaProfile: row.qaProfile, rendererModule: row.rendererModule,
      profile: {checks: row.qaChecks, completenessFrame: row.completenessFrame, legibilityFrames: row.legibilityFrames},
      contactSheetFile: sheet.file, contactSheetRelative: result.contactSheet, contactSheetSha256: result.contactSha256}])),
  });
  lap("gateAndReview");
  const semanticRows = qa.rows;
  const semanticReview = {status: semanticRows.every(row => row.passed) ? "passed" : semanticRows.some(row => row.errorClass === "authorization-required") ? "authorization-required" : "failed", task: "semantic-frame-review", episode: FIXTURE_EPISODE, mayAccept: false, deterministicGate: qa.gate, wallClock: {gateMs: qa.gate.wallClockMs, reviewMs: qa.reviewWallClockMs}, framesDir: FRAME_DIR, rows: semanticRows};
  const engineCommit = execFileSync("git", ["rev-parse", "HEAD"], {cwd: ROOT, encoding: "utf8", windowsHide: true}).trim();
  const pixelsPassed = results.length === (only?.length || 46) && results.every(row => row.rendered);
  const summary = { schemaVersion: 1, generatedAt: new Date().toISOString(), status: pixelsPassed && semanticReview.status === "passed" ? "passed" : "failed", hyperframesVersion: "0.8.67", registryHash: built.registryHash, qaProfilesHash: built.qaProfilesHash, producerHash: sha(fs.readFileSync(fileURLToPath(import.meta.url))), engineCommit, render: { ...render, outputFile: path.relative(ROOT, video).replaceAll("\\", "/"), sha256: sha(fs.readFileSync(video)), fps: FPS, gpu: render.gpu }, itemCount: results.length, contactSheets: results.length, pixelsPassed, semanticReview, wallClock: {...phaseMs, gateMs: qa.gate.wallClockMs, reviewMs: qa.reviewWallClockMs, totalMs: Date.now() - started}, results, createdAt: new Date().toISOString() };
  write(path.join(PROTO_ROOT, "catalog-adopted-fixture-summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  if (summary.status !== "passed") throw new Error(`catalog fixture checks failed: pixel=${results.filter(row => !row.rendered).map(row => row.id).join(", ")}; review=${semanticRows.filter(row => !row.passed).map(row => `${row.treatmentId}:${row.errorClass || row.verdict}`).join(", ")}`);
  return summary;
}

function onlyFromArgv() {
  const at = process.argv.indexOf("--only");
  if (at < 0) return null;
  const value = process.argv[at + 1];
  if (!value || value.startsWith("--")) throw new Error("--only requires a comma-separated treatment id list");
  return value.split(",").map(id => id.trim()).filter(Boolean);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--build-only")) {
    const built = await buildCatalogAdoptedFixtureComposition({ only: onlyFromArgv() });
    console.log(`render_catalog_adopted_fixture: BUILD-ONLY OK (${built.rows.length} treatments; fixture inputs validated)`);
  } else {
    const summary = await buildAndRenderCatalogAdoptedFixture({ only: onlyFromArgv() });
    console.log(`render_catalog_adopted_fixture: ${summary.status.toUpperCase()} (${summary.itemCount} treatments, ${summary.contactSheets} JPGs, GPU=${summary.render.gpu})`);
  }
}
