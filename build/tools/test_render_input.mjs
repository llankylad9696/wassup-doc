#!/usr/bin/env node
// RENDER-INPUT SCHEMA + IDENTITY TEST (Phase 3.0 slice C).
//
// WHAT THIS PROVES about the artifact that replaces hand-authored build/data.mjs as source of truth:
//   - a complete, contract-synthesized render input validates clean
//   - every renderRequired field in the ownership contract is ACTUALLY enforced, one at a time
//   - a CREATIVE_AUTHORED value that is missing fails closed, and nothing defaults it
//   - a field the contract does not declare is refused (the contract decides what is carried)
//   - a LEGACY_COMPATIBILITY_ONLY row cannot be given invented content
//   - a stat's number must trace to the script/transcript, while its label stays editorial
//   - chapter membership partitions the items, and chapter timing is contiguous to the duration
//   - identity moves when any material input moves, and does NOT move for runtime noise
//   - a hand-edited render input is refused on read
//
// NON-EP900, NON-EP001, BY CONSTRUCTION. Everything is built in memory from the contract; this suite
// reads no episode, spends nothing, and calls no model. The valid fixture is SYNTHESIZED from
// build/config/legacy_data_contract.json for the reason test_editorial_scenes.mjs states: a
// hand-written expected shape is a second enumeration that drifts, and a test asserting a stale
// shape manufactures confidence rather than providing it. It is also deliberately NOT EP900-shaped —
// three chapters, four items including a 101+ bonus rank, and no channel-specific structure.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  loadRenderContract, validateRenderInput, buildRenderInput, renderInputIdentity,
  checkRenderStatTraceability, writeRenderInput, readRenderInput,
  ownershipPolicyVersion, canonicalize, REQUIRED_SOURCE_KINDS, RenderInputError,
} from "./lib/render_input.mjs";
import { ContractError } from "./lib/editorial_scenes.mjs";
import { projectLegacyData, serializeLegacyDataModule } from "./lib/legacy_data_serializer.mjs";
import { produceRenderInput } from "./lib/render_input_producer.mjs";

const ROOT = process.cwd();
fs.mkdirSync(path.join(ROOT, ".tmp"), { recursive: true });
const POLICY = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "storyboard_intelligence.json"), "utf8")).editorialScenes;
assert.ok(POLICY, "storyboard_intelligence.json must declare an editorialScenes policy block");
const CONTRACT = loadRenderContract(ROOT, POLICY.contractFile);
const DURATION = 600;
const digest = (s) => crypto.createHash("sha256").update(s).digest("hex");

