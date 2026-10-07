import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {qualificationCandidateStatus} from "./engine_release.mjs";

const checkoutRoot = fs.realpathSync(process.cwd());
const temporaryParent = path.join(checkoutRoot, ".tmp");
const fixturePrefix = "release-generated-orders-";
const candidatePath = "build/audit/provider_qualification_release.json";
const candidateBytesV1 = Buffer.from('{"version":1}\n', "utf8");
const candidateBytesV2 = Buffer.from('{"version":2}\n', "utf8");
const repairText = "repair evidence\n";
const generatedPrefix = "engine:release generated repair order validation failed:";

function git(root, args) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  assert.ifError(result.error);
  assert.equal(result.status, 0, String(result.stderr || result.stdout || result.status).trim());
  return String(result.stdout || "").trim();
}

function fixture(t) {
  fs.mkdirSync(temporaryParent, {recursive: true});
  const root = fs.mkdtempSync(path.join(temporaryParent, fixturePrefix));
  const links = [];
  t.after(() => {
    for (const link of links.reverse()) {
      try { fs.rmSync(link, {recursive: false, force: true}); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    const canonicalCheckout = fs.realpathSync(checkoutRoot);
    const canonicalTemporaryParent = fs.realpathSync(temporaryParent);
    const canonicalRoot = fs.realpathSync(root);
    const temporaryRelative = path.relative(canonicalCheckout, canonicalTemporaryParent);
    const fixtureRelative = path.relative(canonicalTemporaryParent, canonicalRoot);
    assert.equal(temporaryRelative, ".tmp", "temporary fixture parent remains inside this checkout");
    assert.ok(fixtureRelative && fixtureRelative !== ".." && !fixtureRelative.startsWith(`..${path.sep}`) && !path.isAbsolute(fixtureRelative), "canonical fixture remains inside checkout .tmp");
    assert.ok(path.basename(canonicalRoot).startsWith(fixturePrefix), "cleanup target has the unique fixture prefix");
    fs.rmSync(canonicalRoot, {recursive: true, force: true});
  });

  git(root, ["init", "-b", "main"]);
  git(root, ["config", "user.name", "Fixture"]);
  git(root, ["config", "user.email", "fixture@example.invalid"]);
  git(root, ["config", "core.autocrlf", "false"]);
  writeFile(root, candidatePath, candidateBytesV1);
  git(root, ["add", "--", candidatePath]);
  git(root, ["commit", "-m", "fixture qualification candidate baseline"]);
  writeFile(root, candidatePath, candidateBytesV2);
  return {root, candidateBytes: candidateBytesV2, links};
}

function writeFile(root, relative, bytes) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, bytes);
  return file;
}

function writeOrder(root, name = "2026-10-06-test-fixture-aaaaaaaaaaaa.md", text = repairText) {
  const relative = `plan/orders/auto/${name}`;
  const bytes = Buffer.from(text, "utf8");
  writeFile(root, relative, bytes);
  return {relative, bytes};
}

function orderMap(order) {
  return new Map([[order.relative, {
    byteLength: order.bytes.length,
    sha256: crypto.createHash("sha256").update(order.bytes).digest("hex"),
  }]]);
}

function assertRejected(fn, {prefix = null, includes = null} = {}) {
  let caught = null;
  assert.throws(fn, error => {
    caught = error;
    return error instanceof Error;
  });
  if (prefix) assert.ok(caught.message.startsWith(prefix), `expected error prefix ${prefix}; got ${caught.message}`);
  if (includes) assert.ok(caught.message.includes(includes), `expected error to include ${includes}; got ${caught.message}`);
  return caught;
}

test("exact current-invocation repair order passes final status check", t => {
  const {root, candidateBytes} = fixture(t);
  const order = writeOrder(root);
  const checked = qualificationCandidateStatus(root, candidateBytes, orderMap(order));
  assert.deepEqual(checked, candidateBytes);
  assert.ok(git(root, ["status", "--porcelain=v1", "--untracked-files=all"]).split(/\r?\n/).includes(`?? ${order.relative}`));
  assert.deepEqual(fs.readFileSync(path.join(root, order.relative)), order.bytes);
});

test("unrecognized auto order fails final status check", t => {
  const {root, candidateBytes} = fixture(t);
  const allowed = writeOrder(root);
  const unrecognized = writeOrder(root, "2026-10-06-test-fixture-bbbbbbbbbbbb.md");
  assertRejected(
    () => qualificationCandidateStatus(root, candidateBytes, orderMap(allowed)),
    {includes: unrecognized.relative},
  );
  assert.deepEqual(fs.readFileSync(path.join(root, allowed.relative)), allowed.bytes);
  assert.deepEqual(fs.readFileSync(path.join(root, unrecognized.relative)), unrecognized.bytes);
});

test("modified generated order fails even with unchanged byte length", async t => {
  await t.test("same-length mutation", t => {
    const {root, candidateBytes} = fixture(t);
    const order = writeOrder(root);
    const altered = Buffer.from(order.bytes);
    altered[0] ^= 1;
    assert.equal(altered.length, order.bytes.length);
    fs.writeFileSync(path.join(root, order.relative), altered);
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, orderMap(order)), {prefix: generatedPrefix});
  });
  await t.test("appended byte", t => {
    const {root, candidateBytes} = fixture(t);
    const order = writeOrder(root);
    fs.writeFileSync(path.join(root, order.relative), Buffer.concat([order.bytes, Buffer.from("x")]));
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, orderMap(order)), {prefix: generatedPrefix});
  });
});

