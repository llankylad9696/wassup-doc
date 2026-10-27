import assert from "node:assert/strict";
import {execFileSync, spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {test} from "node:test";

const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sourceBuild = path.join(checkout, "plan/tools/lane_build.sh");
const tempParent = path.join(checkout, ".tmp");
const prefix = `lane-build-one-shot-${process.pid}-`;
const gitBash = process.platform === "win32" && fs.existsSync("C:/Program Files/Git/bin/bash.exe")
  ? "C:/Program Files/Git/bin/bash.exe"
  : (process.env.BASH || "bash");

function write(file, contents) {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  fs.writeFileSync(file, contents);
}

function git(root, args) {
  return execFileSync("git", args, {cwd:root, encoding:"utf8", stdio:["ignore", "pipe", "pipe"]}).trim();
}

function fixture() {
  fs.mkdirSync(tempParent, {recursive:true});
  const root = fs.mkdtempSync(path.join(tempParent, prefix));
  const put = (relative, contents) => write(path.join(root, relative), contents);
  git(root, ["init", "-q"]);
  git(root, ["config", "user.name", "W391 fixture"]);
  git(root, ["config", "user.email", "w391-fixture@example.invalid"]);
  put(".gitignore", ".tmp/\n");
  put(".tmp/.keep", "fixture temp root\n");
  put("plan/tools/lane_build.sh", fs.readFileSync(sourceBuild));
  put("plan/tools/lane.sh", `#!/usr/bin/env bash
set -eu
order="$1"; report="$2"; root="$(cygpath -u "$FIXTURE_ROOT")"; id="$(basename "$(dirname "$order")")"
count="$root/.tmp/dispatch-count"; mkdir -p "$root/.tmp"
value=0; [ ! -f "$count" ] || value="$(cat "$count")"; echo "$((value + 1))" > "$count"
printf '%s' "\${LANE_ROUTE-unset}" > "$root/.tmp/observed-route"
git -C "$root" worktree add --detach "$root/.worktrees/$id" HEAD >/dev/null
mode="\${LANE_TEST_MODE:-success}"
if [ "$mode" = no-change ]; then :
else
  printf 'lane result\\n' > "$root/.worktrees/$id/change.txt"
fi
if [ "$mode" = scope ]; then printf 'out of scope\\n' > "$root/.worktrees/$id/unlisted.txt"; fi
if [ "$mode" = dispatch-fail ]; then printf '%s-READY-TO-SHIP: yes\\n' "$id" > "$report"; exit 7; fi
if [ "$mode" = report-missing ]; then exit 0; fi
if [ "$mode" = report-unready ]; then printf '%s-READY-TO-SHIP: no\\n' "$id" > "$report"; exit 0; fi
printf 'stub completed\\n%s-READY-TO-SHIP: yes\\n' "$id" > "$report"
`);
  put("plan/tools/lane_retry.sh", "#!/usr/bin/env bash\necho invoked > \"$FIXTURE_ROOT/.tmp/retry-invoked\"\nexit 99\n");
  put("plan/tools/prepare_lane_dependencies.mjs", "process.exit(0);\n");
  put("plan/tools/auto_tier_targets.mjs", "process.exit(0);\n");
  put("build/tools/check_undefined_identifiers.mjs", "process.exit(process.env.LANE_TEST_GUARD_FAIL ? 1 : 0);\n");
  // lane_build records acceptance rows through the real reuse ledger (W456A); copy it and its local imports.
  for (const lib of ["reuse_ledger.mjs", "reuse_identity.mjs", "env.mjs"]) put(`build/tools/lib/${lib}`, fs.readFileSync(path.join(checkout, "build/tools/lib", lib)));
  for (const guard of [
    "test_architecture_regressions.mjs",
    "test_execution_blueprint.mjs",
    "test_rule_registry.mjs",
    "test_production_model_routes.mjs",
  ]) put(`build/tools/${guard}`, "process.exit(process.env.LANE_TEST_GUARD_FAIL ? 1 : 0);\n");
  put("plan/tools/accept.mjs", `import {execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
if (process.env.LANE_TEST_ACCEPT_FAIL) process.exit(9);
if (process.env.LANE_TEST_CONFLICT) {
  const root = process.env.FIXTURE_ROOT;
  fs.writeFileSync(path.join(root, "change.txt"), "root concurrent change\\n");
  execFileSync("git", ["-C", root, "add", "change.txt"]);
  execFileSync("git", ["-C", root, "-c", "user.name=W391 fixture", "-c", "user.email=w391-fixture@example.invalid", "commit", "-qm", "concurrent root change"]);
}
`);
  put("plan/orders/W270/SCHEMATICS/INDEX.md", "W391 fixture index\\n");
  put("plan/orders/W270/SCHEMATICS/W999.astra.md", `Design: fixture\n\nFiles:\nchange.txt\n\nAcceptance:\nnode plan/tools/accept.mjs\n`);
  put("plan/orders/W999/W999-01.md", "Kind: implementation\nWorker: gpt-6-luna\n\nFixture original order.\n");
  put("change.txt", "base\n");
  for (const relative of ["plan/tools/lane_build.sh", "plan/tools/lane.sh", "plan/tools/lane_retry.sh"]) {
    try { fs.chmodSync(path.join(root, relative), 0o755); } catch {}
  }
  git(root, ["add", "-A"]);
  git(root, ["add", "-f", ".tmp/.keep"]);
  git(root, ["update-index", "--chmod=+x", "plan/tools/lane.sh", "plan/tools/lane_retry.sh"]);
  git(root, ["commit", "-qm", "fixture base"]);
  return {
    root,
    cleanup() {
      const resolvedParent = fs.realpathSync(tempParent);
      const resolved = fs.realpathSync(root);
      assert.equal(path.dirname(resolved), resolvedParent, "fixture cleanup must stay directly under this worktree .tmp");
      assert.ok(path.basename(resolved).startsWith(prefix), "fixture cleanup must target only this test's named root");
      fs.rmSync(resolved, {recursive:true, force:true});
    },
  };
}

function run(t, {mode="success", route="codex", acceptFail=false, guardFail=false, conflict=false} = {}) {
  const f = fixture();
  t.after(() => f.cleanup());
  const env = {
    ...process.env,
    LANE_ROUTE:undefined,
    FIXTURE_ROOT:f.root,
    LANE_TEST_MODE:mode,
    LANE_TEST_ACCEPT_FAIL:acceptFail ? "1" : "",
    LANE_TEST_GUARD_FAIL:guardFail ? "1" : "",
    LANE_TEST_CONFLICT:conflict ? "1" : "",
    // The W999 fixture repo has no engine test runner; the affected-test merge gate is exercised by real lanes.
    LANE_BUILD_SKIP_AFFECTED:"1",
  };
  const result = spawnSync(gitBash, ["plan/tools/lane_build.sh", "W999", route], {
    cwd:f.root, env, encoding:"utf8", timeout:120_000,
  });
  const orderDir = path.join(f.root, "plan/orders/W999");
  const countPath = path.join(f.root, ".tmp/dispatch-count");
  return {
    ...f,
    result,
    orderDir,
    dispatches:fs.existsSync(countPath) ? Number(fs.readFileSync(countPath, "utf8")) : 0,
    observedRoute:fs.existsSync(path.join(f.root, ".tmp/observed-route"))
      ? fs.readFileSync(path.join(f.root, ".tmp/observed-route"), "utf8")
      : undefined,
  };
}

function assertBlockedOnce(result, expected) {
  assert.notEqual(result.result.status, 0, result.result.stderr || result.result.stdout);
  const verify = fs.readFileSync(path.join(result.orderDir, "W999.verify0.txt"), "utf8");
  assert.equal(result.dispatches, 1, `dispatch count mismatch; stdout=${result.result.stdout}; stderr=${result.result.stderr}; verify=${verify}`);
  const blocked = fs.readFileSync(path.join(result.orderDir, "W999.BLOCKED"), "utf8");
  assert.equal(blocked, verify);
  assert.match(verify, expected);
  assert.equal(fs.readdirSync(result.orderDir).some(name => /FIX\d/.test(name)), false);
  assert.equal(fs.existsSync(path.join(result.orderDir, "W999.verify1.txt")), false);
  assert.equal(fs.existsSync(path.join(result.orderDir, "W999.verify2.txt")), false);
}

test("one direct Codex dispatch passes director checks and integrates", t => {
  const result = run(t, {route:"codex"});
  assert.equal(result.result.status, 0, result.result.stderr || result.result.stdout);
  assert.equal(result.dispatches, 1);
  // W784: lane_build.sh sets no route override; lane.sh runs the Codex subscription by default.
  assert.equal(result.observedRoute, "unset");
  assert.match(fs.readFileSync(path.join(result.orderDir, "W999.verify0.txt"), "utf8"), /\[0\] node plan\/tools\/accept\.mjs/);
  assert.ok(fs.existsSync(path.join(result.orderDir, "W999.MERGED")));
  assert.equal(git(result.root, ["show", "HEAD:change.txt"]), "lane result");
  assert.equal(fs.existsSync(path.join(result.root, ".tmp/retry-invoked")), false);
});

for (const mode of ["dispatch-fail", "report-missing", "report-unready"]) {
  test(`${mode} stops before director acceptance`, t => {
    const result = run(t, {mode});
    assertBlockedOnce(result, /\[DISPATCH\]/);
    assert.equal(fs.existsSync(path.join(result.orderDir, "W999.MERGED")), false);
  });
}

for (const scenario of [
  {name:"acceptance", options:{acceptFail:true}, evidence:/\[9\] node plan\/tools\/accept\.mjs/},
  {name:"guard", options:{guardFail:true}, evidence:/\[1\] node build\/tools\/test_architecture_regressions\.mjs/},
  {name:"scope", options:{mode:"scope"}, evidence:/\[SCOPE\] unlisted\.txt/},
  {name:"no-change", options:{mode:"no-change"}, evidence:/\[NOCHANGE\]/},
]) {
  test(`${scenario.name} failure blocks after one dispatch without a FIX order`, t => {
    const result = run(t, scenario.options);
    assertBlockedOnce(result, scenario.evidence);
    assert.equal(fs.existsSync(path.join(result.orderDir, "W999.MERGED")), false);
  });
}

test("cherry-pick conflict aborts root integration and retains verified worktree commit", t => {
  const result = run(t, {conflict:true});
  assertBlockedOnce(result, /\[CONFLICT\] root cherry-pick conflicted and was aborted/);
  const worktreeHead = git(path.join(result.root, ".worktrees/W999"), ["rev-parse", "HEAD"]);
  assert.match(git(path.join(result.root, ".worktrees/W999"), ["show", "-s", "--format=%s", "HEAD"]), /W999: Luna implementation/);
  assert.equal(fs.existsSync(path.join(result.root, ".git/CHERRY_PICK_HEAD")), false);
  assert.equal(git(result.root, ["show", "HEAD:change.txt"]), "root concurrent change");
  assert.equal(git(result.root, ["cat-file", "-t", worktreeHead]), "commit");
});

test("build flow invokes lane.sh directly, never lane_retry.sh, and contains no automatic FIX loop", () => {
  const source = fs.readFileSync(sourceBuild, "utf8");
  assert.match(source, /plan\/tools\/lane\.sh "\$1" "\$report" "\$d\/\$id\.log" "\$\{LANE_BUILD_MODEL:-gpt-6-luna\}" 1 >\/dev\/null 2>&1/);
  assert.doesNotMatch(source, /lane_retry\.sh|for round in 0 1 2|FIX\$\(/);
  assert.match(source, /verify0\.txt/);
});

test("lane build exposes no removed provider route", () => {
  const laneBuild = fs.readFileSync(sourceBuild, "utf8");
  assert.doesNotMatch(laneBuild, /agent[-_.]?space/i);
});

// 2026-10-09: lanes run the preship affected-test selector before merging, and wait on this repo's ship_release
// activity marker (never a machine-wide process-name match, which also caught fixture repos).
{
  const laneBuild = fs.readFileSync(new URL("./lane_build.sh", import.meta.url), "utf8");
  const ship = fs.readFileSync(new URL("./ship_release.sh", import.meta.url), "utf8");
  assert.match(laneBuild, /node build\/tools\/affected_tests\.mjs --preship --base "\$sha~1" --head "\$sha"/);
  assert.match(laneBuild, /\.tmp\/ship_release\.active/);
  assert.doesNotMatch(laneBuild, /grep -E "\[s\]hip_release/);
  // 2026-10-22 (2e9d985c4): the marker is written after a live other ship is refused (one ship at a time).
  assert.match(ship, /ship_lock="\$root\/\.tmp\/ship_release\.active"/);
  assert.match(ship, /kill -0 "\$other_ship"[^\n]*\n\s*echo "\[ship\] another ship is running[^\n]*exit 11\nfi\necho "\$\$" > "\$ship_lock"/);
}