// ---------------------------------------------------------------- fixture synthesis
let cursor = 10;
const nextWindow = (keys) => {
  const start = cursor; cursor += 12;
  return keys.includes("end") ? { start, end: start + 8 } : { start, dur: 8 };
};
const copyFor = (spec) => {
  const out = {};
  for (const key of spec.copy || []) {
    if ((spec.arrayCopy || []).includes(key)) {
      out[key] = spec.rowCopy
        ? [Object.fromEntries(spec.rowCopy.map((rk) => [rk, `carried ${rk} row value`]))]
        : ["first carried chip", "second carried chip"];
    } else out[key] = `carried ${key} copy for this card`;
  }
  return out;
};
// SPECIAL, keyed by slot: the same slot catalog the lock gate validated, projected by the producer.
const specialFor = () => {
  const out = {};
  for (const [slot, spec] of Object.entries(CONTRACT.slots)) {
    if (spec.list) out[slot] = [{ copy: copyFor(spec), placement: nextWindow(spec.placement || []) }];
    else out[slot] = { copy: copyFor(spec), placement: nextWindow(spec.placement || []) };
  }
  // The recap window has to actually contain the recap stagger below.
  out.recapWindow.placement = { start: 400, end: 460 };
  return out;
};
// Every declared ITEMS field, filled per its declared renderShape. Values that must trace to
// evidence use numbers this fixture's own corpus contains.
const CORPUS = "the tested figure was 62 percent across 1,200 samples over 7 years";
const itemAt = (n, announce, end) => {
  const out = {};
  for (const [key, row] of Object.entries(CONTRACT.groups.items)) {
    if (row.emitFixed !== undefined) { out[key] = row.emitFixed; continue; }
    switch (row.renderShape) {
      // Inside any declared envelope, derived from the contract rather than typed in here: a
      // hand-picked literal would silently fall out of range the first time a channel moved its
      // format data, and the test would then be asserting a bound nobody holds.
      case "number": out[key] = row.constraintRange ? (row.constraintRange[0] + row.constraintRange[1]) / 2 : 1; break;
      case "boolean": out[key] = false; break;
      case "path": out[key] = `assets/history/${key}_${n}.jpg`; break;
      case "list": out[key] = []; break;
      case "stat": out[key] = { value: "62", suffix: "%", label: `what the ${key} figure counts` }; break;
      default: out[key] = `carried ${key} value for this row`;
    }
  }
  return { ...out, n, announce, end };
};
const validDoc = () => {
  cursor = 10;
  const items = [itemAt(10, 60, 150), itemAt(9, 150, 240), itemAt(8, 240, 330), itemAt(101, 330, 420)];
  return buildRenderInput({
    episode: "EP742",
    contract: CONTRACT,
    sources: Object.fromEntries(REQUIRED_SOURCE_KINDS.map((k) => [k, { file: `build/fixture/${k}.json`, sha256: digest(k) }])),
    duration: DURATION,
    // Deliberately includes a reused asset (a.jpg twice) but is NOT a palindrome, so reversing it is
    // a real mutation — order is part of this value and the identity test must be able to prove it.
    lockedMediaPaths: ["assets/history/a.jpg", "assets/history/b.mp4", "assets/history/a.jpg", "assets/history/c.png"],
    chapters: [
      { id: "ch0_open", membership: [], start: 0, end: 60 },
      { id: "ch1_ranks_10_9", membership: [10, 9], start: 60, end: 240 },
      { id: "ch2_ranks_8_bonus", membership: [8, 101], start: 240, end: DURATION },
    ],
    items,
    recap: items.map((it, i) => ({ img: it.img, name: it.name, t: 405 + i * 5 })),
    special: specialFor(),
  });
};

const run = (doc, itemStructureMode = "required") => validateRenderInput({ doc, contract: CONTRACT, policy: POLICY, itemStructureMode });
const mutate = (fn) => {
  const doc = validDoc();
  const before = JSON.stringify(doc);
  fn(doc);
  assert.notEqual(JSON.stringify(doc), before, "mutation was a no-op — the test would prove nothing");
  return doc;
};
const expectFail = (doc, needle, what) => {
  const errs = run(doc);
  assert.ok(errs.length, `${what}: expected a violation, got none`);
  assert.ok(errs.some((e) => e.includes(needle)),
    `${what}: no violation mentioned "${needle}".\n  got: ${errs.join("\n       ")}`);
};

const cases = [];
const test = (name, fn) => cases.push([name, fn]);

// ---------------------------------------------------------------- schema + contract execution
test("a complete contract-synthesized render input validates clean", () => {
  const errs = run(validDoc());
  assert.deepEqual(errs, [], `expected no violations, got:\n  ${errs.join("\n  ")}`);
});

test("the fixture does not impose a production episode or channel identity", () => {
  const blob = JSON.stringify(validDoc());
for (const shape of ["EP900", "EP001", "channel_id", "domain_strategy"])
    assert.equal(blob.toLowerCase().includes(shape.toLowerCase()), false, `fixture must not encode ${shape}-specific production logic`);
});

test("every renderRequired item field is individually enforced", () => {
  const required = Object.entries(CONTRACT.groups.items).filter(([, r]) => r.renderRequired);
  assert.ok(required.length >= 6, `contract should mark the renderer's unguarded item fields required (found ${required.length})`);
  for (const [key] of required) {
    const doc = mutate((d) => { delete d.items[0][key]; });
    expectFail(doc, `items[0].${key} is missing`, `dropping items[].${key}`);
  }
});

