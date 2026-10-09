import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { checkInstall, recordInstall } from "./preship_install_identity.mjs";

const npmVersion = "test-npm-version";

function temporaryInstall(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "preship-install-reuse-"));
  const nodeModules = path.join(root, "node_modules");
  fs.mkdirSync(nodeModules);
  fs.writeFileSync(path.join(root, "package-lock.json"), "{\"name\":\"fixture\"}\n");
  fs.writeFileSync(path.join(nodeModules, ".package-lock.json"), "{\"lockfileVersion\":3}\n");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, nodeModules };
}

test("an unchanged install is reused", (t) => {
  const { root } = temporaryInstall(t);
  recordInstall({ root, npmVersion });
  assert.deepEqual(checkInstall({ root, npmVersion }), {
    reusable: true,
    reason: "install identity unchanged",
  });
});

test("a changed lock, node/npm version or installed tree reinstalls", (t) => {
  const { root, nodeModules } = temporaryInstall(t);
  recordInstall({ root, npmVersion });
  const recordPath = path.join(nodeModules, ".tqp_install_identity.json");
  const changedNodeRecord = JSON.parse(fs.readFileSync(recordPath, "utf8"));
  changedNodeRecord.nodeVersion = `${process.version}-different`;
  fs.writeFileSync(recordPath, `${JSON.stringify(changedNodeRecord)}\n`);
  assert.equal(checkInstall({ root, npmVersion }).reusable, false);
  recordInstall({ root, npmVersion });
  assert.equal(checkInstall({ root, npmVersion: "different-npm-version" }).reusable, false);

  fs.writeFileSync(path.join(root, "package-lock.json"), "{\"name\":\"changed\"}\n");
  assert.equal(checkInstall({ root, npmVersion }).reusable, false);
  fs.writeFileSync(path.join(root, "package-lock.json"), "{\"name\":\"fixture\"}\n");
  recordInstall({ root, npmVersion });

  fs.writeFileSync(path.join(nodeModules, ".package-lock.json"), "changed installed tree\n");
  assert.equal(checkInstall({ root, npmVersion }).reusable, false);
  fs.writeFileSync(path.join(nodeModules, ".package-lock.json"), "{\"lockfileVersion\":3}\n");
  recordInstall({ root, npmVersion });

  fs.unlinkSync(recordPath);
  assert.equal(checkInstall({ root, npmVersion }).reusable, false);
  recordInstall({ root, npmVersion });
  fs.writeFileSync(recordPath, "{broken json\n");
  assert.equal(checkInstall({ root, npmVersion }).reusable, false);
});

test("a linked node_modules is never trusted", (t) => {
  const { root, nodeModules } = temporaryInstall(t);
  recordInstall({ root, npmVersion });
  const target = path.join(root, "linked-target");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, ".package-lock.json"), "{\"lockfileVersion\":3}\n");
  fs.rmSync(nodeModules, { recursive: true, force: true });
  try {
    fs.symlinkSync(target, nodeModules, "junction");
  } catch (error) {
    console.log(`note: skipped linked node_modules check; OS refused junction creation (${error.code || "unknown error"})`);
    t.skip("OS refused junction creation");
    return;
  }
  assert.equal(checkInstall({ root, npmVersion }).reusable, false);
});

test("preship_check.sh calls the identity check before npm ci", (t) => {
  const root = process.cwd();
  const source = fs.readFileSync(path.join(root, "plan/tools/preship_check.sh"), "utf8");
  const checkIndex = source.indexOf("preship_install_identity.mjs check --root");
  const npmCiIndex = source.indexOf("npm ci --no-audit --no-fund");
  const recordIndex = source.indexOf("preship_install_identity.mjs record --root");
  assert.ok(checkIndex >= 0, "identity check invocation is present");
  assert.ok(npmCiIndex > checkIndex, "identity check precedes npm ci");
  assert.ok(recordIndex > npmCiIndex, "identity record follows npm ci");

  const result = spawnSync("bash", ["-n", "plan/tools/preship_check.sh"], {
    cwd: root,
    encoding: "utf8",
    shell: false,
  });
  if (result.error?.code === "ENOENT") {
    console.log("note: skipped bash syntax check; bash is unavailable");
    t.skip("bash unavailable");
    return;
  }
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || "bash -n failed");
});
