#!/usr/bin/env node
// Build-only delegation maintenance. Activation is explicit and user-authorized in the
// invocation arguments, but the actor remains "agent"; no path sets PRODUCTION_AGENT=user.
import {autoLogInvocation} from "./lib/invocation_log.mjs";
import {activateBuildDelegation,authorizeMediaReviewTransmission,readBuildDelegation,revokeBuildDelegation,revokeMediaReviewTransmission} from "./lib/build_delegation.mjs";

const finish=autoLogInvocation("build_delegation.mjs",process.argv.slice(2));
const argv=process.argv.slice(2),get=(flag, fallback="")=>{const i=argv.indexOf(flag);return i>=0?argv[i+1]||fallback:fallback;};
const actor=String(process.env.PRODUCTION_AGENT||"").toLowerCase();
try {
  if (argv.includes("--status")) { console.log(JSON.stringify(readBuildDelegation(),null,2)); finish({tool:"build_delegation.mjs --status",exitCode:0,outputSummary:"delegation status read"}); process.exit(0); }
  if (argv.includes("--activate")) {
    if (!argv.includes("--user-authorized")) throw new Error("activation requires the explicit --user-authorized decision");
    const capabilities=get("--capabilities","").split(",").map(value=>value.trim()).filter(Boolean);
    const state=activateBuildDelegation({actor,authorizedBy:"user",userStatement:get("--user-statement"),reason:get("--reason"),episode:get("--episode",null)||null,expiresAt:get("--expires-at",null)||null,capabilities});
    finish({tool:"build_delegation.mjs --activate",args:argv,exitCode:0,outputSummary:`build delegation ${state.delegationId} activated; authority=delegated-by-user`});
    console.log(`BUILD DELEGATION ACTIVE: ${state.delegationId}`); process.exit(0);
  }
  if (argv.includes("--authorize-media-review")) {
    if (!argv.includes("--user-authorized")) throw new Error("media-review transmission authorization requires the explicit --user-authorized decision");
    const split=flag=>get(flag).split(",").map(value=>value.trim()).filter(Boolean);
    const authorization=authorizeMediaReviewTransmission({actor,authorizedBy:"user",userStatement:get("--user-statement"),reason:get("--reason"),episodes:split("--episodes"),purposes:split("--purposes"),providers:split("--providers")});
    finish({tool:"build_delegation.mjs --authorize-media-review",args:argv,exitCode:0,outputSummary:`media-review transmission authorized under ${authorization.delegationId}; actor=agent; authority=delegated-by-user`});
    console.log(`MEDIA REVIEW TRANSMISSION AUTHORIZED: ${authorization.delegationId}`); process.exit(0);
  }
  if (argv.includes("--revoke-media-review")) {
    const result=revokeMediaReviewTransmission({actor,reason:get("--reason")});
    finish({tool:"build_delegation.mjs --revoke-media-review",args:argv,exitCode:0,outputSummary:`media-review transmission ${result.revoked?"revoked":"already inactive"}; build delegation remains active`});
    console.log(`MEDIA REVIEW TRANSMISSION ${result.revoked?"REVOKED":"ALREADY INACTIVE"}: ${result.delegationId}`); process.exit(0);
  }
  if (argv.includes("--revoke")) {
    const state=revokeBuildDelegation({actor:actor||"agent",reason:get("--reason","explicit build delegation revocation")});
    finish({tool:"build_delegation.mjs --revoke",args:argv,exitCode:0,outputSummary:`build delegation ${state?.delegationId||"none"} revoked`});
    console.log(`BUILD DELEGATION REVOKED: ${state?.delegationId||"none"}`); process.exit(0);
  }
  throw new Error("usage: build_delegation.mjs --activate --user-authorized --user-statement \"<verbatim user quote>\" --reason \"...\" --capabilities protected-gate-repin,... [--episode EP###] | --authorize-media-review --user-authorized --user-statement \"<verbatim user quote>\" --reason \"...\" --episodes EP### --purposes candidate-review,... --providers <current-provider-ids> | --revoke-media-review --reason \"...\" | --status | --revoke");
} catch (error) {
  finish({tool:"build_delegation.mjs",args:argv,exitCode:1,outputSummary:`delegation operation refused: ${error.message}`});
  console.error(`BUILD DELEGATION REFUSED: ${error.message}`); process.exit(1);
}