test("a missing creative-authored value fails closed and is never defaulted", () => {
  const authored = Object.entries(CONTRACT.groups.chapters).filter(([, r]) => r.category === "CREATIVE_AUTHORED" && r.renderRequired);
  assert.ok(authored.length, "chapter id/membership are the authored half of the chapter row");
  for (const [key] of authored) {
    const doc = mutate((d) => { delete d.chapters[1][key]; });
    expectFail(doc, "authored in the locked storyboard", `dropping chapters[].${key}`);
  }
  // And the global card package: gen.mjs dereferences the required slots unguarded.
  // Only legacy SPECIAL slots are projected. recapWindow remains material input for RECAP timing,
  // but it has no legacy SPECIAL export and therefore cannot be a serializer preservation claim.
  for (const [slot, spec] of Object.entries(CONTRACT.contract.exports.SPECIAL.slots || {})) {
    if (spec.required !== true) continue;
    const doc = mutate((d) => { delete d.special[slot]; });
    expectFail(doc, `special.${slot} is missing`, `dropping special.${slot}`);
  }
});

test("an optional field may be absent, and an optional slot omitted entirely", () => {
  const optionalField = Object.entries(CONTRACT.groups.items).find(([, r]) => !r.renderRequired && r.emitFixed === undefined);
  assert.ok(optionalField, "contract should declare at least one optional item field");
  assert.deepEqual(run(mutate((d) => { delete d.items[0][optionalField[0]]; })), [],
    `omitting optional item field ${optionalField[0]} must be allowed`);
  const optionalSlot = Object.entries(CONTRACT.slots).find(([, s]) => s.required === false);
  assert.ok(optionalSlot, "contract should declare at least one optional slot");
  assert.deepEqual(run(mutate((d) => { delete d.special[optionalSlot[0]]; })), [],
    `omitting optional slot ${optionalSlot[0]} must be allowed`);
});

test("a field the contract does not declare is refused everywhere", () => {
  expectFail(mutate((d) => { d.items[0].vibe = "invented"; }), "not a field the ownership contract declares", "undeclared item field");
  expectFail(mutate((d) => { d.chapters[0].mood = "invented"; }), "not a field the ownership contract declares", "undeclared chapter field");
  expectFail(mutate((d) => { d.special.megaCard = { copy: {}, placement: { start: 1, end: 2 } }; }), "is not a slot the contract declares", "undeclared global slot");
  expectFail(mutate((d) => { d.sources.vibes = { file: "x.json", sha256: digest("x") }; }), "is not a declared source kind", "undeclared source kind");
});

test("a legacy-compatibility-only row cannot be given invented content", () => {
  const fixed = Object.entries(CONTRACT.groups.items).find(([, r]) => r.emitFixed !== undefined);
  assert.ok(fixed, "contract should declare at least one emitFixed legacy row");
  expectFail(mutate((d) => { d.items[0][fixed[0]] = ["invented b-roll"]; }), "must be the fixed legacy shape", `content in ${fixed[0]}`);
});

test("a stat keeps its split ownership: label editorial, value sourced", () => {
  const statKey = Object.entries(CONTRACT.groups.items).find(([, r]) => r.renderShape === "stat")?.[0];
  assert.ok(statKey, "contract should declare a stat-shaped item field");
  expectFail(mutate((d) => { delete d.items[0][statKey].value; }), "never composed", "stat with no value");
  expectFail(mutate((d) => { d.items[0][statKey].label = "ok"; }), `${statKey}.label is missing or placeholder`, "placeholder stat label");
  assert.deepEqual(checkRenderStatTraceability({ doc: validDoc(), contract: CONTRACT, corpus: CORPUS }), [],
    "a value present in the corpus must trace clean");
  const invented = checkRenderStatTraceability({ doc: mutate((d) => { d.items[0][statKey].value = "93"; }), contract: CONTRACT, corpus: CORPUS });
  assert.ok(invented.some((e) => e.includes("is not traceable")), "a composed stat value must fail traceability");
  // Fails CLOSED: an empty corpus clears nothing rather than clearing everything.
  assert.ok(checkRenderStatTraceability({ doc: validDoc(), contract: CONTRACT, corpus: "" }).length,
    "an empty corpus must refuse every stat, not pass them all");
});

test("placeholder copy does not satisfy an authored card", () => {
  const slot = Object.entries(CONTRACT.slots).find(([, s]) => s.required === true && (s.copy || []).some((k) => !(s.arrayCopy || []).includes(k)));
  assert.ok(slot, "contract should declare a required slot with scalar copy");
  const key = slot[1].copy.find((k) => !(slot[1].arrayCopy || []).includes(k));
  expectFail(mutate((d) => { d.special[slot[0]].copy[key] = "tbd"; }), "missing or placeholder copy", `placeholder in ${slot[0]}.${key}`);
});

