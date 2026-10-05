import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {test} from "node:test";
import {fileURLToPath} from "node:url";
import {prepareLaneDependencies, REQUIRED_MODULES} from "./prepare_lane_dependencies.mjs";

const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tempBase = path.join(checkout, ".tmp");
const testPrefix = `prepare-lane-dependencies-${process.pid}-`;
function fixture(missing = []) {
  fs.mkdirSync(tempBase, {recursive:true});
  const base = fs.mkdtempSync(path.join(tempBase, testPrefix));
  const engine = path.join(base, "engine"), worktree = path.join(engine, ".worktrees", "W999");
  fs.mkdirSync(path.join(engine, ".worktrees"), {recursive:true});
  fs.mkdirSync(worktree);
  fs.mkdirSync(path.join(engine, "node_modules"));
  fs.writeFileSync(path.join(engine, "package.json"), "{}\n");
  fs.writeFileSync(path.join(worktree, "package.json"), "{}\n");
  for (const name of REQUIRED_MODULES) {
    if (missing.includes(name)) continue;
    const directory = path.join(engine, "node_modules", name);
    fs.mkdirSync(directory, {recursive:true});
    fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({main:"index.cjs"}));
    fs.writeFileSync(path.join(directory, "index.cjs"), `module.exports = ${JSON.stringify(name)};\n`);
  }
  const links = [];
  return {
    base, engine, worktree, links,
    link(target, linkPath) {
      fs.symlinkSync(target, linkPath, process.platform === "win32" ? "junction" : "dir");
      links.push(linkPath);
    },
    cleanup() {
      for (const linkPath of links.reverse()) {
        try { fs.unlinkSync(linkPath); } catch (error) { if (error.code !== "ENOENT") throw error; }
      }
      const resolvedBase = fs.realpathSync(base), resolvedTmp = fs.realpathSync(tempBase);
      assert.notEqual(resolvedBase, resolvedTmp);
      assert.equal(path.dirname(resolvedBase), resolvedTmp);
      assert.ok(path.basename(resolvedBase).startsWith(testPrefix));
      fs.rmSync(resolvedBase, {recursive:true, force:true});
    }
  };
}

function withFixture(t, missing = []) {
  const value = fixture(missing);
  t.after(() => value.cleanup());
  return value;
}

function linkOrSkip(t, value, target, linkPath) {
  try { value.link(target, linkPath); return true; }
  catch (error) { t.skip(`directory link creation unavailable (${error.code || error.name})`); return false; }
}