test("deleted ignored linked or staged generated order fails", async t => {
  await t.test("deleted leaf", t => {
    const {root, candidateBytes} = fixture(t);
    const order = writeOrder(root);
    fs.rmSync(path.join(root, order.relative));
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, orderMap(order)), {prefix: generatedPrefix});
  });
  await t.test("ignored leaf", t => {
    const {root, candidateBytes} = fixture(t);
    const order = writeOrder(root);
    fs.appendFileSync(path.join(root, ".git/info/exclude"), `\n/${order.relative}\n`);
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, orderMap(order)), {prefix: generatedPrefix});
  });
  await t.test("staged leaf", t => {
    const {root, candidateBytes} = fixture(t);
    const order = writeOrder(root);
    git(root, ["add", "--", order.relative]);
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, orderMap(order)), {includes: "engine:release refuses staged changes; the Git index must equal HEAD"});
  });
  await t.test("file symlink leaf", t => {
    const {root, candidateBytes, links} = fixture(t);
    const order = writeOrder(root);
    const file = path.join(root, order.relative);
    fs.rmSync(file);
    try { fs.symlinkSync(path.join(root, candidatePath), file, "file"); }
    catch (error) { t.skip(`file symlink unavailable (${error.code})`); return; }
    links.push(file);
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, orderMap(order)), {prefix: generatedPrefix});
  });
  await t.test("directory link leaf parent", t => {
    const {root, candidateBytes, links} = fixture(t);
    const order = writeOrder(root);
    const targetFixture = fixture(t);
    const targetOrder = writeOrder(targetFixture.root, path.basename(order.relative), repairText);
    assert.deepEqual(targetOrder.bytes, order.bytes);
    const autoDirectory = path.join(root, "plan/orders/auto");
    fs.rmSync(autoDirectory, {recursive: true});
    fs.mkdirSync(path.dirname(autoDirectory), {recursive: true});
    try { fs.symlinkSync(path.join(targetFixture.root, "plan/orders/auto"), autoDirectory, process.platform === "win32" ? "junction" : "dir"); }
    catch (error) { t.skip(`directory link unavailable (${error.code})`); return; }
    links.push(autoDirectory);
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, orderMap(order)), {prefix: generatedPrefix});
  });
});

test("unrelated dirty file fails alongside valid generated order", t => {
  const {root, candidateBytes} = fixture(t);
  const order = writeOrder(root);
  writeFile(root, "unrelated.txt", Buffer.from("unrelated\n"));
  assertRejected(() => qualificationCandidateStatus(root, candidateBytes, orderMap(order)), {includes: "?? unrelated.txt"});
  assert.deepEqual(fs.readFileSync(path.join(root, order.relative)), order.bytes);
});

test("qualification candidate mutation still fails with valid generated order", t => {
  const {root, candidateBytes} = fixture(t);
  const order = writeOrder(root);
  const candidateFile = path.join(root, candidatePath);
  const originalCandidateBytes = fs.readFileSync(candidateFile);
  writeFile(root, candidatePath, Buffer.from('{"version":3}\n', "utf8"));
  assertRejected(
    () => qualificationCandidateStatus(root, candidateBytes, orderMap(order)),
    {includes: "engine:release qualification projection candidate changed during validation"},
  );
  assert.deepEqual(originalCandidateBytes, candidateBytes);
});

test("empty invocation allowlist rejects preexisting untracked repair order", t => {
  const {root, candidateBytes} = fixture(t);
  const order = writeOrder(root);
  assertRejected(() => qualificationCandidateStatus(root, candidateBytes), {includes: order.relative});
});

test("generated repair order descriptors and identity fail closed", async t => {
  await t.test("non-Map allowlist", t => {
    const {root, candidateBytes} = fixture(t);
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, {}), {prefix: generatedPrefix});
  });
  await t.test("traversal key", t => {
    const {root, candidateBytes} = fixture(t);
    const order = writeOrder(root);
    const descriptor = orderMap(order).get(order.relative);
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, new Map([["../repair.md", descriptor]])), {prefix: generatedPrefix});
  });
  await t.test("invalid filename", t => {
    const {root, candidateBytes} = fixture(t);
    const order = writeOrder(root);
    const descriptor = orderMap(order).get(order.relative);
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, new Map([["plan/orders/auto/not-a-repair.md", descriptor]])), {prefix: generatedPrefix});
  });
  await t.test("negative byte length", t => {
    const {root, candidateBytes} = fixture(t);
    const order = writeOrder(root);
    const descriptor = orderMap(order).get(order.relative);
    descriptor.byteLength = -1;
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, new Map([[order.relative, descriptor]])), {prefix: generatedPrefix});
  });
  await t.test("malformed digest", t => {
    const {root, candidateBytes} = fixture(t);
    const order = writeOrder(root);
    const descriptor = orderMap(order).get(order.relative);
    descriptor.sha256 = "not-a-digest";
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, new Map([[order.relative, descriptor]])), {prefix: generatedPrefix});
  });
  await t.test("extra descriptor key", t => {
    const {root, candidateBytes} = fixture(t);
    const order = writeOrder(root);
    const descriptor = {...orderMap(order).get(order.relative), extra: true};
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, new Map([[order.relative, descriptor]])), {prefix: generatedPrefix});
  });
  await t.test("missing file", t => {
    const {root, candidateBytes} = fixture(t);
    const order = writeOrder(root);
    fs.rmSync(path.join(root, order.relative));
    assertRejected(() => qualificationCandidateStatus(root, candidateBytes, orderMap(order)), {prefix: generatedPrefix});
  });
});
