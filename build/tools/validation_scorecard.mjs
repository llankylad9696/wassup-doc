import {appendValidationDefect, computeValidationScorecard, fixValidationDefect} from "./lib/validation_scorecard.mjs";
import {redactSecretText} from "./lib/secret_redaction.mjs";

const args = process.argv.slice(2);
const value = name => {
  const at = args.indexOf(name);
  return at < 0 ? null : args[at + 1] && !args[at + 1].startsWith("--") ? args[at + 1] : null;
};
const has = name => args.includes(name);

function validateOptions(options) {
  const seen = new Set();
  for (let index = 0; index < args.length; index++) {
    const name = args[index], kind = options[name];
    if (!kind) throw new Error(`unknown option ${name}`);
    if (seen.has(name)) throw new Error(`duplicate option ${name}`);
    seen.add(name);
    if (kind === "value") {
      if (!args[index + 1] || args[index + 1].startsWith("--")) throw new Error(`option ${name} requires a value`);
      index++;
    }
  }
}

try {
  if (has("--defect")) {
    validateOptions({"--defect": "boolean", "--pass": "value", "--stage": "value", "--kind": "value", "--summary": "value", "--root-cause": "value", "--fix": "value", "--intervention": "boolean"});
    const row = appendValidationDefect({
      passId: value("--pass"), stageId: value("--stage"), kind: value("--kind"), summary: value("--summary"),
      rootCause: value("--root-cause"), fixCommit: value("--fix"), intervention: has("--intervention"),
    });
    process.stdout.write(`${JSON.stringify(row)}\n`);
  } else if (has("--fix-defect")) {
    validateOptions({"--fix-defect": "value", "--fix": "value"});
    const row = fixValidationDefect({rowId: value("--fix-defect"), fixCommit: value("--fix")});
    process.stdout.write(`${JSON.stringify(row)}\n`);
  } else if (has("--pass")) {
    validateOptions({"--pass": "value", "--json": "boolean"});
    const scorecard = computeValidationScorecard({passId: value("--pass")});
    if (has("--json")) process.stdout.write(`${JSON.stringify(scorecard, null, 2)}\n`);
    else {
      process.stdout.write(`Pass ${scorecard.passId} — ${scorecard.status}\n`);
      for (const stage of scorecard.stages) process.stdout.write(`${stage.id} ${stage.status} ${stage.reasons.join(",") || stage.reuse} ${stage.wallClockMs ?? "?"}/${stage.budgetMs ?? "?"} ms\n`);
      for (const blocker of scorecard.blockers) process.stdout.write(`BLOCK ${blocker.stageId} ${blocker.reason} (${blocker.evidencePath})\n`);
    }
    if (scorecard.status !== "CLEAN") process.exitCode = 1;
  } else throw new Error("usage: validation_scorecard.mjs --pass <id> [--json] | --defect --pass <id> --stage <id> --kind <kind> --summary <text> [--root-cause <text>] [--fix <sha>] [--intervention] | --fix-defect <rowId> --fix <sha>");
} catch (error) {
  process.stderr.write(`${redactSecretText(String(error?.message || error))}\n`);
  process.exitCode = 1;
}
