#!/usr/bin/env bash
# Fast pre-release gate (about 1-3 min): runs, in parallel, every test affected by the commits since the last
# shipped release plus the repo-wide scanners (execution blueprint, architecture regressions). A full
# engine:release takes 15-20 min and reports NEW failures only at the end; on 2026-09-26 one release was lost to
# three failures this check catches in about a minute. Called by ship_release.sh before engine:release.
# Usage: plan/tools/preship_check.sh [base-commit]   (default: the commit the last "release:" commit shipped)
set -uo pipefail
root="${PRESHIP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"; cd "$root"
base="${1:-$(git log --format=%s --grep='^release: engine ' -1 | sed -n 's/.* from \([0-9a-f]\{7,40\}\)$/\1/p')}"
[ -n "$base" ] || { echo "preship: no prior release found; skipping affected tests"; base=HEAD; }
node build/tools/lib/preship_test_requirement.mjs "$base" HEAD || exit $?
jobs="${PRESHIP_CONCURRENCY:-4}"
files=$(git diff --name-only "$base" HEAD -- build production src engine 2>/dev/null | sed 's/^/--file /')   # committed changes only (untracked lane files are not released)
tests=$(node build/tools/affected_tests.mjs $files --dry-run 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{for(const t of JSON.parse(s).tests||[])console.log(typeof t==="string"?t:t.path||t.test)}catch{}})')
stage_tests=$(node -e '
const fs = require("node:fs");
const cp = require("node:child_process");
const base = process.argv[1] || "HEAD";
const changed = cp.execFileSync("git", ["diff", "--name-only", base, "HEAD", "--", "engine"], {encoding: "utf8"});
const stages = new Set([...changed.matchAll(/(?:^|[\/._-])S(\d{2})(?=$|[\/._-])/gmi)].map(match => Number(match[1])));
function collect(directory) {
  return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const relative = `${directory}/${entry.name}`;
    return entry.isDirectory() ? collect(relative) : entry.isFile() && entry.name.endsWith(".mjs") ? [relative] : [];
  });
}
function matchesStage(name, stage) {
  const lower = name.toLowerCase();
  if ([...lower.matchAll(/(?:^|[^a-z0-9])s(\d{2})(?=$|[^a-z0-9])/g)].some(match => Number(match[1]) === stage)) return true;
  return [...lower.matchAll(/s(\d{2})_s(\d{2})/g)].some(match => {
    const first = Number(match[1]), last = Number(match[2]);
    return stage >= Math.min(first, last) && stage <= Math.max(first, last);
  });
}
for (const file of collect("engine/tests")) {
  if ([...stages].some(stage => matchesStage(file.split("/").pop(), stage))) console.log(file);
}
' "$base")
# Release-time surprises cost a 25-minute engine:release each (2026-09-27): run the protected CRITICAL list
# (read from the hardening runner, never copied) and every test that mentions a file this range deleted or renamed.
critical_tests=$(node -e 'const s=require("fs").readFileSync("build/tools/verify_project_hardening.mjs","utf8");const m=s.match(/const CRITICAL = \[([\s\S]*?)\];/);for(const t of (m?m[1]:"").match(/"[^"]+\.mjs"/g)||[]){const n=t.slice(1,-1);console.log(n.includes("/")?n:"build/tools/"+n)}')
gone=$(git diff --name-only --diff-filter=DR "$base" HEAD 2>/dev/null)
path_tests=$(for g in $gone; do grep -rlF --include='test_*.mjs' "$(basename "$g")" build/tools engine/tests 2>/dev/null; done | sort -u)
tests=$(printf '%s\n' $tests $stage_tests $critical_tests $path_tests build/tools/test_execution_blueprint.mjs build/tools/test_architecture_regressions.mjs build/tools/test_schema_check.mjs build/tools/test_failure_policy.mjs | grep -v '^$' | grep -v 'test_engine_release_train\|test_treatment_fixture_render' | sort -u)
count=$(printf '%s\n' "$tests" | grep -c .)
echo "preship: $count test(s) since ${base:0:7} (concurrency $jobs)"
out="$root/.tmp/preship"; rm -rf "$out"; mkdir -p "$out"
printf '%s\n' "$tests" | xargs -P "$jobs" -I{} sh -c 'n=$(basename "{}" .mjs); if timeout 600 node "{}" > "'"$out"'/$n.log" 2>&1; then echo "PASS $n"; else echo "FAIL $n" | tee -a "'"$out"'/FAILED"; fi' | grep -c PASS | sed 's/^/preship: passed /'
if [ -f "$out/FAILED" ]; then
  echo "preship FAILED:"; while read -r _ n; do echo "--- $n"; grep -v '^\s*at ' "$out/$n.log" | tail -4; done < "$out/FAILED"; exit 1
fi
echo "preship: all passed"
