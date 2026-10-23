// W705d frozen W287 receipts must equal the committed receipt blobs at HEAD: the adopted-provider fixture clones HEAD and
// requires the frozen source copy to match each clone byte for byte. A new provider receipt (DVIDS, ship af 2026-10-23) or a
// re-committed one left the frozen set stale and failed five preship tests. --check names the drift; --write refreshes it.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const fixtureRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(fixtureRoot, "../../../..");
const manifestPath = path.join(fixtureRoot, "manifest.json");
const receiptDir = "plan/orders/W287/receipts";
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

function git(args, encoding = "utf8") {
  const result = spawnSync("git", args, {cwd: repoRoot, encoding, windowsHide: true, maxBuffer: 64 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || result.stderr || result.status}`);
  return result.stdout;
}

export function committedReceipts(rev = "HEAD") {
  // `ls-tree --name-only HEAD <dir>/` and `show HEAD:<path>` are the traceable git forms (canonical_test_cache_inputs), so the
  // drift test stays reusable between ships.
  return git(["ls-tree", "--name-only", rev, `${receiptDir}/`]).split(/\r?\n/).map(line => path.posix.basename(line)).filter(name => name.endsWith(".live.receipt.json")).sort()
    .map(name => {const bytes = git(["show", `${rev}:${receiptDir}/${name}`], "buffer");return {name, bytes, sha256: sha256(bytes)};});
}

export function receiptFixtureDrift(rev = "HEAD") {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const frozen = new Map((manifest.w287Receipts || []).map(entry => [path.basename(entry.file), entry]));
  const drift = [];
  for (const {name, sha256: hash} of committedReceipts(rev)) {
    const entry = frozen.get(name);
    if (!entry) drift.push(`${name}: committed but not frozen`);
    else if (entry.sha256 !== hash) drift.push(`${name}: frozen ${entry.sha256.slice(0, 12)} != committed ${hash.slice(0, 12)}`);
    frozen.delete(name);
  }
  for (const name of frozen.keys()) drift.push(`${name}: frozen but not committed`);
  return drift;
}

export function writeReceiptFixture(rev = "HEAD") {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const outDir = path.join(fixtureRoot, "w287-receipts");
  const receipts = committedReceipts(rev);
  const keep = new Set(receipts.map(row => row.name));
  for (const name of fs.readdirSync(outDir)) if (name.endsWith(".live.receipt.json") && !keep.has(name)) fs.rmSync(path.join(outDir, name));
  for (const {name, bytes} of receipts) fs.writeFileSync(path.join(outDir, name), bytes);
  manifest.w287Receipts = receipts.map(({name, sha256: hash}) => ({source: `${receiptDir}/${name}`, file: `w287-receipts/${name}`, sha256: hash}));
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  return receipts.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--write")) console.log(`W705D_RECEIPTS_WRITTEN ${writeReceiptFixture()}`);
  const drift = receiptFixtureDrift();
  if (drift.length) {console.error(`W705D_RECEIPT_DRIFT\n${drift.join("\n")}\nrefresh: node build/tools/fixtures/w705d/sync_w287_receipts.mjs --write`);process.exit(1);}
  console.log("W705D_RECEIPTS_CURRENT");
}