test("real dependencies copy into an absent lane directory", t => {
  const f = withFixture(t);
  const result = prepareLaneDependencies({root:f.engine, worktree:f.worktree});
  const destination = path.join(f.worktree, "node_modules");
  assert.equal(result.mode, "real-copy");
  assert.equal(fs.lstatSync(destination).isDirectory(), true);
  for (const name of REQUIRED_MODULES) {
    assert.equal(fs.readFileSync(path.join(destination, name, "index.cjs"), "utf8"), `module.exports = ${JSON.stringify(name)};\n`);
  }
  const resolved = createRequire(path.join(f.worktree, "package.json")).resolve("acorn");
  const relative = path.relative(destination, resolved);
  assert.ok(relative && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
});

test("existing real dependency tree is refreshed without deleting extras", t => {
  const f = withFixture(t);
  const source = path.join(f.engine, "node_modules"), destination = path.join(f.worktree, "node_modules");
  fs.mkdirSync(path.join(destination, "acorn"), {recursive:true});
  fs.writeFileSync(path.join(destination, "acorn", "index.cjs"), "old content\n");
  fs.writeFileSync(path.join(destination, "unrelated-sentinel.txt"), "preserve me\n");
  const sourceBytes = fs.readFileSync(path.join(source, "acorn", "index.cjs"));
  fs.writeFileSync(path.join(source, ".main-junction"), "source sentinel\n");
  const result = prepareLaneDependencies({root:f.engine, worktree:f.worktree});
  assert.equal(result.mode, "real-copy");
  assert.equal(fs.readFileSync(path.join(destination, "acorn", "index.cjs"), "utf8"), `module.exports = "acorn";\n`);
  assert.equal(fs.readFileSync(path.join(destination, "unrelated-sentinel.txt"), "utf8"), "preserve me\n");
  assert.deepEqual(fs.readFileSync(path.join(source, "acorn", "index.cjs")), sourceBytes);
  assert.equal(fs.existsSync(path.join(destination, ".main-junction")), false);
});

test("outside and overlapping destinations are refused before writes", t => {
  const f = withFixture(t);
  const sourceMarker = path.join(f.engine, "node_modules", "acorn", "index.cjs");
  const original = fs.readFileSync(sourceMarker);
  const outside = path.join(f.base, "outside", "W998");
  fs.mkdirSync(outside, {recursive:true});
  assert.throws(() => prepareLaneDependencies({root:f.engine, worktree:outside}));
  assert.throws(() => prepareLaneDependencies({root:f.engine, worktree:path.join(f.engine, "node_modules")}));
  assert.equal(fs.existsSync(path.join(outside, "node_modules")), false);
  assert.equal(fs.existsSync(path.join(f.worktree, "node_modules")), false);
  assert.deepEqual(fs.readFileSync(sourceMarker), original);
});

test("source dependency root link is refused before copying", t => {
  const f = withFixture(t);
  const source = path.join(f.engine, "node_modules"), realSource = path.join(f.engine, "source-real");
  fs.renameSync(source, realSource);
  if (!linkOrSkip(t, f, realSource, source)) return;
  const sentinel = path.join(realSource, "acorn", "index.cjs"), original = fs.readFileSync(sentinel);
  assert.throws(() => prepareLaneDependencies({root:f.engine, worktree:f.worktree}));
  assert.equal(fs.existsSync(path.join(f.worktree, "node_modules")), false);
  assert.deepEqual(fs.readFileSync(sentinel), original);
});

test("destination dependency root link is refused before copying", t => {
  const f = withFixture(t);
  const target = path.join(f.base, "target-real");
  fs.mkdirSync(target);
  const sentinel = path.join(target, "sentinel.txt");
  fs.writeFileSync(sentinel, "preserve me\n");
  if (!linkOrSkip(t, f, target, path.join(f.worktree, "node_modules"))) return;
  assert.throws(() => prepareLaneDependencies({root:f.engine, worktree:f.worktree}));
  assert.equal(fs.readFileSync(sentinel, "utf8"), "preserve me\n");
});

test("nested destination dependency link is refused before copying", t => {
  const f = withFixture(t);
  const destination = path.join(f.worktree, "node_modules"), target = path.join(f.base, "nested-real");
  fs.mkdirSync(destination);
  fs.mkdirSync(target);
  const sentinel = path.join(target, "sentinel.txt");
  fs.writeFileSync(sentinel, "preserve me\n");
  if (!linkOrSkip(t, f, target, path.join(destination, "acorn"))) return;
  assert.throws(() => prepareLaneDependencies({root:f.engine, worktree:f.worktree}));
  assert.equal(fs.readFileSync(sentinel, "utf8"), "preserve me\n");
});

test("missing source module blocks before destination creation", t => {
  const f = withFixture(t, [REQUIRED_MODULES.at(-1)]);
  assert.throws(() => prepareLaneDependencies({root:f.engine, worktree:f.worktree}));
  assert.equal(fs.existsSync(path.join(f.worktree, "node_modules")), false);
});

test("lane build uses real-copy helper without destructive dependency setup", () => {
  const source = fs.readFileSync(path.join(checkout, "plan/tools/lane_build.sh"), "utf8");
  assert.match(source, /# Copy complete dependencies into a real worktree directory; never link or delete them\.\n  if ! node "\$root\/plan\/tools\/prepare_lane_dependencies\.mjs" "\$root" "\$root\/\$wt" >> "\$res" 2>&1; then\n    echo "\[ENV\] real lane dependencies could not be prepared; operator action required" >> "\$res"\n    cp "\$res" "\$d\/\$id\.BLOCKED"\n    exit 2\n  fi/);
  assert.ok(source.indexOf('cp "$res" "$d/$id.BLOCKED"') < source.indexOf('exit 2', source.indexOf('cp "$res" "$d/$id.BLOCKED"')));
  assert.equal(source.includes('New-Item -ItemType Junction'), false);
  assert.equal(source.includes('rm -rf "$wt/node_modules"'), false);
  assert.equal(source.includes(': > "$root/node_modules/.main-junction"'), false);
});

test("ESM-only import export resolves and copies without executing package code", t => {
  const f = withFixture(t);
  const source = path.join(f.engine, "node_modules", "maplibre-gl");
  const manifest = {name:"maplibre-gl", type:"module", exports:{".":{types:"./dist/index.d.ts", import:"./dist/index.mjs"}, "./dist/*":"./dist/*", "./package.json":"./package.json"}};
  fs.writeFileSync(path.join(source, "package.json"), JSON.stringify(manifest));
  fs.mkdirSync(path.join(source, "dist"));
  const moduleBytes = 'throw new Error("must not execute during resolution"); export {};\n';
  fs.writeFileSync(path.join(source, "dist", "index.mjs"), moduleBytes);
  fs.writeFileSync(path.join(source, "dist", "index.d.ts"), "export {};\n");
  assert.throws(() => createRequire(path.join(f.engine, "package.json")).resolve("maplibre-gl"), {code:"ERR_PACKAGE_PATH_NOT_EXPORTED"});
  const result = prepareLaneDependencies({root:f.engine, worktree:f.worktree});
  const destination = path.join(f.worktree, "node_modules", "maplibre-gl");
  assert.equal(result.mode, "real-copy");
  assert.equal(fs.lstatSync(destination).isDirectory(), true);
  assert.deepEqual(fs.readFileSync(path.join(destination, "dist", "index.mjs")), Buffer.from(moduleBytes));
  assert.ok(result.requiredModules.includes("maplibre-gl"));
});

test("conditional package uses import entry consistently in source and target", t => {
  const f = withFixture(t);
  const source = path.join(f.engine, "node_modules", "maplibre-gl");
  fs.writeFileSync(path.join(source, "package.json"), JSON.stringify({name:"maplibre-gl", exports:{".":{import:"./import.mjs", require:"./require.cjs"}}}));
  const importBytes = "export const entry = 'import';\n";
  fs.writeFileSync(path.join(source, "import.mjs"), importBytes);
  const result = prepareLaneDependencies({root:f.engine, worktree:f.worktree});
  assert.equal(result.mode, "real-copy");
  assert.deepEqual(fs.readFileSync(path.join(f.worktree, "node_modules", "maplibre-gl", "import.mjs")), Buffer.from(importBytes));
});

test("missing ESM import target fails before dependency copy", t => {
  const f = withFixture(t);
  const source = path.join(f.engine, "node_modules", "maplibre-gl");
  const manifest = {name:"maplibre-gl", type:"module", exports:{".":{types:"./dist/index.d.ts", import:"./dist/index.mjs"}, "./dist/*":"./dist/*", "./package.json":"./package.json"}};
  fs.writeFileSync(path.join(source, "package.json"), JSON.stringify(manifest));
  fs.mkdirSync(path.join(source, "dist"));
  fs.writeFileSync(path.join(source, "dist", "index.d.ts"), "export {};\n");
  assert.throws(() => prepareLaneDependencies({root:f.engine, worktree:f.worktree}));
  assert.equal(fs.existsSync(path.join(f.worktree, "node_modules")), false);
});
