import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createAdoptedProviderChannelFixture} from "../adopted_provider_channel.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../../lib/test_temp.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../");
const frozenFixtureRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".");
const liveReceiptRoot = path.join(repoRoot, "plan/orders/W287/receipts");
const manifest = JSON.parse(fs.readFileSync(path.join(frozenFixtureRoot, "manifest.json"), "utf8"));
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

export function createW705dAdoptedProviderChannelFixture(options = {}) {
  if (!Array.isArray(manifest.w287Receipts) || !manifest.w287Receipts.length) throw new Error("W705d committed W287 receipt fixture is empty");
  const tempRoot = makeTestTempDir("w705d-w287-receipts-");
  const copiedReceiptRoot = path.join(tempRoot, "receipts");
  fs.mkdirSync(copiedReceiptRoot, {recursive: true});
  try {
    for (const entry of manifest.w287Receipts) {
      const frozenPath = path.join(frozenFixtureRoot, entry.file);
      const bytes = fs.readFileSync(frozenPath);
      if (sha256(bytes) !== entry.sha256) throw new Error(`W705d frozen W287 receipt fixture hash mismatch: ${path.basename(entry.file)}`);
      fs.copyFileSync(frozenPath, path.join(copiedReceiptRoot, path.basename(entry.file)));
    }

    const redirectReceiptPath = input => {
      if (typeof input !== "string" && !(input instanceof URL)) return null;
      const absolute = path.resolve(input instanceof URL ? fileURLToPath(input) : input);
      if (path.dirname(absolute).toLowerCase() !== liveReceiptRoot.toLowerCase()) return null;
      const name = path.basename(absolute);
      if (!name.endsWith(".live.receipt.json")) return null;
      return path.join(copiedReceiptRoot, name);
    };
    const originalExistsSync = fs.existsSync;
    const originalReadFileSync = fs.readFileSync;
    try {
      fs.existsSync = function(file, ...args) {
        const redirected = redirectReceiptPath(file);
        return originalExistsSync.call(this, redirected || file, ...args);
      };
      fs.readFileSync = function(file, ...args) {
        const redirected = redirectReceiptPath(file);
        return originalReadFileSync.call(this, redirected || file, ...args);
      };
      return createAdoptedProviderChannelFixture(options);
    } finally {
      fs.existsSync = originalExistsSync;
      fs.readFileSync = originalReadFileSync;
    }
  } finally {
    removeTempDirSafe(tempRoot, {allowedRoot: process.env.TQP_TEST_TEMP_ROOT || os.tmpdir()});
  }
}
