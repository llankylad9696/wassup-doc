#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";
import { resolveLookProfile } from "./lib/creative_director.mjs";
import { resolveSonicIdentity } from "./lib/ambience_planner.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/domain_strategies.json"), "utf8"));
const soundPolicy = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/section_sound_policy.json"), "utf8"));
const ids = ["engineering-megaprojects", "earth-ocean-science", "lost-local-history", "military-engineering-history"];
const expected = {
  "engineering-megaprojects": { providers: ["youtube", "news-archive", "usbr", "haer-loc", "nara", "nps", "loc", "internet-archive", "wikimedia", "commons-agency", "pexels", "pixabay", "unsplash", "openverse"], sound: "driving-industrial", grade: "industrial-blueprint-cool" },
  "earth-ocean-science": { providers: ["commons-agency", "nasa", "wikimedia", "pexels", "pixabay"], sound: "deep-aqueous-spatial", grade: "deep-teal-abyss" },
  "lost-local-history": { providers: ["commons-agency", "nara", "loc", "dpla", "internet-archive", "wikimedia"], sound: "warm-analog-room", grade: "sepia-archival-place" },
  "military-engineering-history": { providers: ["nara", "loc", "internet-archive", "commons-agency", "wikimedia"], sound: "dark-low-tense", grade: "dark-low-archival-steel" },
};

assert.deepEqual(Object.keys(expected).sort(), ids.slice().sort());
assert.ok(config.formatOverlays?.["ambient-longform"], "ambient-longform overlay must be registered");
assert.ok(soundPolicy.identities?.["driving-industrial"]);
assert.ok(soundPolicy.identities?.["deep-aqueous-spatial"]);
assert.ok(soundPolicy.identities?.["warm-analog-room"]);
assert.ok(soundPolicy.identities?.["dark-low-tense"]);
assert.match(fs.readFileSync(path.join(ROOT, "build/tools/channel_init.mjs"), "utf8"), /value\("--format"\)/);
assert.match(fs.readFileSync(path.join(ROOT, "build/tools/channel_init.mjs"), "utf8"), /format_overlay/);

function copyFixtureRoot() {
  const temp = makeTestTempDir("wassup-niche-presets-");
  fs.mkdirSync(path.join(temp, "build/config"), { recursive: true });
  fs.mkdirSync(path.join(temp, "build/intelligence"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "build/config/domain_strategies.json"), path.join(temp, "build/config/domain_strategies.json"));
  fs.copyFileSync(path.join(ROOT, "build/config/section_sound_policy.json"), path.join(temp, "build/config/section_sound_policy.json"));
  return temp;
}

const results = [];
for (const id of ids) {
  const temp = copyFixtureRoot();
  try {
    const profile = { channel_id: `fixture-${id}`, domain_strategy: id, niche_id: id, format_id: "documentary", profile_mix: {}, audience: { language: "en-US" }, editorial: {}, confidence: 1, evidence: ["niche preset fixture"] };
    fs.writeFileSync(path.join(temp, "build/intelligence/channel_profile.json"), `${JSON.stringify(profile)}\n`);
    const domain = resolveDomainStrategy(temp);
    assert.equal(domain.id, id);
    assert.equal(domain.options.preferredProviders.join("|"), config.strategies[id].mediaPlan.preferredProviders.join("|"));
    assert.deepEqual(domain.sourceLadder, expected[id].providers);
    if (id === "earth-ocean-science") assert.deepEqual(domain.sourcing.dataSources, ["ncei-access"], "earth-ocean science exposes NCEI as a data-only source");
    assert.equal(domain.lookProfile.grade, expected[id].grade);
    assert.equal(domain.lookProfile.sonicIdentity.id, expected[id].sound);
    const look = resolveLookProfile(temp);
    assert.equal(look.grade, expected[id].grade);
    assert.equal(look.sonicIdentity.id, expected[id].sound);
    const sonic = resolveSonicIdentity({ look, domainStrategy: domain });
    assert.equal(sonic.id, expected[id].sound);
    results.push(`${id}/${sonic.id}`);

    profile.format_overlay = "ambient-longform";
    fs.writeFileSync(path.join(temp, "build/intelligence/channel_profile.json"), `${JSON.stringify(profile)}\n`);
    const ambient = resolveDomainStrategy(temp);
    const ambientLook = resolveLookProfile(temp);
    assert.equal(ambient.formatOverlayId, "ambient-longform");
    assert.deepEqual(ambientLook.aslTargetBand, [8, 12]);
    assert.equal(ambient.options.bodyTargetSec, 12);
    assert.equal(ambient.options.minShotSec, 8);
    assert.equal(ambient.treatments.pacing.maxHeavyPerMinute, 1);
    assert.equal(ambient.formatOverlay.sound.continuousAmbience, true);
  } finally {
    removeTempDirSafe(temp);
  }
}

console.log(`test_niche_presets: PASS (${results.join(", ")}; ambient-longform overlay resolved for all presets)`);
