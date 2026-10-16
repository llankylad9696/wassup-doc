set -euo pipefail
cd '/c/Users/munya/Desktop/TQP hyper/Wassup Doc'
git status --short
test -z "$(git status --porcelain)" || { echo 'Freeze a clean reviewed engine tree first' >&2; exit 1; }
qual_head="$(git rev-parse HEAD)"
node --test build/tools/test_w366_route_geometry.mjs
node --test build/tools/test_w366_scale_geometry.mjs
node --test build/tools/test_w366_callout_binding.mjs
node --test build/tools/test_w366_timeline_motion.mjs
node --test build/tools/test_w366_choropleth_binding.mjs
node --test build/tools/test_designed_scene_qualification.mjs

# Preserve the existing free-review and transmission-authority preflight.
node --input-type=module <<'NODE'
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {standingMediaReviewAuthority} from './build/tools/lib/build_delegation.mjs';
const routing=JSON.parse(fs.readFileSync('build/config/llm_routing.json'));
const caps=JSON.parse(fs.readFileSync('build/config/provider_capabilities.json'));
const spec=routing.tasks['semantic-frame-review'];
const models=[spec.model,...spec.fallbackModels];
assert.equal(spec.provider,'gemini'); assert.equal(spec.mayAccept,false);
assert.equal(spec.maxTokens,4000); assert.equal(spec.allowModelFallback,true);
assert.deepEqual(models,['gemma-4-26b-a4b-it','gemma-4-31b-it','gemini-3.5-flash-lite','gemini-3.1-flash-lite']);
for(const id of models) {
  const c=caps.models.gemini[id];
  assert.equal(c.usable,true); assert.equal(c.pricingKnown,true);
  for(const key of ['inputCacheMiss','inputCacheHit','output']) assert.equal(c.pricing[key],0);
}
assert.ok(standingMediaReviewAuthority(process.cwd(),{provider:'gemini',purpose:'semantic-frame-review'}));
const registry=JSON.parse(fs.readFileSync('build/config/treatment_registry.json'));
const designed=registry.treatments.find(t=>t.id==='designed-scene');
assert.equal(designed.renderer.kind,'subcomposition');
assert.equal(designed.renderer.module,'build/treatments/designed-scene.mjs');
NODE

# A subshell restores the caller's TMP/TEMP/TMPDIR even on failure.
(
  qual_run="$(mktemp -d "$PWD/.tmp/w366-qualification-XXXXXXXX")"
  export TMP="$(cygpath -w "$qual_run")" TEMP="$(cygpath -w "$qual_run")"
  export TMPDIR="$qual_run"
  printf 'Qualification directory: %s\n' "$qual_run"
  node build/tools/render_treatment_fixture.mjs --doctor >"$qual_run/doctor.log" 2>&1
  module_rc=0
  node build/tools/render_treatment_fixture.mjs >"$qual_run/module.log" 2>&1 || module_rc=$?
  treatment_summary="$qual_run/wassupdoc-treatment-fixture-render/summary.json"
  test -s "$treatment_summary" || { echo 'Missing main summary; inspect module.log, do not retry' >&2; exit 1; }
  node --input-type=module - "$treatment_summary" <<'NODE'
import fs from 'node:fs'; import assert from 'node:assert/strict';
const s=JSON.parse(fs.readFileSync(process.argv[2]));
assert.equal(s.schemaVersion,5); assert.equal(s.pixelOnly,false); assert.equal(s.fast,false);
assert.ok(Array.isArray(s.results)&&s.results.length===s.beatCount);
assert.ok(Array.isArray(s.failures));
console.log(JSON.stringify(s.failures,null,2));
NODE
  catalog_rc=0
  node build/tools/render_catalog_adopted_fixture.mjs >"$qual_run/catalog.log" 2>&1 || catalog_rc=$?
  shopt -s nullglob
  catalog_files=("$qual_run"/wassupdoc-catalog-fixture/catalog-adopted-fixture-summary.json)
  test "${#catalog_files[@]}" -eq 1 || { echo 'Expected one catalog summary; inspect catalog.log, do not retry' >&2; exit 1; }
  catalog_summary="${catalog_files[0]}"
  node --input-type=module - "$catalog_summary" <<'NODE'
import fs from 'node:fs'; import assert from 'node:assert/strict';
const s=JSON.parse(fs.readFileSync(process.argv[2]));
assert.equal(s.pixelsPassed,true); assert.equal(s.itemCount,46);
assert.equal(s.semanticReview.rows.length,46); assert.ok(['passed','failed'].includes(s.semanticReview.status));
console.log(JSON.stringify(s.semanticReview.rows.filter(r=>r.verdict!=='PASS'),null,2));
NODE
  printf 'Fixture exits: module=%s catalog=%s\n' "$module_rc" "$catalog_rc"
  test "$(git rev-parse HEAD)" = "$qual_head"
  test -z "$(git status --porcelain)" || { echo 'Source changed during qualification; stop' >&2; exit 1; }
  # Existing local qualification publisher validates current identities and records FAIL as BLOCKED.
  # It does not upload media, publish to a platform, or turn an aggregate exit 1 into PASS.
  node build/tools/publish_treatment_qualification.mjs --treatment-summary "$treatment_summary" --catalog-summary "$catalog_summary"
)
