/**
 * Foundation adapters deliberately do not evaluate production hooks or gates.
 * They expose typed observations so a later stage owner can replace them with
 * qualified implementations without turning a mock into a false pass.
 */

function stageIdOf(contract) {
  return contract?.stageId ?? null;
}

export function createNoopHookAdapter({ adapterId = "noop-hook-v1" } = {}) {
  return Object.freeze({
    adapterId,
    kind: "verification-hook",
    evaluate(contract, context = {}) {
      return {
        status: "not-evaluated",
        resultType: "hook-observation",
        adapterId,
        stageId: stageIdOf(contract),
        hooks: [...(contract?.verificationHooks ?? [])],
        contextKeys: Object.keys(context).sort(),
        reason: "foundation runner does not evaluate production hooks"
      };
    },
    run(contract, context = {}) {
      return this.evaluate(contract, context);
    },
    check(contract, context = {}) {
      return this.evaluate(contract, context);
    }
  });
}

export function createNoopGateAdapter({ adapterId = "noop-gate-v1" } = {}) {
  return Object.freeze({
    adapterId,
    kind: "acceptance-gate",
    evaluate(contract, context = {}) {
      return {
        status: "not-evaluated",
        resultType: "gate-observation",
        adapterId,
        stageId: stageIdOf(contract),
        gate: contract?.acceptanceGate ?? null,
        contextKeys: Object.keys(context).sort(),
        reason: "foundation runner does not evaluate production gates"
      };
    },
    run(contract, context = {}) {
      return this.evaluate(contract, context);
    },
    check(contract, context = {}) {
      return this.evaluate(contract, context);
    }
  });
}

export function createNoopAdapters(options = {}) {
  return Object.freeze({
    hook: createNoopHookAdapter(options.hook),
    gate: createNoopGateAdapter(options.gate)
  });
}
