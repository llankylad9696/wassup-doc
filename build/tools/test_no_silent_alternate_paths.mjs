import assert from "node:assert/strict";
import fs from "node:fs";

// W541 DECISIONS row Hardwired behaviour: new silent catch defaults cannot ship.
const modules = [
  "lib/workflow_resume_cursor.mjs", "lib/sourcing_query_planner.mjs", "lib/sourcing_policy.mjs",
  "lib/review.mjs", "lib/review_provider_pool.mjs", "lib/s12_pool_routing.mjs",
  "lib/stage_journal.mjs", "audit_final_media.mjs", "audit_final_watchthrough.mjs",
  "author_sfx_autoplace.mjs", "lib/sfx_autoplace.mjs", "author_music_plan.mjs", "auto_repair_runner.mjs",
];
export function silentCatchDefaults(source) {
  const failures = [], catchPattern = /\bcatch\s*(?:\([^)]*\))?\s*\{/g;
  for (const match of source.matchAll(catchPattern)) {
    const after = source.slice(match.index + match[0].length);
    const body = after.slice(0, after.indexOf("}"));
    const line = source.slice(0, match.index).split(/\r?\n/).length;
    if (/W541-declared:\s*DECISIONS row/.test(body)) continue;
    if (!/\bthrow\b/.test(body) && (/\breturn\s+/.test(body) || /\b(?:cached\w+|current|policy|selected|until)\s*=\s*(?:\{|\[\]|null|false|true|fallback|NaN)/.test(body))) failures.push(line);
  }
  return failures;
}
for (const module of modules) {
  const failures = silentCatchDefaults(fs.readFileSync(new URL(module.startsWith("lib/") ? module : `./${module}`, import.meta.url), "utf8"));
  assert.deepEqual(failures, [], `${module} has an undeclared catch default at ${failures.join(", ")}`);
}
assert.deepEqual(silentCatchDefaults("try { run(); } catch { return null; }"), [1]);
assert.deepEqual(silentCatchDefaults("try { run(); } catch (e) { return new Set(fallback); }"), [1]);
assert.deepEqual(silentCatchDefaults("try { run(); } catch { cachedProfiles = {}; }"), [1]);
assert.deepEqual(silentCatchDefaults("try { run(); } catch { // W541-declared: DECISIONS row Provider availability\n return null; }"), []);
console.log("NO SILENT ALTERNATE PATHS PASS");
