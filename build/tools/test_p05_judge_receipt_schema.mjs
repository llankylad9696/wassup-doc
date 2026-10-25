// Every P05 judge route must be representable in PJudgeReceiptSetV1: EP001 P05 (2026-10-25) judged for four hours on Luna and
// then failed at publication because the schema only listed the Claude and Gemini routes.
import assert from "node:assert/strict";
import fs from "node:fs";
import {P05_JUDGE_PROVIDERS} from "./lib/p05_claude_judge.mjs";

const schema = JSON.parse(fs.readFileSync(new URL("../schemas/PJudgeReceiptSetV1.schema.json", import.meta.url), "utf8"));
const envelope = JSON.stringify(schema);
const providers = new Set(JSON.parse(envelope.match(/"provider":\{"enum":(\[[^\]]*\])/)[1]));
const models = new Set(JSON.parse(envelope.match(/"selectedModel":\{"enum":(\[[^\]]*\])/)[1]));
for (const [model, provider] of Object.entries(P05_JUDGE_PROVIDERS)) {
  assert.ok(models.has(model), `PJudgeReceiptSetV1 selectedModel enum must include P05 judge model ${model}`);
  assert.ok(providers.has(provider), `PJudgeReceiptSetV1 provider enum must include P05 judge provider ${provider}`);
}
console.log(`test_p05_judge_receipt_schema: PASS (${Object.keys(P05_JUDGE_PROVIDERS).length} judge routes)`);
