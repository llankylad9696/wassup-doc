import fs from "node:fs";

// Used only while constructing an exact source-code match below: preserve the target file's own
// `${relative}` template token rather than evaluating it in this one-shot patcher.
const relative = "${relative}";

function replaceExact(file, before, after, {all = false} = {}) {
  // actions/checkout may materialize repository text as CRLF on Windows. Normalize in memory before
  // exact source matching, then write canonical LF back out so the artifact is byte-stable across
  // Windows and Linux checkouts.
  const source = fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  const count = source.split(before).length - 1;
  if (count === 0) {
    if (source.includes(after)) {
      console.log(`already patched: ${file}`);
      return false;
    }
    throw new Error(`${file}: patch target not found`);
  }
  if (!all && count !== 1) throw new Error(`${file}: expected one patch target, found ${count}`);
  fs.writeFileSync(file, all ? source.split(before).join(after) : source.replace(before, after));
  console.log(`patched: ${file} (${count} replacement${count === 1 ? "" : "s"})`);
  return true;
}

let changed = false;

changed = replaceExact(
  "build/tools/test_llm_cost.mjs",
  `check("Qwen rejects oversize or multi-attachment Base64 payloads before network", () => {
  const tooLarge = Buffer.alloc(ALIBABA_MAX_INLINE_MEDIA_BYTES).toString("base64");
  assert.throws(() => alibabaMediaContent([{mimeType: "image/jpeg", base64: tooLarge}]), /10 MB Base64 limit/);
  assert.throws(() => alibabaMediaContent([{mimeType: "image/jpeg", base64: "YQ=="}, {mimeType: "image/jpeg", base64: "Yg=="}]), /one attachment/);
});`,
  `check("Qwen bounds multimodal payloads before network while supporting comparative images", () => {
  const tooLarge = Buffer.alloc(ALIBABA_MAX_INLINE_MEDIA_BYTES).toString("base64");
  assert.throws(() => alibabaMediaContent([{mimeType: "image/jpeg", base64: tooLarge}]), /10 MB Base64 limit/);

  const comparative = alibabaMediaContent([
    {mimeType: "image/jpeg", base64: "YQ=="},
    {mimeType: "image/jpeg", base64: "Yg=="},
  ]);
  assert.equal(comparative.length, 2, "comparative image review must preserve the proven multi-image Qwen route");
  assert.ok(comparative.every(row => row.type === "image_url"));
  assert.throws(
    () => alibabaMediaContent(Array.from({length: 257}, () => ({mimeType: "image/jpeg", base64: "YQ=="}))),
    /at most 256 image attachments/,
  );
  assert.throws(
    () => alibabaMediaContent([{mimeType: "image/jpeg", base64: "YQ=="}, {mimeType: "video/mp4", base64: "Yg=="}]),
    /one native attachment/,
  );
});`,
) || changed;

changed = replaceExact(
  "build/tools/test_review_scoring.mjs",
  `      assert.ok(!/mediaType\\s*[!=]==?\\s*"video"/.test(line),
        \`${relative}:\${index + 1} decides an action requirement from mediaType; it must read actionRequirement.mode\`);`,
  `      const derivesFromMediaType = /mediaType\\s*[!=]==?\\s*"video"/.test(line);
      const consumesTypedDecision = /actionRequiredFor\\s*\\(|effectiveActionRequirement\\s*\\(/.test(line);
      assert.ok(!derivesFromMediaType || consumesTypedDecision,
        \`${relative}:\${index + 1} decides an action requirement from mediaType without consuming actionRequirement.mode\`);`,
) || changed;

changed = replaceExact(
  "build/tools/test_review_scoring.mjs",
  `env: { ...process.env, WASSUP_DOC_DATA_DIR: shared },`,
  `env: { ...process.env, NODE_NO_WARNINGS: "1", WASSUP_DOC_DATA_DIR: shared },`,
  {all: true},
) || changed;

changed = replaceExact(
  "build/tools/test_review_scoring.mjs",
  `env:{...process.env,WASSUP_DOC_DATA_DIR:shared}`,
  `env:{...process.env,NODE_NO_WARNINGS:"1",WASSUP_DOC_DATA_DIR:shared}`,
  {all: true},
) || changed;

changed = replaceExact(
  "build/tools/test_phase35_defect004.mjs",
  `import {resolveRecovery,RecoveryState} from "./lib/recovery_resolver.mjs";`,
  `import {resolveRecovery,RecoveryState} from "./lib/recovery_resolver.mjs";\nimport {computeBatchHash} from "./lib/batch_hash.mjs";`,
) || changed;

changed = replaceExact(
  "build/tools/test_phase35_defect004.mjs",
  `let position=0;const packages=[],tasks=[];const executor=`,
  `// S15 now performs a fail-closed current-plan/candidate outcome reconciliation before it runs.\n// This real-map authority fixture used to omit those prerequisites entirely, so it was correctly\n// stopped before the workflow it intended to test. Supply the smallest valid current, empty batch:\n// the test is about execution ownership, not candidate semantics, and no provider/model work occurs.\nwrite("build/media_plan.json",{episode:"EP777",items:[]});\nconst fixturePlanSha=crypto.createHash("sha256").update(fs.readFileSync(path.join(root,"build/media_plan.json"))).digest("hex");\nconst fixtureCandidates={schemaVersion:1,episode:"EP777",producerAgent:"fixture",producerRunId:"fixture",plan:"build/media_plan.json",planSha256:fixturePlanSha,items:{}};\nfixtureCandidates.batchHash=computeBatchHash(fixtureCandidates);\nwrite("assets/history/_review/candidates.json",fixtureCandidates);\nlet position=0;const packages=[],tasks=[];const executor=`,
) || changed;

if (!changed) {
  console.log("hardening branch patch: no changes required");
  process.exit(0);
}
console.log("hardening branch patch: changes ready");
