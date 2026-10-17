#!/usr/bin/env node
// W629 (F22): the deterministic treatment gate. No network and no browser: the HyperFrames CLI envelope and the page probes are faked.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {
  CHECK_SAMPLES, HOUSE_MIN_TEXT_PX, MARKER_MIN_OVERLAP, buildMotionSidecar, evaluateTreatmentProbes, normalizeTreatmentDescriptor, parseCheckEnvelope,
  isExpectedSeamOverlap, runTreatmentQaGate, sampleTimesFor, windowCoversComposition,
} from "./lib/treatment_check_gate.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const gateSource = fs.readFileSync(path.join(here, "lib", "treatment_check_gate.mjs"), "utf8");
assert.doesNotMatch(gateSource, /shell:\s*true/, "no shell:true in the gate");

const section = (findings = []) => ({ok: findings.every(f => f.severity !== "error"), errorCount: findings.filter(f => f.severity === "error").length, warningCount: 0, infoCount: 0, findings});
const envelopeOf = (over = {}) => ({
  ok: true, strict: false, lint: {...section(), filesScanned: 1}, runtime: section(), layout: {...section(), samples: [0.3, 0.9, 1.5], transitionSamples: [0.5], truncated: false},
  motion: {...section(), enabled: true, specPath: "index.motion.json", samples: 121}, contrast: {...section(), enabled: true, samples: [1, 2, 3, 4, 5], checked: 5, passed: 5},
  hdr: {}, snapshots: {enabled: true, files: ["snapshots/frame-00-at-0.3s.png", "snapshots/frame-01-at-3.0s.png"], times: [0.3, 3], findingFiles: ["snapshots/finding-00-content_overlap.png"]}, ...over,
});
const finding = (over = {}) => ({code: "content_overlap", severity: "error", message: "text overlaps text", selector: "#fixture-a .label", dataAttributes: {}, sourceFile: "index.html", bbox: {x: 10, y: 20, width: 300, height: 60}, time: 3, ...over});

const facts = (timeSec, over = {}) => ({timeSec, rootFound: true, texts: [], signature: `s${timeSec}`, numeric: null, marker: null, ...over});
const text = (over = {}) => ({selector: "div.label", text: "Capacity", fontPx: 42, bbox: {x: 100, y: 100, width: 400, height: 50}, opacity: 1, decorative: false, ...over});
const treatmentOf = (over = {}) => normalizeTreatmentDescriptor({id: "t1", family: "still-camera", rootSelector: "#fixture-t1", startSec: 0, durationSec: 6, ...over}, {fixtureDir: "C:/x"}).treatment;
const codes = findings => findings.map(f => f.code);
const settledSamples = (make) => sampleTimesFor({startSec: 0, durationSec: 6}, 9).map(make);

// --- descriptors fail closed
assert.equal(normalizeTreatmentDescriptor({id: "x", family: "nope", rootSelector: "#x", durationSec: 6}, {fixtureDir: "C:/x"}).ok, false, "an unknown family needs an explicit motionKind");
assert.equal(normalizeTreatmentDescriptor({id: "x", family: "seam-transition", rootSelector: "#x", durationSec: 6}, {fixtureDir: "C:/x"}).ok, false, "a transition needs outgoing and incoming selectors");
assert.equal(normalizeTreatmentDescriptor({id: "count-up", family: "data-viz", rootSelector: "#x", durationSec: 6}, {fixtureDir: "C:/x"}).ok, false, "count-up must declare its numeric probe");
assert.equal(normalizeTreatmentDescriptor({id: "marker-highlight", family: "document", rootSelector: "#x", durationSec: 6}, {fixtureDir: "C:/x"}).ok, false, "marker-highlight must declare its marker probe");
assert.equal(normalizeTreatmentDescriptor({id: "x", family: "still-camera", rootSelector: "#x", durationSec: 6, params: {reconstruction: true}}, {fixtureDir: "C:/x"}).ok, false, "a reconstruction without its label text is incomplete");
assert.equal(treatmentOf({params: {reconstruction: true, reconstructionLabel: "Illustrative reconstruction"}}).disclosure, "Illustrative reconstruction", "the disclosure is derived from the params");
assert.equal(sampleTimesFor({startSec: 0, durationSec: 6}, 9).length, CHECK_SAMPLES);
assert.deepEqual(sampleTimesFor({startSec: 12, durationSec: 6}, 2), [13.5, 16.5]);

