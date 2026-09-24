import fs from "node:fs";
import path from "node:path";
import { resolveCreativeContract } from "./creative_director.mjs";
import { spokenWordsPerMinute } from "./adaptive_contract.mjs";

const DEFAULT_POLICY = "build/config/retention_policy.json";
const STOPWORDS = new Set("a an and are as at be been but by for from had has have he her how i if in into is it its me more my of on or our she so than that the their them then there these they this to was we were what when where which who will with you your".split(" "));
const HOOK_THROAT = /^(?:welcome back|in this video|today we(?:'re| are) going to|we(?:'re| are) going to|hey everyone|hi everyone|hello everyone)\b/i;
const CTA_RE = /\b(?:subscribe|like(?: and subscribe)?|comment below|hit the bell|check out the link|join us|follow for more)\b/i;
const PAYOFF_RE = /\b(?:the answer|here(?:'s| is) why|the reason|what this means|in short|the takeaway|the verdict|that(?:'s| is) the point|now you know|the result|so the answer)\b/i;
const FACT_RE = /\b(?:because|therefore|but|however|instead|the catch|the problem|the difference|first|second|third|finally|\d+(?:\.\d+)?%?|\$\d+)\b/i;
const words = text => String(text || "").match(/[A-Za-z][A-Za-z'’-]*/g) || [];
const tokens = text => words(text).map(word => word.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]/g, "")).filter(Boolean);
const secondsForWordCount = (count, policy) => count / (Number(policy.wordsPerMinute) / 60);
const lineAt = (text, index) => String(text || "").slice(0, index).split(/\r?\n/).length;
const lineRef = (line, message, severity = "note", evidence = null) => ({ line, severity, message, ...(evidence ? { evidence } : {}) });
const readPolicy = (root, policyFile) => {
  const file = path.resolve(root, policyFile || DEFAULT_POLICY);
  if (!fs.existsSync(file)) throw new Error(`retention policy missing: ${policyFile || DEFAULT_POLICY}`);
  const policy = JSON.parse(fs.readFileSync(file, "utf8"));
  if (policy.schemaVersion !== 1 || policy.advisoryOnly !== true) throw new Error("retention policy must be schemaVersion=1 and advisoryOnly=true");
  return policy;
};

function sentenceRows(text, policy) {
  const rows = [];
  const re = /[^.!?]+[.!?]+|[^.!?]+$/g;
  for (const match of String(text).matchAll(re)) {
    const value = match[0].trim();
    if (value) rows.push({ text: value, words: words(value).length, line: lineAt(text, match.index) });
  }
  const lengths = rows.map(row => row.words), mean = lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0;
  const variance = lengths.length ? lengths.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / lengths.length : 0;
  const stddev = Math.sqrt(variance);
  const notes = [];
  for (const row of rows) if (row.words > Number(policy.sentence.maxWords)) notes.push(lineRef(row.line, `Sentence is ${row.words} words; split or add a breath before ${policy.sentence.maxWords} words.`));
  if (rows.length > 3 && stddev < Number(policy.sentence.varianceFloor)) notes.push(lineRef(rows[0].line, `Sentence lengths are too uniform (standard deviation ${stddev.toFixed(1)}); vary short hits with explanatory sentences.`));
  return { rows, meanWords: Number(mean.toFixed(2)), standardDeviation: Number(stddev.toFixed(2)), notes };
}

function readability(text) {
  const rowWords = words(text).length, sentences = Math.max(1, String(text).split(/[.!?]+/).filter(part => part.trim()).length);
  const syllables = words(text).reduce((sum, word) => sum + Math.max(1, (word.toLowerCase().match(/[aeiouy]+/g) || []).length), 0);
  const grade = 0.39 * (rowWords / sentences) + 11.8 * (syllables / Math.max(1, rowWords)) - 15.59;
  return Number(grade.toFixed(2));
}

function chapterRows(input) {
  return (input.chapters || input.sections || input.beats?.filter(beat => beat.chapterStart || beat.sectionStart) || []).map((row, index) => ({
    title: String(row.title || row.name || row.chapter || `Chapter ${index + 1}`),
    startSec: Number(row.startSec ?? row.start ?? row.approxStartSec ?? 0),
    line: Number(row.line || 1)
  })).filter(row => Number.isFinite(row.startSec));
}

