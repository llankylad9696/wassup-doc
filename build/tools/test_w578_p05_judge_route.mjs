#!/usr/bin/env node
// W578: the W567 Haiku judge never ran in production. p_stage_runtime spread every production media service into the stage
// services, including the legacy Gemma p05VisualJudge, and p05_checks takes any p05VisualJudge in context.services for an
// injected judge, so EP001 P05 (2026-10-14) judged with Gemma plus Luna text relevance (27 of 44 pairs relevance UNKNOWN).
// The runtime now strips that judge, and a production P05 verdict from any other model fails as ROUTE_DRIFT.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const tools = path.dirname(fileURLToPath(import.meta.url));
const runtime = fs.readFileSync(path.join(tools, "lib", "p_stage_runtime.mjs"), "utf8");
const pair = fs.readFileSync(path.join(tools, "lib", "p05_pair.mjs"), "utf8");
const services = fs.readFileSync(path.join(tools, "lib", "p_production_media_services.mjs"), "utf8");

assert.match(runtime, /const \{p05VisualJudge:legacyGemmaVisualJudge,\.\.\.productionServices\}=createProductionMediaServices\(\{context\}\);/,
  "the runtime strips the legacy visual judge from the production services");
assert.match(runtime, /context\.services=\{\.\.\.context\.services,\.\.\.productionServices\};/, "only the stripped services enter the stage");
assert.doesNotMatch(runtime, /context\.services=\{\.\.\.context\.services,\.\.\.createProductionMediaServices\(/, "the unstripped spread is gone");
assert.match(pair, /const visualJudge=context\.services\?\.p05VisualJudge\|\|createP05ClaudeVisualJudge\(/, "with no injected judge P05 builds the Haiku judge");
assert.match(pair, /p05ClaudeJudgeActive:!context\.services\?\.p05VisualJudge/, "the Haiku judge drives acceptance when nothing is injected");
assert.match(pair, /if\(!context\.services\?\.p05VisualJudge&&reviewed\?\.visualAssessment&&!P05_JUDGE_MODELS\.includes\(reviewed\.visualAssessment\.model\)\)throw Object\.assign\(new Error\(`P05 visual verdict came from/,
  "a production verdict from another model is route drift");
assert.match(pair, /ROUTE_DRIFT="ROUTE_DRIFT"/);
assert.match(pair, /\{code:ROUTE_DRIFT\}/);
assert.ok(!/\bROUTE_DRIFT\b/.test(pair.match(/const deferredCodes=new Set\(\[[^\]]*\]\)/)?.[0] || ""), "route drift fails the stage; it is never a quiet deferral");
// Every key a production services object exposes, minus the stripped judge, may enter context.services; the judge never does.
const keys = [...services.matchAll(/^\s{4}(?:async )?([A-Za-z0-9]+)(?:\(|:)/gm)].map(match => match[1]);
assert.ok(keys.includes("p05VisualJudge"), "the legacy judge still exists for its own legacy tests");
console.log("test_w578_p05_judge_route: PASS");