// --- motion sidecar per family (the order: motion -> keepsMoving over the root; overlay -> appearsBy + staysInFrame; transition -> before)
const motion = buildMotionSidecar([treatmentOf({family: "still-camera"})]);
assert.deepEqual(motion.assertions.find(a => a.kind === "keepsMoving"), {kind: "keepsMoving", withinSelector: "#fixture-t1", maxStaticSec: 3});
// 2026-10-17 qualification #9: one case (camera-dolly-zoom at 90 s) gated alone inside the 121 s fixture got keepsMoving over the whole
// timeline ("nothing moves between 0s and 90.24s"). A project is shared unless the one treatment's window is the whole composition.
{
  const fixtureHtml = '<div data-start="0" data-duration="121.0000"></div><div id="fixture-scene-41" data-start="90.0000" data-duration="3.0000"></div>';
  assert.equal(windowCoversComposition({startSec: 90, durationSec: 3}, fixtureHtml), false, "a case inside a longer fixture does not cover it");
  assert.equal(windowCoversComposition({startSec: 0, durationSec: 121}, fixtureHtml), true, "a treatment spanning the composition covers it");
  assert.equal(windowCoversComposition({startSec: 0, durationSec: 6}, "<main></main>"), true, "an untimed single-treatment page is covered");
  assert.equal(buildMotionSidecar([treatmentOf({family: "still-camera"})], {shared: true}).assertions.some(a => a.kind === "keepsMoving"), false, "shared projects use windowed liveness, not keepsMoving");
}
const overlay = buildMotionSidecar([treatmentOf({family: "annotation", overlaySelectors: ["#fixture-t1 .label"]})]);
assert.deepEqual(overlay.assertions.map(a => a.kind), ["appearsBy", "staysInFrame"]);
assert.equal(overlay.assertions[0].selector, "#fixture-t1 .label");
assert.equal(overlay.assertions[0].bySec, 3);
const transition = buildMotionSidecar([treatmentOf({family: "seam-transition", transition: {outgoing: "#out", incoming: "#in"}})]);
{
  // 2026-10-17 qualification #9: light-sweep-pass text_occluded inside its window was reported under the inner #catalog-<id>, not the clip root.
  const seam = {motionKind: "transition", rootSelector: "#fixture-light-sweep-pass", startSec: 270, durationSec: 6, transition: {outgoing: "#catalog-light-sweep-pass .catalog-seam-outgoing", incoming: "#catalog-light-sweep-pass .catalog-seam-incoming"}};
  const finding = (selector, timeSec = 273.06, code = "text_occluded") => ({code, selector, timeSec});
  assert.equal(isExpectedSeamOverlap(finding("#catalog-light-sweep-pass > div:nth-of-type(1) > small"), seam), true, "overlap under the declared seam subject root inside the window is expected");
  assert.equal(isExpectedSeamOverlap(finding("#fixture-light-sweep-pass > div"), seam), true, "overlap under the clip root is expected");
  assert.equal(isExpectedSeamOverlap(finding("#catalog-light-sweep-pass > small", 276.5), seam), false, "outside the window it still fails");
  assert.equal(isExpectedSeamOverlap(finding("#catalog-light-sweep-pass-extra > small"), seam), false, "a different id sharing the prefix is not the seam");
  assert.equal(isExpectedSeamOverlap(finding("#catalog-directional-wipe > small"), seam), false, "another treatment's subtree is not the seam");
  assert.equal(isExpectedSeamOverlap(finding("#catalog-light-sweep-pass > small", 273.06, "text_too_small"), seam), false, "other codes still fail");
}
assert.deepEqual(transition.assertions.map(row => row.kind), ["appearsBy"], "a seam's outgoing subject is on screen when the window opens, so it is probed, not asserted with before");
{
  const seam = treatmentOf({family: "seam-transition", transition: {outgoing: "#out", incoming: "#in"}});
  const side = (opacity, sel) => ({selector: sel, opacity, bbox: opacity ? {x: 0, y: 0, width: 400, height: 300} : null});
  const seamSamples = (outFirst, inLast) => settledSamples(time => facts(time, {}), ).map((sample, i, all) => ({...sample,
    transition: {outgoing: side(i === 0 ? outFirst : 1, "#out"), incoming: side(i === all.length - 1 ? inLast : 0, "#in")}}));
  assert.deepEqual(evaluateTreatmentProbes({treatment: seam, samples: seamSamples(1, 1)}).map(f => f.code), [], "both subjects shown at the seam edges passes");
  assert.deepEqual(evaluateTreatmentProbes({treatment: seam, samples: seamSamples(0, 0)}).map(f => f.code).sort(),
    ["probe_transition_incoming_missing", "probe_transition_outgoing_missing"], "a bare band with no subjects fails both edges");
}
const shared = buildMotionSidecar([treatmentOf(), treatmentOf({id: "t2", rootSelector: "#fixture-t2", startSec: 6})]);
assert.ok(shared.assertions.every(a => a.kind !== "keepsMoving"), "keepsMoving is not window-aware, so a multi-treatment project uses the windowed liveness probe instead");
assert.equal(shared.assertions.find(a => a.selector === "#fixture-t2").bySec, 9, "appearsBy is absolute project time");

