#!/usr/bin/env bash
# Full treatment qualification (2026-10-16, replaces the W366-era runner and .tmp/f17/qual_full.sh): the two fixtures run in parallel
# (reviews are cached per treatment content and bounded, see lib/treatment_fixture_qa.mjs);
# each runs the deterministic HyperFrames check gate then the pinned semantic review (lib/treatment_fixture_qa.mjs), then
# publish_treatment_qualification.mjs writes receipts (it refuses semantic-review PASS rows without a matching calibration receipt).
# Gate: publish succeeded; no PASS lost against the receipts before the run, except ids named in QUAL_ACCEPT_LOST="id=reason;id=reason"
# (a deliberate, logged acceptance of a defect the run found); every id in QUAL_REQUIRED (space separated) PASS.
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
# Parallel again (2026-10-17): reviews are now keyed by each treatment's rendered content (unchanged treatments reuse their cached
# verdict) and bounded per fixture, so the two fixtures no longer saturate the keys the way two serial full re-reviews did.
# --incremental: only treatments without a stored PASS for their current content/producer/gate/reviewer/profile are rendered,
# checked and reviewed; the rest merge their stored evidence (QUAL_FULL=1 forces a full treatment fixture run).
incremental=--incremental; [ "${QUAL_FULL:-0}" = 1 ] && incremental=
( timeout 4200 node build/tools/render_treatment_fixture.mjs $incremental > "$O/treatment.out" 2>&1; echo "treatment rc=$? secs=$(( $(date +%s)-s ))" > "$O/treatment.rc" ) &
( timeout 4200 node build/tools/render_catalog_adopted_fixture.mjs > "$O/catalog.out" 2>&1; echo "catalog rc=$? secs=$(( $(date +%s)-s ))" > "$O/catalog.rc" ) &
wait
cat "$O/treatment.rc" "$O/catalog.rc"; tail -2 "$O/treatment.out" | cut -c1-300; tail -2 "$O/catalog.out" | cut -c1-300
treatment_summary="$T/wassupdoc-treatment-fixture-render/summary.json"; catalog_summary="$T/wassupdoc-catalog-fixture/catalog-adopted-fixture-summary.json"
cp "$treatment_summary" "$O/treatment-summary.json" 2>/dev/null; cp "$catalog_summary" "$O/catalog-summary.json" 2>/dev/null
# Wall-clock review (rule: every run's phases are measured): renders, gate, review, and how many reviews were served from cache.
# A summary older than this run's start is a previous run's (the fixture crashed before writing): say so, never report its times.
node -e 'const started = Number(process.argv[1]) * 1000; for (const f of process.argv.slice(2)) { try { const s = require(require("path").resolve(f)); const r = s.semanticReview || {}; const rows = r.rows || [];
  if (!(Date.parse(s.generatedAt || 0) >= started)) { console.log("WALLCLOCK " + f.split(/[\\/]/).pop() + ": STALE (generated " + s.generatedAt + ", before this run)"); continue; }
  const renders = (s.renders || []).map(x => Math.round(x.elapsedSeconds) + "s").join("+") || (s.wallClock ? Math.round(s.wallClock.render / 1000) + "s" : "?");
  console.log("WALLCLOCK " + f.split(/[\\/]/).pop() + ": renders " + renders + ", gate " + Math.round((r.wallClock?.gateMs ?? r.deterministicGate?.wallClockMs ?? 0) / 1000) + "s, review " + Math.round((r.wallClock?.reviewMs ?? 0) / 1000) + "s (cache hits " + (r.deterministicGate?.cacheHits ?? 0) + "/" + (r.deterministicGate?.cases ?? 0) + "), reviews " + rows.length + " (cache hits " + rows.filter(x => x.cacheHit).length + ", stored evidence " + rows.filter(x => x.evidenceReused).length + ")" + (s.evidenceReuse ? ", units rendered " + s.evidenceReuse.renderedUnits.length + " reused " + s.evidenceReuse.reusedUnits.length : "")); } catch (e) { console.log("WALLCLOCK " + f + ": unreadable " + e.message); } }' "$s" "$O/treatment-summary.json" "$O/catalog-summary.json"
node -e 'const fs=require("fs");const d="build/qualification/treatments/receipts";const o={};for(const f of fs.readdirSync(d))o[f.replace(".json","")]=JSON.parse(fs.readFileSync(d+"/"+f,"utf8")).verdict;fs.writeFileSync(process.argv[1],JSON.stringify(o));' "$O/verdicts_before.json"
node build/tools/publish_treatment_qualification.mjs --treatment-summary "$treatment_summary" --catalog-summary "$catalog_summary" > "$O/publish.out" 2>&1; publish=$?; echo "publish rc=$publish"; tail -4 "$O/publish.out" | cut -c1-300
node -e 'const fs=require("fs");const d="build/qualification/treatments/receipts";const b=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const a={};for(const f of fs.readdirSync(d))a[f.replace(".json","")]=JSON.parse(fs.readFileSync(d+"/"+f,"utf8")).verdict;
const ch=Object.keys({...a,...b}).filter(k=>a[k]!==b[k]).map(k=>k+":"+b[k]+"->"+a[k]);console.log("PASS before",Object.values(b).filter(v=>v==="PASS").length,"after",Object.values(a).filter(v=>v==="PASS").length,"changes",ch.join(" ")||"none");
const need=(process.env.QUAL_REQUIRED||"").split(/\s+/).filter(Boolean);const bad=need.filter(k=>a[k]!=="PASS");
const accepted=Object.fromEntries((process.env.QUAL_ACCEPT_LOST||"").split(";").map(p=>p.split("=")).filter(p=>p[0]&&p[1]).map(([k,...r])=>[k.trim(),r.join("=").trim()]));
const allLost=Object.keys(b).filter(k=>b[k]==="PASS"&&a[k]!=="PASS");const lost=allLost.filter(k=>!accepted[k]);
for(const k of allLost.filter(k=>accepted[k]))console.log("ACCEPTED LOSS "+k+": "+accepted[k]);
const publishFailed=process.argv[2]!=="0";if(publishFailed)console.log("publish failed: receipts were not regenerated");
const fail=publishFailed||bad.length||lost.length;console.log(fail?"GATE FAIL need "+bad.join(",")+" lost "+lost.join(","):"GATE PASS");process.exit(fail?2:0)' "$O/verdicts_before.json" "$publish"
gate=$?
# A failed gate never leaves regressed receipts or capability snapshots in the working tree (production reads them): keep the
# published copies under $O for diagnosis and restore the committed ones.
if [ "$gate" -ne 0 ]; then
  mkdir -p "$O/published" && cp -r build/qualification/treatments build/config/treatment_registry.json "$O/published/" 2>/dev/null
  git checkout -- build/qualification/treatments build/config/treatment_registry.json && echo "restored committed receipts (published copies in $O/published)"
fi
echo "done $(date +%T)"
exit "$gate"