// ---------------------------------------------------------------- authored pacing (ITEMS[].hold)
// The 2026-08-09 user decision: hold is CREATIVE_AUTHORED per-item pacing, NOT derived. These cases
// pin both halves — the value is the author's, and the only checks applied to it are technical
// validity ones the channel's own format data actually declares. Nothing here names a legacy field
// by hand; every case reads which fields carry the relevant contract flags.
const pacingFields = Object.entries(CONTRACT.groups.items).filter(([, r]) => r.constraintWithinItemWindow);

test("authored pacing is CREATIVE_AUTHORED, required, and never derived", () => {
  assert.ok(pacingFields.length, "the contract should declare at least one per-item pacing field");
  for (const [key, row] of pacingFields) {
    assert.equal(row.category, "CREATIVE_AUTHORED", `${key} must be authored, not derived`);
    assert.equal(row.inEditorialScenes, true, `${key} must be authorable in the editorial layer`);
    assert.equal(row.renderRequired, true, `${key} must reach render_input on every item`);
    expectFail(mutate((d) => { delete d.items[1][key]; }), `items[1].${key} is missing`, `dropping ${key}`);
    expectFail(mutate((d) => { d.items[1][key] = "3"; }), `${key} must be a finite number`, `non-numeric ${key}`);
    expectFail(mutate((d) => { d.items[1][key] = 0; }), "is outside the", `zero ${key}`);
  }
});

test("the pacing envelope is RESOLVED from channel format data, not restated", () => {
  for (const [key, row] of pacingFields) {
    assert.ok(row.constraintRef, `${key} must point at its envelope rather than inline numbers`);
    assert.deepEqual(row.constraintRange, JSON.parse(fs.readFileSync(path.join(ROOT, row.constraintRef.split("#")[0]), "utf8"))
      .graphics.itemTakeover.durationSec, "the enforced envelope must be the one the channel declares");
    const [min, max] = row.constraintRange;
    expectFail(mutate((d) => { d.items[0][key] = max + 0.5; }), "is outside the", `over-envelope ${key}`);
    expectFail(mutate((d) => { d.items[0][key] = min - 0.5; }), "is outside the", `under-envelope ${key}`);
    // Anything inside it is the author's call and passes untouched, including the bounds themselves.
    for (const ok of [min, (min + max) / 2, max]) {
      const doc = validDoc();
      doc.items[0][key] = ok;
      assert.deepEqual(run(doc), [], `${key}=${ok} is a legitimate editorial choice and must pass untouched`);
    }
  }
});

test("a re-skinned channel moves the envelope without touching the validator", () => {
  // The pointer is resolved, not restated: rewriting the CHANNEL's format data changes what the
  // universal validator enforces. This is the portability requirement made checkable — a new
  // channel edits its own production/ data and no pipeline code at all.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "render-input-channel-"));
  for (const rel of ["build/config", "production"]) fs.mkdirSync(path.join(dir, rel), { recursive: true });
  const [key, row] = pacingFields[0];
  const [fileRel, pointer] = row.constraintRef.split("#");
  const channel = JSON.parse(fs.readFileSync(path.join(ROOT, fileRel), "utf8"));
  const leaf = pointer.split(".");
  leaf.reduce((node, k, i) => (i === leaf.length - 1 ? (node[k] = [11, 13]) : node[k]), channel);
  fs.writeFileSync(path.join(dir, fileRel), JSON.stringify(channel));
  fs.writeFileSync(path.join(dir, "build", "config", "c.json"), fs.readFileSync(path.join(ROOT, POLICY.contractFile)));
  const reskinned = loadRenderContract(dir, "build/config/c.json");
  assert.deepEqual(reskinned.groups.items[key].constraintRange, [11, 13], "the validator must enforce the channel's declared envelope");
  const errs = validateRenderInput({ doc: validDoc(), contract: { ...reskinned, top: CONTRACT.top }, policy: POLICY });
  assert.ok(errs.some((e) => e.includes("outside the 11-13 envelope")), `${key} must now be judged against the re-skinned channel's envelope`);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a pacing value that cannot fit its own item window is refused, never shortened", () => {
  for (const [key, row] of pacingFields) {
    const reserve = Number(row.constraintWithinItemWindow.reserveSec || 0);
    const doc = mutate((d) => {
      // A short window whose usable room is below the envelope floor: the value is legal in the
      // abstract and unexecutable here, which is exactly what must fail upstream.
      d.items[0].end = d.items[0].announce + row.constraintRange[0] + reserve - 0.25;
      d.items[0][key] = row.constraintRange[0];
    });
    expectFail(doc, "does not fit this item's", `${key} larger than its window`);
  }
});

