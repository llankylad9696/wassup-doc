// SWEEP BOUNDS (2026-08-07, Phase 2.2).
//
// THE PROBLEM. Both sweeps run `do { ... } while (loop)` with no terminating condition other than
// the operator killing the process. The design intends the fix-before-resweep hold to be the brake:
// a pass only runs when nothing is outstanding. That brake assumes the reviewers CONVERGE -- that
// re-reviewing unchanged bytes eventually stops producing new findings.
//
// They do not converge. Measured 2026-08-06 across five consecutive reviews of a byte-identical
// audit_content_dupe.mjs: 2, 3, 1, 0, 3 findings. The reviewer is non-deterministic, so the hold can
// be satisfied on one pass and unsatisfied on the next with nothing having changed. A loop whose
// only exit is "the model happened to return an empty array this time" is not bounded, it is
// bounded in expectation -- which is a different and much weaker property, and it is why the
// findings backlog reached 217 entries across 115 files.
//
// WHAT THIS ADDS. Explicit ceilings, a cancellation path, and a named exit reason. Every run now
// ends for a reason that can be printed, logged, and asserted on, instead of ending because someone
// pressed Ctrl-C or the machine rebooted.
//
// WHY THE COST CEILING CAN REFUSE TO START. --max-usd is only meaningful if every model the sweep
// might call has a known rate. OpenCode's pool (kimi/glm/qwen/mimo) has none in this repo. Accepting
// the flag and then quietly never enforcing it would be the exact failure this project's fail-closed
// rule exists to prevent -- a ceiling that reports PASS because it could not evaluate its input. So
// an unpriceable --max-usd is rejected at startup, before any spend, with the model named.
import { estimateCost, resolveModelRate } from "../tools/lib/llm_client.mjs";

export const EXIT_REASONS = Object.freeze({
  COMPLETED: "completed",                    // a non-loop run finished its single pass
  NO_WORK: "no-work",                        // every file was cached and unchanged
  MAX_ITERATIONS: "max-iterations",
  TIME_CEILING: "time-ceiling",
  COST_CEILING: "cost-ceiling",
  CALL_CEILING: "call-ceiling",
  OUTSTANDING_FINDINGS: "outstanding-findings", // held, and not looping
  CANCELLED: "cancelled",                    // SIGINT/SIGTERM between passes
});

// Defaults are chosen to bound a runaway, not to constrain normal use: a full tree is ~130 files,
// so 12 passes is far more re-review than any real convergence needs, and 4h exceeds the longest
// observed full pass by a wide margin. They exist so that an unattended `--loop` cannot run for
// days; an operator who genuinely wants more passes raises the flag and says so.
const DEFAULT_MAX_ITERATIONS = 12;
const DEFAULT_MAX_MINUTES = 240;
const DEFAULT_MAX_CALLS = 2000;

function numericFlag(argv, name, fallback) {
  const eq = argv.find((a) => a.startsWith(`${name}=`))?.split("=").slice(1).join("=");
  const idx = argv.indexOf(name);
  const raw = eq ?? (idx !== -1 ? argv[idx + 1] : undefined);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  // A typo'd ceiling must not silently become the default. `--max-usd abc` asks for a bound; giving
  // it an unbounded run instead is the worst possible reading of the request.
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`sweep_bounds: ${name} needs a positive number, got ${JSON.stringify(raw)}`);
  }
  return value;
}

export function parseSweepBounds(argv, { defaultIntervalMin = 25 } = {}) {
  return {
    loop: argv.includes("--loop"),
    rescanAll: argv.includes("--rescan-all"),
    intervalMin: numericFlag(argv, "--interval-min", defaultIntervalMin),
    maxIterations: numericFlag(argv, "--max-iterations", DEFAULT_MAX_ITERATIONS),
    maxMinutes: numericFlag(argv, "--max-minutes", DEFAULT_MAX_MINUTES),
    maxCalls: numericFlag(argv, "--max-calls", DEFAULT_MAX_CALLS),
    maxUsd: numericFlag(argv, "--max-usd", 0), // 0 = no cost ceiling requested
  };
}

/**
 * @param {object} bounds  from parseSweepBounds
 * @param {object} opts    {root, provider, models: string[], label}
 *        `models` is every model this sweep may call -- all of them must be priceable for a cost
 *        ceiling to be honest, so the check is over the whole set, not the one used first.
 */