// --- envelope parsing
assert.equal(parseCheckEnvelope("").ok, false);
assert.equal(parseCheckEnvelope("{not json}").ok, false);
assert.equal(parseCheckEnvelope(JSON.stringify({ok: true, lint: section()})).ok, false, "an envelope missing sections fails closed");
assert.equal(parseCheckEnvelope(JSON.stringify({ok: false, error: "boom"})).ok, false);
assert.equal(parseCheckEnvelope(`some banner\n${JSON.stringify(envelopeOf())}\n`).ok, true, "banner text around the envelope is tolerated");

// --- probes (pure rules over collected facts)
{
  const t = treatmentOf({params: {reconstruction: true, reconstructionLabel: "Illustrative reconstruction"}});
  const label = (over = {}) => text({selector: "div.catalog-reconstruction", text: "Illustrative reconstruction", fontPx: 42, ...over});
  const clean = settledSamples(time => facts(time, {texts: [label()]}));
  assert.deepEqual(evaluateTreatmentProbes({treatment: t, samples: clean}), [], "exactly one disclosure label passes");
  const duplicate = settledSamples(time => facts(time, {texts: [label(), label({selector: "div.catalog-label"})]}));
  const dup = evaluateTreatmentProbes({treatment: t, samples: duplicate});
  assert.ok(codes(dup).includes("probe_duplicate_disclosure"), "treatment-deterministic-check-gate: a duplicated disclosure label fails");
  assert.equal(dup[0].selector, "div.catalog-label", "the finding names the duplicate's selector");
  assert.ok(dup[0].bbox && dup[0].timeSec > 0, "and its bbox and sample time");
  const hiddenCopy = settledSamples(time => facts(time, {texts: [label(), label({selector: "div.hidden-copy", opacity: 0})]}));
  assert.deepEqual(evaluateTreatmentProbes({treatment: t, samples: hiddenCopy}), [], "a hidden copy is not a visible duplicate");
  const absent = settledSamples(time => facts(time, {texts: []}));
  assert.ok(codes(evaluateTreatmentProbes({treatment: t, samples: absent})).includes("probe_disclosure_missing"));
  const lateLabel = settledSamples(time => facts(time, {texts: time >= 3 ? [label()] : []}));
  assert.deepEqual(evaluateTreatmentProbes({treatment: t, samples: lateLabel}), [], "an entrance before the settled half is allowed");
  assert.deepEqual(evaluateTreatmentProbes({treatment: treatmentOf(), samples: settledSamples(time => facts(time, {texts: [label(), label({selector: "other"})]}))}), [], "no disclosure in the params, no disclosure probe");
}
{
  const t = treatmentOf();
  const small = evaluateTreatmentProbes({treatment: t, samples: settledSamples(time => facts(time, {texts: [text({selector: "div.story-source", text: "SOURCE: x", fontPx: 30})]}))});
  assert.deepEqual(codes(small), ["probe_text_too_small"], "text below the house minimum fails once per element");
  assert.match(small[0].message, /30px.*32px/);
  assert.equal(small[0].selector, "div.story-source");
  assert.equal(HOUSE_MIN_TEXT_PX, 32);
  assert.deepEqual(evaluateTreatmentProbes({treatment: t, samples: settledSamples(time => facts(time, {texts: [text({fontPx: 32})]}))}), [], "exactly the minimum passes");
  assert.deepEqual(evaluateTreatmentProbes({treatment: t, samples: settledSamples(time => facts(time, {texts: [text({fontPx: 24, decorative: true})]}))}), [], "a decorative element is exempt");
  assert.deepEqual(evaluateTreatmentProbes({treatment: t, samples: settledSamples(time => facts(time, {texts: [text({fontPx: 24, opacity: 0.3})]}))}), [], "text that is not visible is not judged");
  assert.deepEqual(evaluateTreatmentProbes({treatment: t, samples: settledSamples(time => facts(time, {texts: [text({fontPx: 24, bbox: {x: 5000, y: 0, width: 100, height: 40}})]}))}), [], "text off the canvas is the layout audit's job");
}
{
  const t = treatmentOf({id: "count-up", family: "data-viz", numeric: {selector: ".catalog-value", target: 47}});
  const numeric = text_ => settledSamples(time => facts(time, {numeric: {selector: ".catalog-value", text: text_(time), bbox: {x: 400, y: 300, width: 300, height: 120}, opacity: 1}}));
  assert.deepEqual(evaluateTreatmentProbes({treatment: t, samples: numeric(time => String(Math.round(time * 7)))}), [], "integers for an integer target");
  const drifting = evaluateTreatmentProbes({treatment: t, samples: numeric(time => (time * 7).toFixed(1))});
  assert.ok(codes(drifting).every(code => code === "probe_numeric_precision") && drifting.length >= 1, "decimals for an integer target fail");
  assert.match(drifting[0].message, /1 decimal digit.*carries 0/);
  const decimalTarget = treatmentOf({id: "number-wheel", family: "data-viz", numeric: {selector: ".catalog-value", target: 2.5}});
  assert.ok(codes(evaluateTreatmentProbes({treatment: decimalTarget, samples: numeric(time => String(Math.round(time)))})).includes("probe_numeric_precision"), "an integer for a one-decimal target fails");
  assert.ok(codes(evaluateTreatmentProbes({treatment: t, samples: settledSamples(time => facts(time, {numeric: {selector: ".catalog-value", text: null, bbox: null, opacity: 0}}))})).includes("probe_numeric_missing"));
}
{
  const t = treatmentOf({id: "marker-highlight", family: "document", marker: {boxSelector: ".fill", textSelector: ".text"}});
  const marker = (box) => settledSamples(time => facts(time, {marker: {boxSelector: ".fill", textSelector: ".text", box, boxOpacity: 1, text: {x: 400, y: 500, width: 400, height: 60}, textOpacity: 1}}));
  assert.deepEqual(evaluateTreatmentProbes({treatment: t, samples: marker({x: 390, y: 495, width: 420, height: 70})}), [], "a box covering its text passes");
  const off = evaluateTreatmentProbes({treatment: t, samples: marker({x: 400, y: 640, width: 400, height: 60})});
  assert.ok(codes(off).every(code => code === "probe_marker_overlap") && off.length >= 1, "a marker off the text line fails");
  assert.match(off[0].message, /0%.*80%/);
  assert.equal(MARKER_MIN_OVERLAP, 0.8);
  const partial = evaluateTreatmentProbes({treatment: t, samples: marker({x: 400, y: 530, width: 400, height: 60})});
  assert.ok(codes(partial).includes("probe_marker_overlap"), "50% coverage is below the 80% floor");
  assert.ok(codes(evaluateTreatmentProbes({treatment: t, samples: settledSamples(time => facts(time, {marker: {box: null, text: null}}))})).includes("probe_marker_missing"));
}
{
  const t = treatmentOf();
  const frozen = settledSamples(time => facts(time, {signature: "same"}));
  assert.deepEqual(evaluateTreatmentProbes({treatment: t, samples: frozen, shared: false}), [], "single-treatment liveness is the sidecar's job");
  const found = evaluateTreatmentProbes({treatment: t, samples: frozen, shared: true});
  assert.ok(codes(found).includes("probe_frozen"), "a frozen timeline inside a shared project fails with the windowed liveness probe");
  assert.deepEqual(evaluateTreatmentProbes({treatment: t, samples: settledSamples(time => facts(time)), shared: true}), [], "a moving signature passes");
  assert.deepEqual(codes(evaluateTreatmentProbes({treatment: t, samples: [facts(1, {rootFound: false})]})), ["probe_root_missing"]);
  assert.deepEqual(codes(evaluateTreatmentProbes({treatment: t, samples: []})), ["probe_no_samples"]);
}