test("two different authored pacing values are two different render inputs", () => {
  for (const [key, row] of pacingFields) {
    const [min, max] = row.constraintRange;
    assert.notEqual(
      renderInputIdentity(mutate((d) => { d.items[0][key] = min; })),
      renderInputIdentity(mutate((d) => { d.items[0][key] = max; })),
      `a different authored ${key} is a different episode and must not reuse the previous identity`);
  }
});

test("no legacy pacing heuristic survives in the generated path's producers", () => {
  // The rejected option (a): promoting gen.mjs:1574's `Math.max(2.5, Math.min(5, dur * 0.15))` into
  // upstream policy. It would have moved the hidden decision rather than removed it, so no module on
  // the render_input -> data.mjs path may compute a dwell from a fraction of a duration.
  for (const rel of ["build/tools/lib/render_input.mjs", "build/tools/lib/editorial_scenes.mjs"]) {
    const source = fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.equal(/dur\w*\s*\*\s*0?\.\d/.test(source), false, `${rel} must not derive a dwell duration from a percentage of a window`);
  }
});

// ---------------------------------------------------------------- structural invariants
test("chapter membership partitions the items exactly once", () => {
  expectFail(mutate((d) => { d.chapters[2].membership = [8, 101, 10]; }), "is already claimed by", "overlapping membership");
  expectFail(mutate((d) => { d.chapters[2].membership = [8]; }), "belongs to no chapter", "uncovered item");
  expectFail(mutate((d) => { d.chapters[2].membership = [8, 101, 77]; }), "which is not an item in this episode", "phantom membership");
});

test("chapter timing is contiguous and reaches the end of the episode", () => {
  expectFail(mutate((d) => { d.chapters[0].start = 3; }), "must start at 0s", "late first chapter");
  expectFail(mutate((d) => { d.chapters[1].start = 70; }), "chapters must be contiguous", "gap between chapters");
  expectFail(mutate((d) => { d.chapters[2].end = DURATION - 30; }), "must reach the end of the episode", "short final chapter");
});

test("item windows are positive, in timeline order, and inside the episode", () => {
  expectFail(mutate((d) => { d.items[0].end = d.items[0].announce; }), "an item window must be positive", "zero-length item");
  expectFail(mutate((d) => { d.items[2].announce = 100; }), "are carried in timeline order", "out-of-order items");
  expectFail(mutate((d) => { d.items[3].end = DURATION + 60; }), "past the episode duration", "item past the end");
  expectFail(mutate((d) => { d.items[1].n = 10; }), "duplicate item number", "duplicate rank");
});

test("recap rows stagger inside the AUTHORED recap window", () => {
  expectFail(mutate((d) => { d.recap[3].t = 520; }), "outside the authored recap window", "recap past its window");
  expectFail(mutate((d) => { d.recap[2].t = 402; }), "the recap grid reveals in order", "out-of-order recap");
});

test("paths are portable: no absolute paths, no backslashes", () => {
  expectFail(mutate((d) => { d.items[0].img = "C:/videos/EP742/hero.jpg"; }), "absolute path is machine state", "absolute media path");
  expectFail(mutate((d) => { d.items[0].img = "assets\\history\\hero.jpg"; }), "uses backslashes", "windows-shaped media path");
  expectFail(mutate((d) => { d.lockedMediaPaths[1] = "/mnt/assets/b.mp4"; }), "forward-slash repository-relative", "absolute locked path");
});