function loopRows(text, policy) {
  const rows = [];
  const chunks = String(text).split(/(?<=[.!?])\s+|\n+/).map(value => value.trim()).filter(Boolean);
  let cursor = 0;
  for (const chunk of chunks) {
    const start = cursor, duration = secondsForWordCount(words(text.slice(0, start)).length, policy), end = duration + secondsForWordCount(words(chunk).length, policy);
    if (chunk.endsWith("?") && words(chunk).length >= Number(policy.loop.minQuestionWords)) rows.push({ kind: "question", phrase: chunk, startSec: duration, line: lineAt(text, start), terms: new Set(tokens(chunk).filter(term => !STOPWORDS.has(term) && term.length > 3)) });
    if (/\b(?:i(?:'ll| will)|we(?:'ll| will)|you(?:'ll| will)|i promise|we promise|find out|reveal|show you|explain)\b/i.test(chunk)) rows.push({ kind: "promise", phrase: chunk, startSec: duration, line: lineAt(text, start), terms: new Set(tokens(chunk).filter(term => !STOPWORDS.has(term) && term.length > 3)) });
    if (PAYOFF_RE.test(chunk)) rows.push({ kind: "payoff", phrase: chunk, startSec: duration, line: lineAt(text, start), terms: new Set(tokens(chunk).filter(term => !STOPWORDS.has(term) && term.length > 3)) });
    cursor += chunk.length + 1;
  }
  const opens = rows.filter(row => row.kind === "question" || row.kind === "promise"), payoffs = rows.filter(row => row.kind === "payoff");
  const notes = [];
  for (const open of opens) {
    const payoff = payoffs.find(candidate => candidate.startSec > open.startSec && candidate.startSec - open.startSec <= Number(policy.loop.maxPayoffDistanceSec) && ([...open.terms].some(term => candidate.terms.has(term)) || /\b(?:answer|why|means|verdict|takeaway|result)\b/i.test(candidate.phrase)));
    if (!payoff) notes.push(lineRef(open.line, `Open loop is not visibly paid off later: “${open.phrase.slice(0, 120)}”`, "warning", { type: open.kind, phrase: open.phrase }));
  }
  const paidOff = opens.filter(open => payoffs.some(candidate => candidate.startSec > open.startSec && candidate.startSec - open.startSec <= Number(policy.loop.maxPayoffDistanceSec) && ([...open.terms].some(term => candidate.terms.has(term)) || /\b(?:answer|why|means|verdict|takeaway|result)\b/i.test(candidate.phrase)))).length;
  return { opened: opens.length, paidOff, unpaid: Math.max(0, opens.length - paidOff), notes: notes.filter(note => !(note.evidence?.type === "promise" && payoffs.some(candidate => candidate.startSec > (opens.find(open => open.phrase === note.evidence.phrase)?.startSec ?? Infinity) && /\b(?:answer|why|means|verdict|takeaway|result)\b/i.test(candidate.phrase)))) };
}

export function checkRetention({ text, script, chapters, policy, adaptiveContract = null, learnedProfile = null, expectedChannel = null, root = process.cwd(), policyFile = DEFAULT_POLICY } = {}) {
  const input = script && typeof script === "object" ? script : { text: text ?? script ?? "", chapters };
  const source = String(input.text || "").trim();
  if (!source) throw new Error("retention checker requires non-empty script text");
  const basePolicy = policy || readPolicy(root, policyFile);
  const contract = adaptiveContract || resolveCreativeContract(root).adaptiveContract;
  const voiceRate = contract?.values?.sections?.body?.voice?.wordsPerMinute;
  const spokenWpm = spokenWordsPerMinute(contract, "body");
  const activePolicy = { ...basePolicy, wordsPerMinute: spokenWpm };
  const totalWords = words(source).length, durationSec = secondsForWordCount(totalWords, activePolicy), firstWindowWords = Math.max(1, Math.ceil(secondsForWordCount(totalWords, activePolicy) ? Number(activePolicy.wordsPerMinute) * Number(activePolicy.hookWindowSec) / 60 : 38));
  const hookText = words(source).slice(0, firstWindowWords).join(" "), hookEndIndex = source.indexOf(words(source).slice(Math.min(firstWindowWords, totalWords - 1), Math.min(firstWindowWords, totalWords - 1) + 1).join(" "));
  const hookHasQuestion = /\?|\b(?:why|how|what if|can|does|is)\b/i.test(hookText);
  const hookHasStakes = /\b(?:cost|risk|danger|mistake|wrong|problem|lose|save|truth|verdict|at stake|matters|different|ingredient|price|shelf)\b/i.test(hookText);
  const hookHasPromise = /\b(?:i(?:'ll| will)|we(?:'ll| will)|you(?:'ll| will)|i promise|we promise|find out|reveal|show you|explain|by the end)\b/i.test(hookText) && /\b(?:number|brand|step|reason|rule|test|list|specific|exact|three|four|five|ten|\d+)\b/i.test(hookText);
  const suggestions = [];
  if (HOOK_THROAT.test(hookText)) suggestions.push(lineRef(1, "Cold-open on the central question or consequence; remove the greeting/throat-clearing." , "warning"));
  if (!hookHasQuestion || !hookHasStakes) suggestions.push(lineRef(1, "State the central question and what the viewer risks or gains within the first 15 seconds.", "warning"));
  if (!hookHasPromise) suggestions.push(lineRef(1, "Make a concrete promise in the hook: name the count, test, rule, or specific result the viewer will get.", "warning"));
  const sentences = sentenceRows(source, activePolicy), grade = readability(source);
  suggestions.push(...sentences.notes);
  if (grade < Number(activePolicy.readingLevel.minGrade) || grade > Number(activePolicy.readingLevel.maxGrade)) suggestions.push(lineRef(1, `Reading level is ${grade}; revise sentence complexity toward ${activePolicy.readingLevel.minGrade}-${activePolicy.readingLevel.maxGrade}.`, "note"));
  const loops = loopRows(source, activePolicy); suggestions.push(...loops.notes);
  const chapterList = chapterRows({ ...input, chapters: input.chapters || chapters });
  const rehooks = chapterList.slice(1).map(chapter => {
    const startWord = Math.floor(Number(chapter.startSec) * Number(activePolicy.wordsPerMinute) / 60), excerpt = words(source).slice(startWord, startWord + Math.ceil(Number(activePolicy.chapterRehookWindowSec) * Number(activePolicy.wordsPerMinute) / 60)).join(" ");
    const ok = /\?|\b(?:but|now|next|here|why|the catch|the problem|this is where|watch)\b/i.test(excerpt) || FACT_RE.test(excerpt);
    if (!ok) suggestions.push(lineRef(chapter.line, `Chapter “${chapter.title}” needs a re-hook in its first ${activePolicy.chapterRehookWindowSec}s: add a question, turn, fact, or consequence.` , "warning", { chapter: chapter.title }));
    return { ...chapter, ok, excerpt };
  });
  const wordsRows = words(source), windows = [], deadZones = [];
  const windowSize = Math.max(1, Math.floor(Number(activePolicy.deadZoneSec) * Number(activePolicy.wordsPerMinute) / 60));
  for (let start = 0; start < wordsRows.length; start += Math.max(1, Math.floor(windowSize / 2))) {
    const excerpt = wordsRows.slice(start, start + windowSize).join(" ");
    if (wordsRows.slice(start, start + windowSize).length >= windowSize && !FACT_RE.test(excerpt) && !PAYOFF_RE.test(excerpt)) deadZones.push({ startSec: secondsForWordCount(start, activePolicy), endSec: secondsForWordCount(Math.min(wordsRows.length, start + windowSize), activePolicy), line: lineAt(source, source.indexOf(wordsRows[start])) });
  }
  for (const zone of deadZones.slice(0, 3)) suggestions.push(lineRef(zone.line, `Dead zone from ${zone.startSec.toFixed(0)}s to ${zone.endSec.toFixed(0)}s: add a new fact, claim, number, or turn.`, "warning", zone));
  const frontPayoff = PAYOFF_RE.test(wordsRows.slice(0, Math.ceil(Number(activePolicy.frontLoadedPayoffWindowSec) * Number(activePolicy.wordsPerMinute) / 60)).join(" "));
  if (frontPayoff) suggestions.push(lineRef(1, "The script states its payoff in the first minute; preserve curiosity by previewing the result without fully resolving it.", "note"));
  const ctaMatches = [...source.matchAll(new RegExp(CTA_RE.source, "gi"))].map(match => ({ line: lineAt(source, match.index), startSec: secondsForWordCount(words(source.slice(0, match.index)).length, activePolicy), phrase: match[0] }));
  for (const cta of ctaMatches) if (cta.startSec < Number(activePolicy.ctaMinSec)) suggestions.push(lineRef(cta.line, `CTA appears at ${cta.startSec.toFixed(0)}s; move it after ${activePolicy.ctaMinSec}s.`, "warning", cta));
  const scoreParts = {
    hook: (hookHasQuestion && hookHasStakes && hookHasPromise ? 1 : (hookHasQuestion || hookHasStakes ? .5 : 0)) * Number(activePolicy.scores.hook),
    loops: loops.opened === 0 ? Number(activePolicy.scores.loops) : (loops.paidOff / loops.opened) * Number(activePolicy.scores.loops),
    rehooks: rehooks.length ? rehooks.filter(row => row.ok).length / rehooks.length * Number(activePolicy.scores.rehooks) : Number(activePolicy.scores.rehooks),
    momentum: deadZones.length ? Math.max(0, 1 - Math.min(1, deadZones.length / 3)) * Number(activePolicy.scores.momentum) : Number(activePolicy.scores.momentum),
    clarity: Math.max(0, 1 - Math.min(1, suggestions.filter(note => note.message.includes("Sentence") || note.message.includes("Reading level")).length / 3)) * Number(activePolicy.scores.clarity),
    cta: ctaMatches.every(cta => cta.startSec >= Number(activePolicy.ctaMinSec)) ? Number(activePolicy.scores.cta) : 0
  };
  const totalScore = Number(Object.values(scoreParts).reduce((sum, value) => sum + value, 0).toFixed(1));
  const profileChannel = String(learnedProfile?.channel || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const requestedChannel = String(expectedChannel || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (learnedProfile && (learnedProfile.schemaVersion !== 1 || (requestedChannel && profileChannel !== requestedChannel))) throw new Error("learned retention profile schema or channel does not match this script check");
  const learnedAdvisories = Array.isArray(learnedProfile?.advisories)
    ? learnedProfile.advisories.filter(row => typeof row?.message === "string" && row.message.trim()).map(row => ({ feature: row.feature || null, effectPp: Number.isFinite(Number(row.effectPp)) ? Number(row.effectPp) : null, sampleVideos: Number(row.sampleVideos) || 0, confidence: Number(row.confidence) || 0, rankScore: Number(row.rankScore) || 0, message: row.message }))
    : [];
  suggestions.push(...learnedAdvisories.map(row => lineRef(null, row.message, "advisory", { source: "channel-retention-profile", feature: row.feature, sampleVideos: row.sampleVideos, confidence: row.confidence, rankScore: row.rankScore })));
  return {
    schemaVersion: 1, status: "advisory", score: totalScore, maxScore: Object.values(activePolicy.scores).reduce((a, b) => a + b, 0), pass: suggestions.filter(note => note.severity === "warning").length === 0,
    durationSec: Number(durationSec.toFixed(2)), wordCount: totalWords, hook: { hasQuestion: hookHasQuestion, hasStakes: hookHasStakes, hasConcretePromise: hookHasPromise, text: hookText },
    loops, chapters: rehooks, deadZones, frontLoadedPayoff: frontPayoff, ctas: ctaMatches, sentenceStats: { meanWords: sentences.meanWords, standardDeviation: sentences.standardDeviation }, readingLevel: grade,
    suggestions, learnedAdvisories, scoreParts,
    readingSpeed: { wordsPerMinute: spokenWpm, range: [...voiceRate], section: "body", source: "adaptive-contract.values.sections.body.voice.wordsPerMinute", contractSha256: contract.contractSha256 },
    policy: { file: policyFile || DEFAULT_POLICY, advisoryOnly: true }
  };
}

export const runRetentionCheck = checkRetention;
