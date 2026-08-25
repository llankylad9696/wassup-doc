import {prepareS15RestoredResidualSupervisorHandoff} from "./s15_restored_residual_supervisor_handoff.mjs";

const zeroEgress = Object.freeze({providerCalls: 0, networkRequests: 0, transmissionOpened: false});

function receipt(preflight) {
  const result = preflight?.result || {};
  return {
    status: preflight?.status || null,
    prepared: preflight?.prepared === true,
    canonicalPresent: preflight?.canonicalPresent === true,
    manifestPath: result.manifestPath || preflight?.canonical?.manifestPath || null,
    manifestSha256: result.manifestSha256 || null,
    planIdentity: result.planIdentity || null,
    exactUnitCount: result.exactUnitCount ?? null,
    ...zeroEgress,
  };
}

/** Run the existing supervisor after the one read-only/zero-egress S15 bootstrap check. */
export function runWithS15RestoredResidualPreflight({
  supervisor,
  options = {},
  authorityResolver,
  tokenFactory,
  now,
  prepare = prepareS15RestoredResidualSupervisorHandoff,
} = {}) {
  const root = supervisor?.root || process.cwd();
  const preflightOptions = {
    root,
    supervisor,
    authorityResolver,
    dryRun: options?.dryRun === true,
  };
  if (typeof tokenFactory === "function") preflightOptions.tokenFactory = tokenFactory;
  if (typeof now === "function") preflightOptions.now = now;
  const preflight = prepare(preflightOptions);
  if (preflight?.blocked || preflight?.ok === false) {
    return {
      status: "repair-required",
      stage: "S15",
      reason: preflight?.status || "restored-residual-provider-free-handoff-blocked",
      error: preflight?.reason || null,
      restoredResidualPreflight: receipt(preflight),
      ...zeroEgress,
    };
  }
  if (preflight?.requiresExternalReview) {
    return {
      status: "parked",
      stage: "S15",
      reason: preflight.status,
      error: preflight.reason || null,
      restoredResidualPreflight: receipt(preflight),
      ...zeroEgress,
    };
  }
  if (preflight?.wouldPrepare && options?.dryRun === true) {
    return {
      status: "planned",
      stage: "S15",
      reason: "restored-residual-provider-free-continuation-ready",
      restoredResidualPreflight: receipt(preflight),
      ...zeroEgress,
    };
  }
  const result = supervisor.run(options);
  if (!preflight?.applicable && !preflight?.prepared && !preflight?.canonicalPresent) return result;
  return {...result, restoredResidualPreflight: receipt(preflight)};
}
