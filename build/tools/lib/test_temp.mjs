import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const registered = new Set();
let exitCleanupInstalled = false;

function assertInsideOsTemp(dir) {
  const resolved = path.resolve(dir);
  const tempRoot = path.resolve(os.tmpdir());
  const relative = path.relative(tempRoot, resolved);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`refusing to remove a test temp directory outside os.tmpdir(): ${resolved}`);
  }
  return resolved;
}

function removeLinks(directory) {
  const stat = fs.lstatSync(directory);
  if (stat.isSymbolicLink()) {
    fs.unlinkSync(directory);
    return;
  }
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(directory)) {
    removeLinks(path.join(directory, entry));
  }
}

function assertNoLinks(directory) {
  const stat = fs.lstatSync(directory);
  if (stat.isSymbolicLink()) throw new Error(`refusing recursive removal: link remains at ${directory}`);
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(directory)) assertNoLinks(path.join(directory, entry));
}

export function removeTempDirSafe(dir) {
  const resolved = assertInsideOsTemp(dir);
  try {
    fs.lstatSync(resolved);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  removeLinks(resolved);
  try {
    fs.lstatSync(resolved);
    assertNoLinks(resolved);
    fs.rmSync(resolved, {recursive: true, force: true});
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

export function makeTestTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  registered.add(dir);
  if (!exitCleanupInstalled) {
    exitCleanupInstalled = true;
    process.on("exit", () => {
      for (const registeredDir of registered) {
        try {
          removeTempDirSafe(registeredDir);
        } catch (error) {
          process.stderr.write(`test temp cleanup failed: ${error.message}\n`);
          process.exitCode = 1;
        }
      }
    });
  }
  return dir;
}