export function createSweepBudget(bounds, { root, provider, models = [], label = "sweep" } = {}) {
  if (bounds.maxUsd > 0) {
    const unpriceable = models.filter((m) => !resolveModelRate(root, provider, m).priced);
    if (unpriceable.length) {
      throw new Error(
        `${label}: --max-usd ${bounds.maxUsd} cannot be enforced -- no known rate for ${unpriceable.map((m) => `${provider}/${m}`).join(", ")}. ` +
        `Add pricing to build/config/provider_capabilities.json, or drop --max-usd and bound the run with --max-calls instead. ` +
        `Refusing to accept a ceiling that would never trigger.`
      );
    }
  }

  const startedAt = Date.now();
  const state = { iterations: 0, calls: 0, costUsd: 0, unpricedCalls: 0, cancelled: false, exitReason: null };

  // CANCELLATION. Checked between passes and between files rather than aborting mid-request: a
  // half-written state record is worse than one extra completed review, and the sweeps persist
  // state per file, so stopping at a file boundary loses nothing already paid for. A second signal
  // hard-exits, so a wedged in-flight request cannot make Ctrl-C feel unresponsive.
  const onSignal = () => {
    if (state.cancelled) { console.error(`\n[${label}] second interrupt -- exiting immediately.`); process.exit(130); }
    state.cancelled = true;
    console.error(`\n[${label}] interrupt received -- finishing the file in flight, then stopping. Press again to exit now.`);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  const elapsedMin = () => (Date.now() - startedAt) / 60000;

  return {
    get state() { return { ...state, elapsedMin: elapsedMin() }; },

    /** Called before each pass. @returns {{ok: boolean, reason: string|null}} */
    checkBeforePass() {
      if (state.cancelled) return { ok: false, reason: EXIT_REASONS.CANCELLED };
      if (state.iterations >= bounds.maxIterations) return { ok: false, reason: EXIT_REASONS.MAX_ITERATIONS };
      if (elapsedMin() >= bounds.maxMinutes) return { ok: false, reason: EXIT_REASONS.TIME_CEILING };
      if (state.calls >= bounds.maxCalls) return { ok: false, reason: EXIT_REASONS.CALL_CEILING };
      if (bounds.maxUsd > 0 && state.costUsd >= bounds.maxUsd) return { ok: false, reason: EXIT_REASONS.COST_CEILING };
      return { ok: true, reason: null };
    },

    /** Called before each FILE, so a ceiling reached mid-pass stops the pass rather than spending
     *  a whole further tree-walk. Same shape as checkBeforePass. */
    checkBeforeCall() {
      if (state.cancelled) return { ok: false, reason: EXIT_REASONS.CANCELLED };
      if (elapsedMin() >= bounds.maxMinutes) return { ok: false, reason: EXIT_REASONS.TIME_CEILING };
      if (state.calls >= bounds.maxCalls) return { ok: false, reason: EXIT_REASONS.CALL_CEILING };
      if (bounds.maxUsd > 0 && state.costUsd >= bounds.maxUsd) return { ok: false, reason: EXIT_REASONS.COST_CEILING };
      return { ok: true, reason: null };
    },

    notePass() { state.iterations += 1; },

    /** Every attempted request, successful or not -- a failed call still spends quota and time. */
    noteCall({ model, usage } = {}) {
      state.calls += 1;
      if (!usage || !model) { state.unpricedCalls += 1; return; }
      const { costUsd, priced } = estimateCost(root, provider, model, usage);
      if (priced) state.costUsd += costUsd;
      else state.unpricedCalls += 1;
    },

    finish(reason) {
      state.exitReason = reason;
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      return {
        exitReason: reason,
        iterations: state.iterations,
        calls: state.calls,
        costUsd: Number(state.costUsd.toFixed(6)),
        unpricedCalls: state.unpricedCalls,
        elapsedMin: Number(elapsedMin().toFixed(2)),
      };
    },
  };
}

/** One line, always printed, so a run's ending is never ambiguous in a log. */
export function formatSweepExit(label, summary) {
  const cost = summary.unpricedCalls
    ? `$${summary.costUsd} + ${summary.unpricedCalls} unpriced call(s)`
    : `$${summary.costUsd}`;
  return `[${label}] EXIT ${summary.exitReason} -- ${summary.iterations} pass(es), ${summary.calls} call(s), ${cost}, ${summary.elapsedMin}min elapsed.`;
}
