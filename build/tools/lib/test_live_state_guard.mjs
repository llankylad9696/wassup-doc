import path from "node:path";
import {canonicalTraceInputKind} from "./canonical_test_cache_inputs.mjs";

export const LIVE_STATE_PATTERNS = Object.freeze([
  "plan/orders/W287/receipts/**",
  ".tmp/** except the test harness temp root (.tmp/t/**)",
  "build/runtime/**",
  "build/audit/global_inventory*",
  "../channels/** outside the engine root",
]);

const normalize = value => String(value).replaceAll("\\", "/");
const isHarnessTemp = relative => relative === ".tmp/t" || relative.startsWith(".tmp/t/");

function repositoryPath(input) {
  if (typeof input !== "string") return {invalid: true};
  if (!input.startsWith("@")) return {value: input};
  let kind;
  try { kind = canonicalTraceInputKind(input); }
  catch { return {invalid: true}; }
  const slash = input.indexOf("/");
  const payload = input.slice(slash + 1);
  if (["probe", "list", "tree"].includes(kind)) return {value: payload};
  if (kind.startsWith("external")) {
    try {
      const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      return typeof decoded === "string" ? {value: decoded} : {nonPath: true};
    } catch { return {invalid: true}; }
  }
  return {nonPath: true};
}

export function liveStateReads(inputPaths, {root = process.cwd()} = {}) {
  if (!Array.isArray(inputPaths)) throw new TypeError("test trace inputPaths must be an array");
  const rootPath = path.resolve(root);
  const pathApi = path.win32.isAbsolute(rootPath) ? path.win32 : path.posix;
  const findings = [];
  for (const input of inputPaths) {
    const parsed = repositoryPath(input);
    if (parsed.nonPath) continue;
    if (parsed.invalid) {
      findings.push({path: input, pattern: "invalid trace path"});
      continue;
    }
    const raw = normalize(parsed.value);
    const absolute = pathApi.isAbsolute(raw) ? pathApi.resolve(raw) : pathApi.resolve(rootPath, raw);
    const relativePath = pathApi.relative(rootPath, absolute);
    const withinRoot = relativePath === "" || (relativePath !== ".." && !relativePath.startsWith(`..${pathApi.sep}`) && !pathApi.isAbsolute(relativePath));
    if (!withinRoot) {
      const external = normalize(absolute).toLowerCase();
      if (/(?:^|\/)channels\/[^/]+(?:\/|$)/i.test(external)) findings.push({path: input, pattern: LIVE_STATE_PATTERNS[4]});
      continue;
    }
    const relative = normalize(relativePath);
    const folded = relative.toLowerCase();
    if (folded === "plan/orders/w287/receipts" || folded.startsWith("plan/orders/w287/receipts/")) {
      findings.push({path: input, pattern: LIVE_STATE_PATTERNS[0]});
    // An existence probe of .tmp itself is the harness preparing its own temp root (.tmp/t), not a read of live state
    // (2026-10-22 preship: test_w467_p09_readiness traced @probe/.tmp through makeTestTempDir).
    } else if ((folded === ".tmp" || folded.startsWith(".tmp/")) && !isHarnessTemp(folded) && !(folded === ".tmp" && input.startsWith("@probe/"))) {
      findings.push({path: input, pattern: LIVE_STATE_PATTERNS[1]});
    } else if (folded === "build/runtime" || folded.startsWith("build/runtime/")) {
      findings.push({path: input, pattern: LIVE_STATE_PATTERNS[2]});
    } else if (folded.startsWith("build/audit/global_inventory")) {
      findings.push({path: input, pattern: LIVE_STATE_PATTERNS[3]});
    }
  }
  return findings;
}
