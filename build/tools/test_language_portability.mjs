#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { normalizeAssemblyAiLanguage } from "./lib/assemblyai_language.mjs";

const root = process.cwd();

assert.equal(normalizeAssemblyAiLanguage(), "en_us", "legacy unspecified-language behavior remains US English");
assert.equal(normalizeAssemblyAiLanguage("en-US"), "en_us");
assert.equal(normalizeAssemblyAiLanguage("en_GB"), "en_uk");
assert.equal(normalizeAssemblyAiLanguage("en-AU"), "en_au");
assert.equal(normalizeAssemblyAiLanguage("en-ZA"), "en", "other English regions use provider global English rather than an invented locale code");

for (const [profileLocale, providerCode] of [
  ["es-MX", "es"],
  ["fr-CA", "fr"],
  ["pt-BR", "pt"],
  ["de-DE", "de"],
  ["zh-CN", "zh"],
  ["ja-JP", "ja"],
  ["sn-ZW", "sn"],
  ["sw-KE", "sw"],
  ["hi-IN", "hi"],
  ["ar-EG", "ar"],
]) {
  assert.equal(normalizeAssemblyAiLanguage(profileLocale), providerCode, `${profileLocale} should map to AssemblyAI ${providerCode}`);
}

assert.throws(() => normalizeAssemblyAiLanguage("xx-YY"), /unsupported AssemblyAI language locale/i);
assert.throws(() => normalizeAssemblyAiLanguage("klingon"), /unsupported AssemblyAI language locale/i);

const map = JSON.parse(fs.readFileSync(path.join(root, "production", "EXECUTION_MAP.json"), "utf8"));
const s05 = map.stages.find(stage => stage.id === "S05");
const args = s05?.persistentSupervisor?.workflow?.[0]?.args || [];
assert.ok(args.includes("{channelProfile.audience.language}"), "S05 must route the active channel/profile language into transcription rather than hardcoding English");

const transcriber = fs.readFileSync(path.join(root, "build", "tools", "transcribe_aai.mjs"), "utf8");
assert.match(transcriber, /normalizeAssemblyAiLanguage\(language\)/, "transcription must normalize profile locale at the provider boundary");
assert.match(transcriber, /speech_models:\s*\["universal-3-5-pro",\s*"universal-2"\]/, "transcription must keep the ordered broad-language fallback model pair");

console.log("test_language_portability: PASS (profile locale -> AssemblyAI language_code, multilingual fallback, unknown locale fail-closed)");
