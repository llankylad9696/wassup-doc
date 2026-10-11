import {spawnSync} from "node:child_process";

const DEFAULT_MAX_BUFFER = 64 * 1024 * 1024;

function validateSpecs(specs) {
  if (!Array.isArray(specs)) throw new TypeError("Git object specs must be an array");
  for (const spec of specs) {
    if (typeof spec !== "string" || !spec || /[\0\r\n]/.test(spec)) throw new TypeError("Git object spec must be a non-empty single-line string");
  }
}

function runBatch(root, specs, mode, {maxBuffer = DEFAULT_MAX_BUFFER, spawn = spawnSync} = {}) {
  validateSpecs(specs);
  if (!specs.length) return Buffer.alloc(0);
  const result = spawn("git", ["cat-file", mode], {
    cwd: root,
    input: Buffer.from(`${specs.join("\n")}\n`, "utf8"),
    shell: false,
    windowsHide: true,
    encoding: null,
    maxBuffer,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`git cat-file --${mode} failed: ${result.error?.message || String(result.stderr || result.status).trim()}`);
  }
  if (!Buffer.isBuffer(result.stdout)) throw new Error(`git cat-file --${mode} returned a malformed stream`);
  return result.stdout;
}

function lineAt(buffer, offset) {
  const end = buffer.indexOf(0x0a, offset);
  if (end < 0) throw new Error("git cat-file returned a malformed stream");
  return {line: buffer.toString("utf8", offset, end), next: end + 1};
}

export function readGitObjects(root, specs, {maxBuffer = DEFAULT_MAX_BUFFER, spawn = spawnSync} = {}) {
  validateSpecs(specs);
  const stream = runBatch(root, specs, "--batch", {maxBuffer, spawn});
  const objects = new Map();
  let offset = 0;
  for (const spec of specs) {
    const header = lineAt(stream, offset);
    offset = header.next;
    if (header.line === `${spec} missing`) {
      objects.set(spec, {missing: true});
      continue;
    }
    const fields = header.line.split(" ");
    if (fields.length !== 3 || !/^[0-9a-f]{40,64}$/i.test(fields[0]) || !/^[a-z]+$/.test(fields[1]) || !/^(0|[1-9]\d*)$/.test(fields[2])) {
      throw new Error("git cat-file returned a malformed stream");
    }
    const size = Number(fields[2]);
    if (!Number.isSafeInteger(size) || offset + size >= stream.length || stream[offset + size] !== 0x0a) {
      throw new Error("git cat-file returned a malformed stream");
    }
    const bytes = stream.subarray(offset, offset + size);
    offset += size + 1;
    objects.set(spec, {oid: fields[0], type: fields[1], size, bytes});
  }
  if (offset !== stream.length) throw new Error("git cat-file returned a malformed stream");
  return objects;
}

export function readGitObjectSizes(root, specs, {maxBuffer = DEFAULT_MAX_BUFFER, spawn = spawnSync} = {}) {
  validateSpecs(specs);
  const stream = runBatch(root, specs, "--batch-check", {maxBuffer, spawn});
  const sizes = new Map();
  let offset = 0;
  for (const spec of specs) {
    const {line, next} = lineAt(stream, offset);
    offset = next;
    if (line === `${spec} missing`) {
      sizes.set(spec, {missing: true});
      continue;
    }
    const fields = line.split(" ");
    if (fields.length !== 3 || !/^[0-9a-f]{40,64}$/i.test(fields[0]) || !/^[a-z]+$/.test(fields[1]) || !/^(0|[1-9]\d*)$/.test(fields[2])) {
      throw new Error("git cat-file --batch-check returned a malformed stream");
    }
    const size = Number(fields[2]);
    if (!Number.isSafeInteger(size)) throw new Error("git cat-file --batch-check returned a malformed stream");
    sizes.set(spec, {oid: fields[0], type: fields[1], size});
  }
  if (offset !== stream.length) throw new Error("git cat-file --batch-check returned a malformed stream");
  return sizes;
}
