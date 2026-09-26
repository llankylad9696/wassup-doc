import {normalizeToken} from "./lexical_normalization.mjs";
import {toSpokenText} from "./spoken_text.mjs";

// Shared director structure-declaration semantics. S06's binder (validate_script_package.mjs) and the
// job-revision intake (lib/job_revision.mjs) both check that every declared anchor binds to exactly one
// authored narration span; two private copies drifted once (title-bound promise), so both import this.

export function anchorTokens(value) {
  return toSpokenText(String(value || ""), {locale: "en-GB"}).toLocaleLowerCase("en-GB").match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.map(token => normalizeToken(token.replaceAll("’", "'"), {language: "en-GB"})) || [];
}

// The promise is spoken by default; a director may bind it to the TITLE instead (the channel standard
// measures promise-to-title overlap), in which case no narration span is required.
export function promiseBindsToTitle(declaration) {
  const binding = declaration?.hook?.promiseBindsTo;
  if (binding !== undefined && binding !== "title") throw new Error("director structure promiseBindsTo must be \"title\" when present");
  return binding === "title";
}

// Every [label, anchor] pair that must bind to exactly one narration span.
export function narrationAnchors(declaration) {
  return [
    ["hook physical contradiction", declaration?.hook?.physicalContradictionPhrase],
    ["hook stake", declaration?.hook?.stakePhrase],
    ...(promiseBindsToTitle(declaration) ? [] : [["hook promise", declaration?.hook?.promisePhrase]]),
    ["first mechanism payoff", declaration?.firstMechanismPayoff?.anchor],
    ...(Array.isArray(declaration?.rehooks) ? declaration.rehooks.map((row, index) => [`re-hook ${index + 1}`, row?.anchor]) : []),
    ...(Array.isArray(declaration?.openLoops) ? declaration.openLoops.flatMap((row, index) => [[`open loop ${index + 1} opening`, row?.open], [`open loop ${index + 1} payoff`, row?.payoff]]) : []),
  ];
}