test("episode identity and provenance are required and fail closed", () => {
  expectFail(mutate((d) => { d.episode = ""; }), "is not a resolved episode identity", "unresolved episode");
  for (const kind of REQUIRED_SOURCE_KINDS)
    expectFail(mutate((d) => { delete d.sources[kind]; }), `sources.${kind} is missing`, `dropping source ${kind}`);
  expectFail(mutate((d) => { d.sources.transcript.sha256 = "not-a-digest"; }), "is not a sha256 digest", "bad digest");
});

test("a render input produced under different ownership rules is refused, not reused", () => {
  expectFail(mutate((d) => { d.ownershipPolicy = "0000000000000000deadbeef"; }), "different ownership rules", "stale ownership policy");
  // And the policy version is a BEHAVIOUR fingerprint: loosening a category moves it, prose does not.
  const loosened = structuredClone(CONTRACT);
  loosened.contract.exports.ITEMS.fields.sub.category = "DETERMINISTIC_DERIVATION";
  assert.notEqual(ownershipPolicyVersion(loosened), ownershipPolicyVersion(CONTRACT),
    "loosening a row from CREATIVE_AUTHORED must change the ownership policy version");
  const reworded = structuredClone(CONTRACT);
  reworded.contract._doc = ["entirely rewritten prose"];
  reworded.contract.exports.ITEMS.fields.sub.note = "a clearer explanation";
  assert.equal(ownershipPolicyVersion(reworded), ownershipPolicyVersion(CONTRACT),
    "editing documentation must invalidate nothing");
});

test("the contract must declare its own render shapes, or the validator refuses to guess", () => {
  const broken = structuredClone(CONTRACT.contract);
  delete broken.exports.ITEMS.fields.img.renderShape;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "render-input-contract-"));
  fs.mkdirSync(path.join(dir, "build", "config"), { recursive: true });
  fs.writeFileSync(path.join(dir, "build", "config", "c.json"), JSON.stringify(broken));
  assert.throws(() => loadRenderContract(dir, "build/config/c.json"), ContractError,
    "a contract with an undeclared transport type must be a hard configuration error");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("validation refuses to run without the lock gate's own policy block", () => {
  assert.throws(() => validateRenderInput({ doc: validDoc(), contract: CONTRACT, policy: null }), ContractError,
    "a second, quietly different copy floor or chapter pattern must be impossible");
});

// ---------------------------------------------------------------- material identity
test("same material inputs give the same identity, regardless of key order", () => {
  const a = validDoc(), b = validDoc();
  assert.equal(renderInputIdentity(a), renderInputIdentity(b), "two identical productions must agree");
  const shuffled = JSON.parse(JSON.stringify(b), function reorder(k, v) { return v; });
  shuffled.special = Object.fromEntries(Object.entries(shuffled.special).reverse());
  shuffled.items = shuffled.items.map((it) => Object.fromEntries(Object.entries(it).reverse()));
  assert.equal(renderInputIdentity(shuffled), renderInputIdentity(a), "object key order is not material");
});

test("every material input moves the identity", () => {
  const base = renderInputIdentity(validDoc());
  const moves = {
    "episode": (d) => { d.episode = "EP743"; },
    "duration": (d) => { d.duration = DURATION + 1; },
    "an accepted media binding": (d) => { d.items[0].img = "assets/history/other.jpg"; },
    "locked media order": (d) => { d.lockedMediaPaths.reverse(); },
    "a source digest (transcript)": (d) => { d.sources.transcript.sha256 = digest("moved"); },
    "a source digest (geometry)": (d) => { d.sources.mediaGeometry.sha256 = digest("moved"); },
    "item semantic group": (d) => { d.items[0].itemGroup = "another-ranked-list"; },
    "item semantic display rank": (d) => { d.items[0].displayRank = 11; },
    "resolved snapped timing": (d) => { d.items[1].announce = 151; },
    "authored hold": (d) => { d.items[0].hold = 4.25; },
    "authored needsPlate": (d) => { d.items[0].needsPlate = true; },
    "authored editorial copy": (d) => { d.items[0].sub = "a different authored subtitle"; },
    "chapter grouping": (d) => { d.chapters[1].membership = [10]; d.chapters[2].membership = [9, 8, 101]; },
    "authored recap window timing": (d) => { d.special.recapWindow.placement.start += 1; },
    "authored recap row timing": (d) => { d.recap[0].t += 1; },
  };
  for (const [what, fn] of Object.entries(moves))
    assert.notEqual(renderInputIdentity(mutate(fn)), base, `${what} must invalidate the render input`);
});

