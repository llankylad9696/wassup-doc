import assert from "node:assert/strict";
import {execFileSync, spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = process.cwd();
const source = fs.readFileSync("plan/tools/ship_release.sh", "utf8");
const helperStart = source.indexOf("refresh_packet_identity() {");
const helperEnd = source.indexOf("\n}\nchannel=", helperStart) + 2;
assert(helperStart >= 0 && helperEnd > helperStart, "release packet refresh helper is present");
const helper = source.slice(helperStart, helperEnd);
const tempRoots = [];
const bashQuote = value => `'${String(value).replaceAll("'", "'\\''")}'`;
const fixture = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "w393-release-"));
  tempRoots.push(dir);
  execFileSync("git", ["-C", dir, "init", "-q"], {windowsHide: true});
  execFileSync("git", ["-C", dir, "config", "user.name", "Fixture"], {windowsHide: true});
  execFileSync("git", ["-C", dir, "config", "user.email", "fixture@example.invalid"], {windowsHide: true});
  execFileSync("git", ["-C", dir, "branch", "-M", "channel/titanic-works"], {windowsHide: true});
  fs.mkdirSync(path.join(dir, ".codex"), {recursive: true});
  fs.writeFileSync(path.join(dir, ".codex/control-packet.json"), JSON.stringify({schemaVersion: 1, current_revision_sha: "0".repeat(40), next_action: {exact_head: "0".repeat(40)}}));
  execFileSync("git", ["-C", dir, "add", ".codex/control-packet.json"], {windowsHide: true});
  execFileSync("git", ["-C", dir, "commit", "-qm", "fixture"], {windowsHide: true});
  return dir;
};
const runner = (channel, {writerMode} = {}) => {
  const mock = writerMode === undefined ? "" : `node() { case "$*" in *packet_sync.mjs*) return ${writerMode === "fail" ? 37 : 0} ;; *) command node "$@" ;; esac; }\n`;
  const script = `root=${bashQuote(root)}\nsay() { :; }\n${mock}${helper}\nrefresh_packet_identity ${bashQuote(channel)} channel/titanic-works release`;
  return spawnSync("bash", ["-c", script], {encoding: "utf8", windowsHide: true});
};
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], {encoding: "utf8", windowsHide: true}).trim();

test("refreshes channel packet after final adoption evidence commit", () => {
  const finalCommit = source.indexOf('git -C "$channel" diff --cached --quiet || git -C "$channel" commit');
  const refresh = source.indexOf('refresh_packet_identity "$channel" "channel/$slug" "release" || exit 1');
  const audit = source.indexOf('say "resume audit (advisory)"');
  assert(finalCommit >= 0 && finalCommit < refresh && refresh < audit, "refresh follows final adoption/invalidation changes and immediately precedes audit");
  assert.match(source.slice(refresh, source.indexOf('if [ "$restart" = 1 ]', refresh)), /refresh_packet_identity[\s\S]*resume:audit/);
});

test("requires both effective packet identity fields to match final channel HEAD", () => {
  const channel = fixture();
  const result = runner(channel);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const head = git(channel, "rev-parse", "HEAD");
  const runtime = JSON.parse(fs.readFileSync(path.join(channel, ".codex/control-packet.runtime.json"), "utf8"));
  assert.equal(runtime.current_revision_sha, head);
  assert.equal(runtime.next_action.exact_head, head);
  assert.match(helper, /packet\.current_revision_sha !== expectedHead \|\| packet\.next_action\?\.exact_head !== expectedHead/);
});

test("blocks audit and watch when packet writer fails", () => {
  const channel = fixture();
  const result = runner(channel, {writerMode: "fail"});
  assert.notEqual(result.status, 0);
  const refresh = source.indexOf('refresh_packet_identity "$channel" "channel/$slug" "release" || exit 1');
  const audit = source.indexOf('say "resume audit (advisory)"');
  assert(refresh >= 0 && refresh < audit);
  assert.match(helper, /packet writer failed; downstream work stopped/);
});

test("blocks audit and watch when writer skips and effective packet remains stale", () => {
  const channel = fixture();
  const result = runner(channel, {writerMode: "skip"});
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /effective channel packet identity is stale/);
  assert.equal(fs.existsSync(path.join(channel, ".codex/control-packet.runtime.json")), false);
});

test("rejects unexpected channel branch", () => {
  const channel = fixture();
  const wrongBranch = `root=${bashQuote(root)}\nsay() { :; }\n${helper}\nrefresh_packet_identity ${bashQuote(channel)} channel/wrong release`;
  const result = spawnSync("bash", ["-c", wrongBranch], {encoding: "utf8", windowsHide: true});
  assert.notEqual(result.status, 0);
  assert.equal(fs.existsSync(path.join(channel, ".codex/control-packet.runtime.json")), false);
});

test("leaves production checkout and packet unchanged", () => {
  const production = fixture();
  const rehearsalLikeChannel = fixture();
  const beforeHead = git(production, "rev-parse", "HEAD");
  const packetPath = path.join(production, ".codex/control-packet.json");
  const beforePacket = fs.readFileSync(packetPath);
  const result = runner(rehearsalLikeChannel);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(git(production, "rev-parse", "HEAD"), beforeHead);
  assert.deepEqual(fs.readFileSync(packetPath), beforePacket);
});

test("restart-only validates current adoption and packet identity before starting watcher", () => {
  const restart = source.indexOf('if [ "$only_restart" = 1 ]; then');
  const adopted = source.indexOf("adoptedEngineRelease", restart);
  const executed = source.indexOf("computeEngineTreeHash(channelRoot, \"HEAD\")", restart);
  const packet = source.indexOf("readControlPacket(channelRoot)", restart);
  const watcher = source.indexOf("start_autopilot; exit 0", restart);
  assert(restart >= 0 && restart < adopted && adopted < executed && executed < packet && packet < watcher,
    "restart-only checks executed bytes and current packet identity before starting the watcher");
  assert.match(source.slice(restart, watcher),/adopted engine tree differs from executed channel bytes/);
});

test.after(() => {
  for (const dir of tempRoots) fs.rmSync(dir, {recursive: true, force: true});
});
