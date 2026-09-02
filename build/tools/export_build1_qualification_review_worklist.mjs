#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { atomicWriteJson } from "./lib/atomic_output.mjs";
import { prepareBuild1QualificationFixtureReviewWorklist } from "./lib/build1_qualification_fixture_media_review.mjs";

const ROOT = process.cwd();
const episode = String(process.argv.find(arg => /^EP\d{3}$/i.test(arg)) || process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE || "").toUpperCase();
if (!episode) throw new Error("qualification review worklist export requires EP### or BUILD1_QUALIFICATION_CANONICAL_EPISODE");
const {relativePath, document} = prepareBuild1QualificationFixtureReviewWorklist({root: ROOT, env: process.env, episode});
const output = path.resolve(ROOT, ...relativePath.split("/"));
atomicWriteJson(output, document);
const bytes = fs.readFileSync(output);
console.log(`BUILD1 QUALIFICATION REVIEW WORKLIST EXPORTED: ${relativePath} (${document.units.length} unsigned units, ${bytes.length} bytes, 0 provider/model calls)`);
