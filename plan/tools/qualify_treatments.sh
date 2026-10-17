#!/usr/bin/env bash
# Full treatment qualification (2026-10-16, replaces the W366-era runner and .tmp/f17/qual_full.sh): both fixtures render in parallel
# (GPU), each runs the deterministic HyperFrames check gate then the pinned semantic review (lib/treatment_fixture_qa.mjs), then
# publish_treatment_qualification.mjs writes receipts (it refuses semantic-review PASS rows without a matching calibration receipt).
# Gate: no PASS lost against the receipts before the run, plus every id in QUAL_REQUIRED (space separated) PASS.
# Usage: bash plan/tools/qualify_treatments.sh            (outputs in .tmp/qualification/<stamp>/)
set -u
cd "$(dirname "$0")/../.."
inputs=(build/treatments build/tools/render_treatment_fixture.mjs build/tools/render_catalog_adopted_fixture.mjs
  build/tools/lib/treatment_qa_review.mjs build/tools/lib/treatment_check_gate.mjs build/tools/lib/treatment_fixture_qa.mjs
  build/tools/lib/treatment_registry.mjs build/config/treatment_qa_profiles.json build/config/treatment_registry.json build/config/llm_routing.json)
test -z "$(git status --porcelain -- "${inputs[@]}")" || { echo "qualification inputs are dirty: commit first" >&2; exit 1; }
node --input-type=module -e '
import {readSemanticReviewRouting, validateSemanticReviewRoutes} from "./build/tools/lib/treatment_qa_review.mjs";
const r = validateSemanticReviewRoutes(readSemanticReviewRouting(process.cwd()).routing);
if (!r.ok) { console.error("semantic review routes invalid: " + r.errors.join("; ")); process.exit(1); }' || exit 1
T="$(node -p 'require("os").tmpdir()')"; O=".tmp/qualification/$(date +%Y%m%d_%H%M%S)"; mkdir -p "$O"
echo "start $(date +%T) head $(git rev-parse --short HEAD) -> $O"
s=$(date +%s)
( timeout 4200 node build/tools/render_treatment_fixture.mjs > "$O/treatment.out" 2>&1; echo "treatment rc=$? secs=$(( $(date +%s)-s ))" > "$O/treatment.rc" ) &
( timeout 4200 node build/tools/render_catalog_adopted_fixture.mjs > "$O/catalog.out" 2>&1; echo "catalog rc=$? secs=$(( $(date +%s)-s ))" > "$O/catalog.rc" ) &
wait
cat "$O/treatment.rc" "$O/catalog.rc"; tail -2 "$O/treatment.out" | cut -c1-300; tail -2 "$O/catalog.out" | cut -c1-300
treatment_summary="$T/wassupdoc-treatment-fixture-render/summary.json"; catalog_summary="$T/wassupdoc-catalog-fixture/catalog-adopted-fixture-summary.json"
cp "$treatment_summary" "$O/treatment-summary.json" 2>/dev/null; cp "$catalog_summary" "$O/catalog-summary.json" 2>/dev/null
node -e 'const fs=require("fs");const d="build/qualification/treatments/receipts";const o={};for(const f of fs.readdirSync(d))o[f.replace(".json","")]=JSON.parse(fs.readFileSync(d+"/"+f,"utf8")).verdict;fs.writeFileSync(process.argv[1],JSON.stringify(o));' "$O/verdicts_before.json"
node build/tools/publish_treatment_qualification.mjs --treatment-summary "$treatment_summary" --catalog-summary "$catalog_summary" > "$O/publish.out" 2>&1; echo "publish rc=$?"; tail -4 "$O/publish.out" | cut -c1-300
node -e 'const fs=require("fs");const d="build/qualification/treatments/receipts";const b=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const a={};for(const f of fs.readdirSync(d))a[f.replace(".json","")]=JSON.parse(fs.readFileSync(d+"/"+f,"utf8")).verdict;
const ch=Object.keys({...a,...b}).filter(k=>a[k]!==b[k]).map(k=>k+":"+b[k]+"->"+a[k]);console.log("PASS before",Object.values(b).filter(v=>v==="PASS").length,"after",Object.values(a).filter(v=>v==="PASS").length,"changes",ch.join(" ")||"none");
const need=(process.env.QUAL_REQUIRED||"").split(/\s+/).filter(Boolean);const bad=need.filter(k=>a[k]!=="PASS");const lost=Object.keys(b).filter(k=>b[k]==="PASS"&&a[k]!=="PASS");
console.log(bad.length||lost.length?"GATE FAIL need "+bad.join(",")+" lost "+lost.join(","):"GATE PASS");process.exit(bad.length||lost.length?2:0)' "$O/verdicts_before.json"
gate=$?
# A failed gate never leaves regressed receipts or capability snapshots in the working tree (production reads them): keep the
# published copies under $O for diagnosis and restore the committed ones.
if [ "$gate" -ne 0 ]; then
  mkdir -p "$O/published" && cp -r build/qualification/treatments build/config/treatment_registry.json "$O/published/" 2>/dev/null
  git checkout -- build/qualification/treatments build/config/treatment_registry.json && echo "restored committed receipts (published copies in $O/published)"
fi
echo "done $(date +%T)"
exit "$gate"
