import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const registered = new Map();
let exitCleanupInstalled = false;

function assertInsideOsTemp(dir, allowedRoot = os.tmpdir()) {
  const resolved = path.resolve(dir);
  const tempRoot = fs.realpathSync(path.resolve(allowedRoot));
  const relative = path.relative(tempRoot, resolved);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`refusing to remove a test temp directory outside ${tempRoot}: ${resolved}`);
  }
  const parent = path.dirname(resolved);
  if (fs.existsSync(parent) && !fs.realpathSync(parent).startsWith(`${tempRoot}${path.sep}`) && fs.realpathSync(parent) !== tempRoot)
    throw new Error(`refusing to remove a test temp directory through a link: ${resolved}`);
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

export function removeTempDirSafe(dir, {maxRetries = 3, retryDelay = 50, allowedRoot = process.env.TQP_TEST_TEMP_ROOT || os.tmpdir()} = {}) {
  let resolved;
  try { resolved = assertInsideOsTemp(dir, allowedRoot); }
  catch (error) { throw new Error(`TEMP_CLEANUP_FAILED ${dir} ${error.message}`); }
  try {
    fs.lstatSync(resolved);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw new Error(`TEMP_CLEANUP_FAILED ${resolved} ${error.message}`);
  }
  // Refuse junctions/symlinks before every recursive attempt. A locked Windows file can make
  // rmSync transiently fail; exhausted retries are a typed test failure.
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      removeLinks(resolved);
      try {
        fs.lstatSync(resolved);
        assertNoLinks(resolved);
        fs.rmSync(resolved, {recursive: true, force: true});
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
      return;
    } catch (error) {
      if (error?.code === "ENOENT") return;
      // Safety refusals and non-lock failures remain fatal.
      if (/refusing recursive removal|refusing to remove/.test(error.message)) throw new Error(`TEMP_CLEANUP_FAILED ${resolved} ${error.message}`);
      lastError = error;
      if (attempt < maxRetries) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, retryDelay);
    }
  }
  throw new Error(`TEMP_CLEANUP_FAILED ${resolved} ${lastError?.message || "unknown error"}`);
}

export function makeTestTempDir(prefix) {
  const root = path.resolve(process.env.TQP_TEST_TEMP_ROOT || os.tmpdir());
  fs.mkdirSync(root, {recursive: true});
  const dir = fs.mkdtempSync(path.join(root, prefix));
  registered.set(dir, root);
  if (!exitCleanupInstalled) {
    exitCleanupInstalled = true;
    process.on("exit", () => {
      for (const [registeredDir, registeredRoot] of registered) {
        try {
          removeTempDirSafe(registeredDir, {allowedRoot: registeredRoot});
        } catch (error) {
          process.stderr.write(`test temp cleanup failed: ${error.message}\n`);
          process.exitCode = 1;
        }
      }
    });
  }
  return dir;
}
