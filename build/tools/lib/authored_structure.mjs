// W704 (plan/orders/W704/W704.opus.md): the A04 writers' room and the package gate use ONE retention system.
// A draft is chapters (outline beats) of paragraphs; the package is those paragraphs as beats, with each chapter's first
// paragraph a section start. The draft declares its retention structure (hook contradiction + stake, title promise, first
// mechanism payoff, one re-hook per later chapter, open loops, ending tease) as exact narration phrases; the same declaration is
// bound by bindStructureDeclaration and measured by evaluateScriptStandards in the loop and at the package gate.
import {evaluateScriptStandards} from "./channel_standards.mjs";
import {bindStructureDeclaration} from "../validate_script_package.mjs";

export const AUTHORED_STRUCTURE_KIND = "A04-authored-structure";

const text = value => typeof value === "string" ? value.trim() : "";
const wordCount = value => (String(value || "").match(/[\p{L}\p{N}']+/gu) || []).length;

/** Target chapter count from the channel standards (script.sectionCount target), or null when the channel has none. */
export function targetChapterCount(standards) {
  const target = standards?.metrics?.["script.sectionCount"]?.target;
  return Number.isInteger(target) && target > 0 ? target : null;
}

/** True when a draft carries paragraph-level chapters (W704 shape). */
export function isChapterDraft(beats) {
  return Array.isArray(beats) && beats.length > 0 && beats.every(beat => Array.isArray(beat?.paragraphs) && beat.paragraphs.length > 0);
}

/**
 * Chapter draft -> package beats. Each paragraph becomes one beat (its own narration, claims, shots); the chapter title rides
 * on the chapter's first paragraph as sectionStart/sectionTitle, and the very first paragraph is the hook.
 */
export function flattenChapterDraft(beats, {targetWpm = 150} = {}) {
  if (!isChapterDraft(beats)) return beats;
  return beats.flatMap((chapter, chapterIndex) => chapter.paragraphs.map((paragraph, index) => {
    const narration = text(paragraph?.narration);
    return {
      ...paragraph,
      id: `${chapter.beatId}-p${index + 1}`,
      beatId: `${chapter.beatId}-p${index + 1}`,
      chapterBeatId: chapter.beatId,
      narration,
      claimIds: Array.isArray(paragraph?.claimIds) ? paragraph.claimIds.map(String) : [],
      shotBankIds: Array.isArray(paragraph?.shotBankIds) ? paragraph.shotBankIds.map(String) : [],
      approxDurationSec: Math.round(wordCount(narration) * 600 / targetWpm) / 10,
      sectionStart: index === 0,
      ...(index === 0 ? {sectionTitle: text(chapter.title) || text(chapter.purpose) || `Chapter ${chapterIndex + 1}`} : {}),
      ...(chapterIndex === 0 && index === 0 ? {role: "hook"} : {}),
    };
  }));
}

/** The draft's declared structure -> the director structure declaration shape bindStructureDeclaration reads. */
export function structureDeclaration(structure, {episode = null} = {}) {
  const value = structure && typeof structure === "object" ? structure : {};
  return {
    schemaVersion: 1,
    kind: AUTHORED_STRUCTURE_KIND,
    ...(episode ? {episode} : {}),
    hook: {
      physicalContradictionPhrase: text(value.hookContradiction),
      stakePhrase: text(value.hookStake),
      promisePhrase: text(value.promisePhrase),
      promiseBindsTo: "title",
    },
    firstMechanismPayoff: {anchor: text(value.firstMechanismPayoff)},
    rehooks: (Array.isArray(value.rehooks) ? value.rehooks : []).map(anchor => ({anchor: text(anchor)})),
    openLoops: (Array.isArray(value.openLoops) ? value.openLoops : []).map(row => ({open: text(row?.open), payoff: text(row?.payoff)})),
  };
}

function check(id, ok, actual, target) {
  return {id, status: ok ? "PASS" : "FAIL", actual, target};
}

/**
 * Channel hard standards as writers'-room checks (all mapped to R1 structure-retention by their "standards." prefix).
 * flatBeats are package beats (flattenChapterDraft); sources lets factual coverage resolve.
 */
export function standardsChecks({standards, title, flatBeats, declaration, sources = [], scriptText = ""} = {}) {
  if (!standards) return [];
  const checks = [];
  let beatsDoc = {beats: flatBeats};
  try {
    beatsDoc = bindStructureDeclaration({beatsDoc, beats: flatBeats, declaration}).beatsDoc;
    checks.push(check("standards.structureAnchors", true, "bound", "every declared phrase is spoken exactly once"));
  } catch (error) {
    checks.push(check("standards.structureAnchors", false, error.message, "hook contradiction, stake, payoff, every re-hook and open-loop phrase are exact substrings of exactly one paragraph"));
  }
  const narrationText = flatBeats.map(beat => beat.narration).join("\n\n");
  const evaluated = evaluateScriptStandards({standards, scriptText: scriptText || narrationText, narrationText, beatsDoc,
    sourcesDoc: {sources}, title, deferMeasuredWpm: true, deferPackaging: true, transcript: null});
  for (const [name, row] of Object.entries(evaluated.metrics || {})) {
    const standard = standards.metrics[name];
    const failed = ["hard-fail", "variation-fail"].includes(row.status) || (row.status === "missing" && standard?.hardness === "hard");
    if (failed) checks.push(check(`standards.${name}`, false, row.value, {hardGate: row.hardGate ?? standard?.hardGate, variationBand: row.variationBand ?? standard?.variationBand, target: row.target ?? standard?.target}));
  }
  for (const message of evaluated.errors || []) if (!/outside channel hard\/variation band$/u.test(message)) checks.push(check("standards.hook", false, message, "hook contradiction and stake in the opening words; promise phrase declared"));
  if (!checks.some(row => row.status === "FAIL" && row.id !== "standards.structureAnchors")) checks.push(check("standards.channelHard", true, "all channel hard standards pass", "channel hard standards"));
  else checks.push(check("standards.channelHard", false, (evaluated.errors || []).slice(0, 12), "channel hard standards"));
  return checks;
}
