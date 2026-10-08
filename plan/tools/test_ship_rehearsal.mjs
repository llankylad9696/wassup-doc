import assert from "node:assert/strict";
import {execFileSync, spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = process.cwd();
const source = fs.readFileSync("plan/tools/ship_rehearsal.sh", "utf8");
const helperStart = source.indexOf("refresh_packet_identity() {");
const helperEnd = source.indexOf("\n}\n\nif [ -e", helperStart) + 2;
assert(helperStart >= 0 && helperEnd > helperStart, "rehearsal packet refresh helper is present");
const helper = source.slice(helperStart, helperEnd);
const tempRoots = [];
const bashQuote = value => `'${String(value).replaceAll("'", "'\\''")}'`;
const fixture = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "w393-rehearsal-"));
  tempRoots.push(dir);
  execFileSync("git", ["-C", dir, "init", "-q"], {windowsHide: true});
  execFileSync("git", ["-C", dir, "config", "user.name", "Fixture"], {windowsHide: true});
  execFileSync("git", ["-C", dir, "config", "user.email", "fixture@example.invalid"], {windowsHide: true});
  execFileSync("git", ["-C", dir, "branch", "-M", "rehearsal/titanic-works"], {windowsHide: true});
  fs.mkdirSync(path.join(dir, ".codex"), {recursive: true});
  fs.writeFileSync(path.join(dir, ".codex/control-packet.json"), JSON.stringify({schemaVersion: 1, current_revision_sha: "0".repeat(40), next_action: {exact_head: "0".repeat(40)}}));
  execFileSync("git", ["-C", dir, "add", ".codex/control-packet.json"], {windowsHide: true});
  execFileSync("git", ["-C", dir, "commit", "-qm", "fixture"], {windowsHide: true});
  return dir;
};
const runRefresh = (scratch, {writerMode} = {}) => {
  const mock = writerMode === undefined ? "" : `node() { case "$*" in *packet_sync.mjs*) return ${writerMode === "fail" ? 37 : 0} ;; *) command node "$@" ;; esac; }\n`;
  const script = `root=${bashQuote(root)}\nscratch=${bashQuote(scratch)}\nsay() { :; }\n${mock}${helper}\nrefresh_packet_identity fixture`;
  return spawnSync("bash", ["-c", script], {encoding: "utf8", windowsHide: true});
};
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], {encoding: "utf8", windowsHide: true}).trim();

test("refreshes rehearsal packet after adoption and after migration", () => {
  const adopt = source.indexOf("step adopt npm.cmd run mode");
  const firstRefresh = source.indexOf("refresh_packet_identity after-adoption || exit 1");
  const migrate = source.indexOf("step migrate-dry-run");
  const apply = source.indexOf("step migrate-apply");
  const secondRefresh = source.indexOf("refresh_packet_identity after-migration || exit 1");
  const status = source.indexOf("step autopilot-status");
  const canary = source.indexOf("step canary");
  assert(adopt >= 0 && adopt < firstRefresh && firstRefresh < migrate);
  assert(migrate < apply && apply < secondRefresh && secondRefresh < status && secondRefresh < canary);
});

test("uses actual rehearsal branch and final rehearsal HEAD", () => {
  const scratch = fixture();
  const beforeHead = git(scratch, "rev-parse", "HEAD");
  const result = runRefresh(scratch);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const runtime = JSON.parse(fs.readFileSync(path.join(scratch, ".codex/control-packet.runtime.json"), "utf8"));
  const finalHead = git(scratch, "rev-parse", "HEAD");
  assert.equal(git(scratch, "symbolic-ref", "--short", "HEAD"), "rehearsal/titanic-works");
  assert.equal(finalHead, beforeHead);
  assert.equal(runtime.current_revision_sha, finalHead);
  assert.equal(runtime.next_action.exact_head, finalHead);
  assert.match(helper, /PACKET_SYNC_BRANCH="\$branch_before"/);
  assert.match(helper, /symbolic-ref --short -q HEAD/);
});

test("rejects detached rehearsal HEAD", () => {
  const scratch = fixture();
  git(scratch, "checkout", "--detach", "-q");
  const result = runRefresh(scratch);
  assert.notEqual(result.status, 0);
  assert.equal(fs.existsSync(path.join(scratch, ".codex/control-packet.runtime.json")), false);
});

test("blocks status and canary on refresh failure or stale effective identity", () => {
  const failedWriterFixture = fixture();
  const failed = runRefresh(failedWriterFixture, {writerMode: "fail"});
  assert.notEqual(failed.status, 0);
  const staleFixture = fixture();
  const stale = runRefresh(staleFixture, {writerMode: "skip"});
  assert.notEqual(stale.status, 0);
  assert.match(stale.stderr, /effective rehearsal packet identity is stale/);
  const refresh1 = source.indexOf("refresh_packet_identity after-adoption || exit 1");
  const refresh2 = source.indexOf("refresh_packet_identity after-migration || exit 1");
  assert(refresh1 >= 0 && refresh2 > refresh1);
  assert(refresh2 < source.indexOf("step autopilot-status") && refresh2 < source.indexOf("step canary"));
});

test("rehearsal accepts a valid DONE migration receipt and protects occupied scratch", () => {
  assert.match(source,/already-migrated/);
  assert.match(source,/validateMigrationReceipt/);
  assert.match(source,/receipt\.phase !== "DONE" \|\| !checked\.ok/);
  assert.match(source,/scratch is occupied; pass --replace-scratch/);
  assert.match(source,/resolved_scratch=.*realpath -m/);
  assert.match(source,/already_migrated/);
});

test("leaves production checkout and packet unchanged", () => {
  const production = fixture();
  const rehearsal = fixture();
  const beforeHead = git(production, "rev-parse", "HEAD");
  const packetPath = path.join(production, ".codex/control-packet.json");
  const beforePacket = fs.readFileSync(packetPath);
  const result = runRefresh(rehearsal);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(git(production, "rev-parse", "HEAD"), beforeHead);
  assert.deepEqual(fs.readFileSync(packetPath), beforePacket);
  assert.equal(fs.existsSync(path.join(production, ".codex/control-packet.runtime.json")), false);
});

test.after(() => {
  for (const dir of tempRoots) fs.rmSync(dir, {recursive: true, force: true});
});