// --- the gate end to end with a faked CLI + probe runner
const dir = makeTestTempDir("w629-gate-");
try {
  const project = path.join(dir, "project");
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, "index.html"), "<html><body><main data-composition-id=\"c\"></main></body></html>");
  const fakeCli = path.join(dir, "cli.mjs");
  fs.writeFileSync(fakeCli, "// fake");
  const calls = [];
  const runCheck = envelope => input => { calls.push(input); return {status: envelope.ok ? 0 : 1, stdout: JSON.stringify(envelope), stderr: "", error: null}; };
  const cleanProbe = async ({jobs}) => ({byTreatment: Object.fromEntries(jobs.map(job => [job.treatmentId, job.timesSec.map(t => facts(t, {signature: `s${t}`, texts: [text()]}))]))});
  const gate = (over = {}) => runTreatmentQaGate({fixtureDir: project, cliPath: fakeCli, runCheck: runCheck(envelopeOf()), probeRunner: cleanProbe, treatments: [{id: "t1", family: "still-camera", rootSelector: "#fixture-t1", durationSec: 6}], ...over});

  const ok = await gate();
  assert.equal(ok.passed, true);
  assert.equal(ok.results[0].passed, true);
  assert.match(ok.results[0].summary, /^PASS/);
  assert.deepEqual(calls[0].args, ["check", project, "--json", "--samples", "9", "--at-transitions", "--snapshots", "--timeout", "20000"], "the pinned CLI is invoked as `check <dir> --json --samples 9 --at-transitions --snapshots`");
  assert.equal(calls[0].cli, fakeCli);
  const sidecar = JSON.parse(fs.readFileSync(path.join(project, "index.motion.json"), "utf8"));
  assert.equal(sidecar.assertions[0].kind, "keepsMoving", "the motion sidecar is generated beside the composition");
  assert.equal(ok.results[0].checkSummary.contrast.enabled, true);
  assert.match(ok.results[0].identitySha256, /^[a-f0-9]{64}$/);
  const again = await gate();
  assert.equal(again.results[0].identitySha256, ok.results[0].identitySha256, "the deterministic identity is stable for identical inputs");

  // a check error is a deterministic FAIL with selector, bbox, time and snapshot path
  const overlap = finding();
  const failed = await gate({runCheck: runCheck(envelopeOf({ok: false, layout: {...section([overlap]), samples: [3], transitionSamples: []}}))});
  assert.equal(failed.passed, false, "treatment-deterministic-check-gate: any check error is a deterministic FAIL");
  const row = failed.results[0].findings[0];
  assert.equal(row.code, "content_overlap");
  assert.equal(row.selector, "#fixture-a .label");
  assert.deepEqual(row.bbox, {x: 10, y: 20, width: 300, height: 60});
  assert.equal(row.timeSec, 3);
  assert.equal(path.basename(row.snapshot), "finding-00-content_overlap.png", "the finding crop is the snapshot path");
  assert.equal(path.isAbsolute(row.snapshot), true);
  assert.match(failed.results[0].summary, /FAIL: 1 deterministic finding.*content_overlap/);
  // warnings and info never gate
  const warn = await gate({runCheck: runCheck(envelopeOf({layout: {...section([finding({severity: "warning"}), finding({severity: "info"})]), samples: [3], transitionSamples: []}}))});
  assert.equal(warn.passed, true);
  // sweep_static / frozen timeline come from check itself
  const frozenEnvelope = envelopeOf({ok: false, layout: {...section([finding({code: "sweep_static", selector: "[data-composition-id]", message: "nothing moved", time: 0})]), samples: [1], transitionSamples: []}, motion: {...section([finding({code: "motion_frozen", selector: "#fixture-t1", time: 1})]), enabled: true, samples: 121}});
  const frozen = await gate({runCheck: runCheck(frozenEnvelope)});
  assert.equal(frozen.passed, false);
  assert.deepEqual(frozen.results[0].findings.map(f => f.code).sort(), ["motion_frozen", "sweep_static"]);
  // an ok=false envelope without an error finding still fails
  assert.equal((await gate({runCheck: runCheck(envelopeOf({ok: false}))})).results[0].findings[0].code, "check_not_ok");
  // fail closed on every way the check cannot evaluate
  assert.equal((await gate({runCheck: () => ({status: 1, stdout: "", stderr: "boom", error: "spawn failed"})})).results[0].findings[0].code, "check_run_failed");
  assert.equal((await gate({runCheck: () => ({status: 0, stdout: "garbage", stderr: "", error: null})})).results[0].findings[0].code, "check_envelope_invalid");
  assert.equal((await gate({runCheck: runCheck(envelopeOf({contrast: {...section(), enabled: false, samples: [], checked: 0, passed: 0}}))})).passed, false, "a contrast audit that did not run fails");
  assert.equal((await gate({runCheck: runCheck(envelopeOf({motion: {...section(), enabled: false}}))})).passed, false, "a sidecar check ignored fails");
  const noCli = await gate({cliPath: null, hyperframesRoot: path.join(dir, "empty-root")});
  assert.equal(noCli.results[0].findings[0].code, "check_unavailable");
  assert.equal(noCli.passed, false);
  assert.equal((await gate({probeRunner: async () => { throw new Error("no browser"); }})).results[0].findings.at(-1).code, "probe_run_failed");
  assert.equal((await gate({treatments: [{id: "count-up", family: "data-viz", rootSelector: "#x", durationSec: 6}]})).results[0].findings[0].code, "gate_input_invalid");
  await assert.rejects(() => runTreatmentQaGate({fixtureDir: project, cliPath: fakeCli, treatments: []}), /non-empty treatments/);
  fs.writeFileSync(path.join(project, "other.motion.json"), "{}");
  assert.equal((await gate()).results[0].findings[0].code, "gate_input_invalid", "a foreign sidecar would make check ambiguous");
  fs.rmSync(path.join(project, "other.motion.json"));

  // probe failures reach the result with selector, bbox, sample time and the nearest snapshot
  const probeFail = await gate({
    treatments: [{id: "t1", family: "still-camera", rootSelector: "#fixture-t1", durationSec: 6, params: {reconstruction: true, reconstructionLabel: "Illustrative reconstruction"}}],
    probeRunner: async ({jobs}) => ({byTreatment: {t1: jobs[0].timesSec.map(t => facts(t, {signature: `s${t}`, texts: [text({selector: "a", text: "Illustrative reconstruction"}), text({selector: "b", text: "Illustrative reconstruction"})]}))}}),
  });
  assert.equal(probeFail.passed, false);
  const dupFinding = probeFail.results[0].findings.find(f => f.code === "probe_duplicate_disclosure");
  assert.equal(dupFinding.source, "probe");
  assert.equal(dupFinding.selector, "b");
  assert.ok(dupFinding.bbox && dupFinding.timeSec > 0);
  assert.match(path.basename(dupFinding.snapshot), /^frame-0\d-at-/, "probe findings point at the nearest check snapshot");

  // a project holding several treatments: union of per-window grids, findings attributed by selector and window
  calls.length = 0;
  const two = await runTreatmentQaGate({
    fixtureDir: project, cliPath: fakeCli, probeRunner: cleanProbe,
    runCheck: runCheck(envelopeOf({ok: false, layout: {...section([finding({selector: "#fixture-b .label", time: 8}), finding({selector: "#fixture-a .x", time: 2, code: "text_box_overflow"})]), samples: [], transitionSamples: []}})),
    treatments: [{id: "a", family: "still-camera", rootSelector: "#fixture-a", startSec: 0, durationSec: 6}, {id: "b", family: "annotation", rootSelector: "#fixture-b", startSec: 6, durationSec: 6}],
  });
  const atIndex = calls[0].args.indexOf("--at");
  assert.ok(atIndex > 0 && !calls[0].args.includes("--samples"), "a shared project is checked on explicit window times");
  assert.equal(calls[0].args[atIndex + 1].split(",").length, 18, "nine midpoints per window");
  assert.deepEqual(two.results.find(r => r.treatmentId === "a").findings.map(f => f.code), ["text_box_overflow"]);
  assert.deepEqual(two.results.find(r => r.treatmentId === "b").findings.map(f => f.code), ["content_overlap"]);
  assert.equal(two.passed, false);
  const sharedSidecar = JSON.parse(fs.readFileSync(path.join(project, "index.motion.json"), "utf8"));
  assert.ok(sharedSidecar.assertions.some(a => a.kind === "appearsBy" && a.selector === "#fixture-b" && a.bySec === 9));
  assert.ok(two.projects[0].shared);

  // lint findings go to the treatment whose id appears as whole segments anywhere in the selector token (longest id wins);
  // only a selector naming no treatment is project-wide (2026-10-17: two video/tracked findings failed all 23 treatments)
  const lint = await runTreatmentQaGate({
    fixtureDir: project, cliPath: fakeCli, probeRunner: cleanProbe,
    runCheck: runCheck(envelopeOf({ok: false, lint: {...section([
      finding({selector: "#video-fixture-video-full-frame", code: "video_nested_in_timed_element", time: 0}),
      finding({selector: "#stat-callout-fixture-stat-callout-number", code: "x_stat", time: 0}),
      finding({selector: "#legacy_fixture-video-legacy-baseline", code: "x_legacy", time: 0}),
      finding({selector: "html > body", code: "x_project", time: 0}),
    ]), filesScanned: 1}})),
    treatments: [{id: "video#full-frame", family: "still-camera", rootSelector: "#fixture-scene-1", startSec: 0, durationSec: 6},
      {id: "callout#highlight", family: "annotation", rootSelector: "#fixture-scene-2", startSec: 6, durationSec: 6},
      {id: "stat-callout#number", family: "annotation", rootSelector: "#fixture-scene-3", startSec: 12, durationSec: 6}],
  });
  const codes = id => lint.results.find(r => r.treatmentId === id).findings.map(f => f.code).sort();
  assert.deepEqual(codes("video#full-frame"), ["video_nested_in_timed_element", "x_legacy", "x_project"]);
  assert.deepEqual(codes("callout#highlight"), ["x_project"], "callout does not inherit stat-callout or video findings");
  assert.deepEqual(codes("stat-callout#number"), ["x_project", "x_stat"]);
  console.log("test_treatment_check_gate: PASS");
} finally {
  removeTempDirSafe(dir);
}