test("runtime noise cannot enter the identity", () => {
  const base = renderInputIdentity(validDoc());
  for (const [what, fn] of Object.entries({
    "a wall-clock stamp": (d) => { d.generatedAt = new Date().toISOString(); },
    "a run id": (d) => { d.producerRunId = "run-8842"; },
    "the producing agent": (d) => { d.producerAgent = "claude"; },
    "a cost figure": (d) => { d.costUsd = 0.42; },
    "a temporary path": (d) => { d.workDir = "C:/Temp/whatever"; },
    "journal append state": (d) => { d.journalOffset = 91; },
    "filesystem mtime": (d) => { d.mtimeMs = 123456789; },
    "a source's path (its bytes are already pinned)": (d) => { d.sources.transcript.file = "build/moved/elsewhere.json"; },
  }))
    assert.equal(renderInputIdentity(mutate(fn)), base, `${what} must not change material identity`);
});

test("serializer is projection-only for every timing-bearing legacy field", () => {
  const doc = validDoc();
  const projected = projectLegacyData({ doc, contract: CONTRACT, policy: POLICY });
  assert.deepEqual(projected.CHAPTERS.map(({ start, end }) => ({ start, end })), doc.chapters.map(({ start, end }) => ({ start, end })), "CHAPTERS[].start/end must be preserved exactly");
  assert.deepEqual(projected.RECAP.map(({ t }) => t), doc.recap.map(({ t }) => t), "RECAP[].t must be preserved exactly");
  // Only legacy SPECIAL slots are projected. recapWindow remains material input for RECAP timing,
  // but it has no legacy SPECIAL export and therefore cannot be a serializer preservation claim.
  for (const [slot, spec] of Object.entries(CONTRACT.contract.exports.SPECIAL.slots || {})) {
    const originals = spec.list ? doc.special[slot] : [doc.special[slot]];
    const outputs = spec.list ? projected.SPECIAL[slot] : [projected.SPECIAL[slot]];
    for (const [index, original] of originals.entries()) {
      assert.ok(original?.placement, `SPECIAL.${slot}[${index}] must retain its source placement package`);
      assert.ok(outputs[index], `SPECIAL.${slot}[${index}] must retain its projected package`);
      for (const field of spec.placement || []) {
        if (!/^(start|end)$/.test(field)) continue;
        assert.equal(outputs[index][field], original.placement[field], `SPECIAL.${slot}[${index}].${field} must be preserved exactly`);
      }
    }
  }
  const originalBytes = serializeLegacyDataModule({ doc, contract: CONTRACT, policy: POLICY });
  const changed = structuredClone(doc);
  changed.special.title.placement.start += 1;
  assert.notEqual(renderInputIdentity(changed), renderInputIdentity(doc), "a material SPECIAL placement timing mutation must change identity");
  assert.notEqual(serializeLegacyDataModule({ doc: changed, contract: CONTRACT, policy: POLICY }), originalBytes, "a valid SPECIAL placement timing mutation must change serialized output");
});

test("filesystem material bytes invalidate output while mtime and runtime logs do not", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "render-input-filesystem-"));
  const transcript = path.join(dir, "transcript.json");
  const journal = path.join(dir, "stage_journal.json");
  const invocationLog = path.join(dir, "tool_invocation_log.json");
  fs.writeFileSync(transcript, "transcript bytes A");
  fs.writeFileSync(journal, "journal A");
  fs.writeFileSync(invocationLog, "log A");
  const make = () => {
    const doc = validDoc();
    doc.sources.transcript.sha256 = crypto.createHash("sha256").update(fs.readFileSync(transcript)).digest("hex");
    return doc;
  };
  const first = make(), firstIdentity = writeRenderInput(path.join(dir, "first.json"), first);
  const firstBytes = fs.readFileSync(path.join(dir, "first.json"), "utf8");
  fs.utimesSync(transcript, new Date(1000), new Date(2000));
  fs.writeFileSync(journal, "journal B"); fs.writeFileSync(invocationLog, "log B");
  const noiseOnly = make(), noiseIdentity = writeRenderInput(path.join(dir, "noise.json"), noiseOnly);
  assert.equal(noiseIdentity, firstIdentity, "mtime-only and runtime-log-only changes must not alter render_input identity");
  assert.equal(fs.readFileSync(path.join(dir, "noise.json"), "utf8"), firstBytes, "mtime-only and runtime-log-only changes must not alter render_input output");
  fs.writeFileSync(transcript, "transcript bytes B");
  const material = make(), materialIdentity = writeRenderInput(path.join(dir, "material.json"), material);
  assert.notEqual(materialIdentity, firstIdentity, "transcript byte/hash change must invalidate render_input identity");
  assert.notEqual(fs.readFileSync(path.join(dir, "material.json"), "utf8"), firstBytes, "transcript byte/hash change must alter render_input output");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("canonicalize preserves array order, because order is part of these values", () => {
  const c = canonicalize({ b: 1, a: [3, 1, 2] });
  assert.deepEqual(Object.keys(c), ["a", "b"]);
  assert.deepEqual(c.a, [3, 1, 2], "locked media order and chapter order are material");
});

test("a hand-edited render input is refused on read", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "render-input-io-"));
  const file = path.join(dir, "nested", "render_input.json");
  const identity = writeRenderInput(file, validDoc());
  assert.equal(readRenderInput(file).episode, "EP742", "a produced artifact reads back clean");
  assert.equal(renderInputIdentity(readRenderInput(file)), identity, "the stamped identity describes the contents");
  const tampered = JSON.parse(fs.readFileSync(file, "utf8"));
  tampered.items[0].sub = "hand-written copy nobody authored";
  fs.writeFileSync(file, JSON.stringify(tampered));
  assert.throws(() => readRenderInput(file), RenderInputError, "hand-editing the artifact must be refused");
  assert.throws(() => readRenderInput(path.join(dir, "absent.json")), RenderInputError, "a missing artifact fails closed");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("itemless documentary render input emits empty ITEMS and recap without weakening ranked-list validation", () => {
  const root = fs.mkdtempSync(path.join(ROOT, ".tmp", "itemless-render-input-"));
  try {
    const profileFile = path.join(root, "build", "intelligence", "channel_profile.json");
    fs.mkdirSync(path.dirname(profileFile), { recursive: true });
    fs.writeFileSync(profileFile, JSON.stringify({ format_id: "documentary", item_structure_mode: "optional" }));
    const special = specialFor();
    const editorialScenes = [
      ...Object.entries(CONTRACT.slots).map(([slot, spec]) => spec.list
        ? { kind: "global", slot, entries: special[slot] }
        : { kind: "global", slot, ...special[slot] }),
      { kind: "chapter", id: "ch0_documentary", memberItemNumbers: [] },
    ];
    const sources = Object.fromEntries(REQUIRED_SOURCE_KINDS.map((kind) => [kind, { file: `build/fixture/${kind}.json`, sha256: digest(kind) }]));
    const doc = produceRenderInput({
      episode: "EP001", contract: CONTRACT, policy: POLICY, sources, durationSec: DURATION,
      storyboardFinal: { durationSec: DURATION, editorialScenes },
      storyboardCompiled: { mediaRows: [{ file: "assets/history/documentary-source.jpg" }] },
      scriptBeats: [{ id: "narrative-intro", narration: "A documentary beat with no ranked item." }],
      entities: [], mediaSelections: { assets: [] }, transcriptWords: [], corpus: CORPUS, root,
    });
    assert.deepEqual(doc.items, []);
    assert.deepEqual(doc.recap, []);
    assert.deepEqual(doc.chapters, [{ id: "ch0_documentary", membership: [], start: 0, end: DURATION }]);
    assert.deepEqual(run(doc, "optional"), [], "a profile-authorized documentary may serialize without ITEMS");
    assert.ok(run({ ...doc, items: [] }).some((error) => error.includes("items must be a non-empty array")), "ranked-list validation remains strict by default");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- runner
let failed = 0;
for (const [name, fn] of cases) {
  try { fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.error(`  ✘ ${name}\n      ${e.message}`); }
}
if (failed) { console.error(`\n✘ render-input contract: ${failed}/${cases.length} cases failed`); process.exit(1); }
console.log(`\n✓ render-input contract: ${cases.length}/${cases.length} cases passed`);
