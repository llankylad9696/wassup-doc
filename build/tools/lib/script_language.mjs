const TOKEN_PATTERN = /[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu;
const REQUIRED_HARD_BAN_GROUPS = ["aiTells", "faceless", "misleading", "graphic"];

function normalizedText(value) {
  return String(value ?? "").replaceAll("\u2019", "'").toLowerCase();
}

export function normalizeWords(text) {
  return normalizedText(text).match(TOKEN_PATTERN) || [];
}

function validatePolicy(policy) {
  if (!policy || typeof policy !== "object" || Array.isArray(policy)) throw new TypeError("script language policy must be an object");
  const matching = policy.matching;
  if (matching?.unit !== "whole-word-or-phrase" || matching.caseSensitive !== false
      || matching.apostropheNormalization?.["’"] !== "'" || matching.hyphenSpaceInsensitive !== true) {
    throw new TypeError("script language policy matching rules are missing or unsupported");
  }
  if (!policy.hardBan || REQUIRED_HARD_BAN_GROUPS.some(group => !Array.isArray(policy.hardBan[group]) || !policy.hardBan[group].length
      || policy.hardBan[group].some(phrase => typeof phrase !== "string" || !phrase.trim()))) {
    throw new TypeError("script language policy hardBan groups are malformed");
  }
  for (const [label, caps] of [["capped", policy.capped], ["sentenceStartCaps", policy.sentenceStartCaps]]) {
    if (!caps || typeof caps !== "object" || Array.isArray(caps) || !Object.keys(caps).length
        || Object.entries(caps).some(([phrase, limit]) => !phrase.trim() || !Number.isFinite(limit) || limit < 0)) {
      throw new TypeError(`script language policy ${label} caps are malformed`);
    }
  }
  if (!Array.isArray(policy.superlatives) || !policy.superlatives.length
      || policy.superlatives.some(phrase => typeof phrase !== "string" || !phrase.trim())) {
    throw new TypeError("script language policy superlatives are malformed");
  }
  const {competitor, priorEpisodes, self} = policy.originality || {};
  if (!competitor || !Number.isInteger(competitor.ngram) || competitor.ngram < 1
      || !Number.isFinite(competitor.maxShared) || competitor.maxShared < 0
      || !Number.isInteger(competitor.hardNgram) || competitor.hardNgram < 1
      || !priorEpisodes || !Number.isInteger(priorEpisodes.ngram) || priorEpisodes.ngram < 1
      || !Number.isFinite(priorEpisodes.maxShared) || priorEpisodes.maxShared < 0
      || !Number.isFinite(priorEpisodes.hookJaccard3) || priorEpisodes.hookJaccard3 < 0 || priorEpisodes.hookJaccard3 > 1
      || !self || !Number.isInteger(self.ngram) || self.ngram < 1
      || !Number.isFinite(self.maxRepeats) || self.maxRepeats < 0
      || !Number.isFinite(self.claimReuseMaxBeats) || self.claimReuseMaxBeats < 0) {
    throw new TypeError("script language policy originality limits are malformed");
  }
}

function validateMemory(memory) {
  if (memory == null) return;
  if (typeof memory !== "object" || Array.isArray(memory) || memory.schemaVersion !== "EpisodeMemoryV1" || !Array.isArray(memory.episodes)) {
    throw new TypeError("episode memory must be EpisodeMemoryV1 with episodes[]");
  }
  for (const [index, episode] of memory.episodes.entries()) {
    if (!episode || typeof episode !== "object" || !/^EP\d{3}$/u.test(String(episode.episode ?? ""))
        || typeof episode.title !== "string" || typeof episode.angle !== "string"
        || typeof episode.narration !== "string" || typeof episode.coldOpen !== "string"
        || !Array.isArray(episode.chapterTitles) || !Array.isArray(episode.claims)) {
      throw new TypeError(`episode memory row ${index} is malformed`);
    }
    if (episode.chapterTitles.some(title => typeof title !== "string")
        || episode.claims.some(claim => !claim || typeof claim.id !== "string" || !claim.id.trim()
          || typeof claim.text !== "string" || !claim.text.trim())) {
      throw new TypeError(`episode memory row ${index} has malformed chapter titles or claims`);
    }
  }
}

function segmentsFor({narration, beats}) {
  if (Array.isArray(beats) && beats.length) {
    return beats.map((beat, index) => ({
      text: String(beat?.narration ?? ""),
      beatId: String(beat?.beatId ?? beat?.id ?? `beat-${index + 1}`),
    }));
  }
  return [{text: String(narration ?? ""), beatId: null}];
}

function tokenRows(segments) {
  const rows = [];
  for (const segment of segments) {
    const text = normalizedText(segment.text);
    const matches = [...text.matchAll(TOKEN_PATTERN)];
    for (let index = 0; index < matches.length; index += 1) {
      const match = matches[index];
      const previous = matches[index - 1];
      const between = previous ? text.slice(previous.index + previous[0].length, match.index) : "";
      rows.push({
        word: match[0],
        beatId: segment.beatId,
        sentenceStart: !previous || /[.!?]/u.test(between),
      });
    }
  }
  return rows;
}

function uniqueBeatIds(rows) {
  return [...new Set(rows.map(row => row?.beatId).filter(value => value !== null && value !== undefined))];
}

function phraseTokens(phrase) {
  return normalizeWords(phrase);
}

function phraseOccurrences(rows, phrase) {
  const words = phraseTokens(phrase);
  if (!words.length || words.length > rows.length) return [];
  const found = [];
  for (let start = 0; start <= rows.length - words.length; start += 1) {
    if (words.every((word, offset) => rows[start + offset]?.word === word)) {
      found.push({start, end: start + words.length, rows: rows.slice(start, start + words.length)});
    }
  }
  return found;
}

function finding(rule, phrase, matches, limit, extras = {}) {
  const rows = matches.flatMap(match => match.rows || []);
  return {
    rule,
    phrase,
    count: matches.length,
    limit,
    beatIds: uniqueBeatIds(rows),
    ...extras,
  };
}

export function languageFindings({narration = "", beats = [], minutes = 0, policy} = {}) {
  validatePolicy(policy);
  const durationMinutes = Number(minutes);
  if (!Number.isFinite(durationMinutes) || durationMinutes < 0) throw new TypeError("languageFindings minutes must be a finite non-negative number");
  const rows = tokenRows(segmentsFor({narration, beats}));
  const result = [];

  for (const [category, phrases] of Object.entries(policy.hardBan || {})) {
    for (const phrase of phrases || []) {
      const matches = phraseOccurrences(rows, phrase);
      if (matches.length) result.push(finding(`hardBan.${category}`, phrase, matches, 0));
    }
  }

  for (const [phrase, perTenMinutes] of Object.entries(policy.capped || {})) {
    const matches = phraseOccurrences(rows, phrase);
    const limit = Math.ceil(Number(perTenMinutes) * durationMinutes / 10);
    if (matches.length > limit) result.push(finding("capped", phrase, matches, limit));
  }

  for (const [phrase, cap] of Object.entries(policy.sentenceStartCaps || {})) {
    const matches = phraseOccurrences(rows, phrase).filter(match => match.rows[0]?.sentenceStart);
    const limit = Number(cap);
    if (matches.length > limit) result.push(finding("sentenceStartCaps", phrase, matches, limit));
  }
  return result;
}

function ngramOccurrences(rows, size) {
  const result = new Map();
  if (!Number.isInteger(size) || size < 1) return result;
  for (let start = 0; start <= rows.length - size; start += 1) {
    const slice = rows.slice(start, start + size);
    const phrase = slice.map(row => row.word).join(" ");
    const matches = result.get(phrase) || [];
    matches.push({start, end: start + size, rows: slice});
    result.set(phrase, matches);
  }
  return result;
}

function transcriptValue(value) {
  if (typeof value === "string") return value;
  return String(value?.transcript ?? value?.text ?? "");
}

function displayPhrases(phrases, maximum = 3) {
  return phrases.slice(0, maximum).join(" | ");
}

function sharedCompetitorNgrams(ownRows, competitors, size) {
  const own = ngramOccurrences(ownRows, size);
  const shared = new Map();
  for (let index = 0; index < competitors.length; index += 1) {
    const competitor = competitors[index];
    const rows = tokenRows([{text: transcriptValue(competitor), beatId: null}]);
    const competitorId = String(competitor?.id ?? competitor?.videoId ?? `competitor-${index + 1}`);
    const competitorNgrams = ngramOccurrences(rows, size);
    for (const phrase of own.keys()) {
      if (!competitorNgrams.has(phrase)) continue;
      const ids = shared.get(phrase) || new Set();
      ids.add(competitorId);
      shared.set(phrase, ids);
    }
  }
  return {own, shared};
}

function addCompetitorOverlapFinding(result, {rule, ownRows, competitors, size, limit}) {
  const {own, shared} = sharedCompetitorNgrams(ownRows, competitors, size);
  const phrases = [...shared.keys()];
  if (!phrases.length || phrases.length <= limit) return;
  const matches = phrases.flatMap(phrase => own.get(phrase) || []);
  const competitorIds = [...new Set(phrases.flatMap(phrase => [...(shared.get(phrase) || [])]))].filter(Boolean);
  result.push({
    rule,
    phrase: displayPhrases(phrases),
    count: phrases.length,
    limit,
    beatIds: uniqueBeatIds(matches.flatMap(match => match.rows)),
    competitorIds,
  });
}

function jaccardNgrams(leftRows, rightRows, size) {
  const left = new Set(ngramOccurrences(leftRows, size).keys());
  const right = new Set(ngramOccurrences(rightRows, size).keys());
  if (!left.size && !right.size) return {score: 0, shared: []};
  const shared = [...left].filter(phrase => right.has(phrase));
  const unionSize = new Set([...left, ...right]).size;
  return {score: unionSize ? shared.length / unionSize : 0, shared};
}

function episodeRows(memory, episode) {
  const rows = Array.isArray(memory?.episodes) ? memory.episodes : [];
  const current = String(episode ?? "").toUpperCase();
  return rows.filter(row => !current || String(row?.episode ?? "").toUpperCase() !== current);
}

export function originalityFindings({
  narration = "", competitorTexts = [], memory = null, episode, hook = "", chapterTitles = [], beats = [], claimsById = new Map(), policy,
} = {}) {
  validatePolicy(policy);
  validateMemory(memory);
  const originality = policy.originality || {};
  if (!Array.isArray(competitorTexts)) throw new TypeError("competitorTexts must be an array");
  const competitors = competitorTexts;
  const currentRows = tokenRows(segmentsFor({narration, beats}));
  const result = [];

  const competitorPolicy = originality.competitor || {};
  const competitorNgram = Number(competitorPolicy.ngram);
  const competitorMax = Number(competitorPolicy.maxShared);
  const hardNgram = Number(competitorPolicy.hardNgram);
  for (let index = 0; index < competitors.length; index += 1) {
    const competitor = competitors[index];
    const transcript = transcriptValue(competitor);
    if (!transcript.trim()) throw new TypeError(`competitor transcript ${index + 1} is empty`);
  }
  addCompetitorOverlapFinding(result, {
    rule: "competitors.ngram", ownRows: currentRows, competitors, size: competitorNgram, limit: competitorMax,
  });
  addCompetitorOverlapFinding(result, {
    rule: "competitors.hardNgram", ownRows: currentRows, competitors, size: hardNgram, limit: 0,
  });

  const priorPolicy = originality.priorEpisodes || {};
  const priorSize = Number(priorPolicy.ngram);
  const currentEpisodes = episodeRows(memory, episode);
  const currentHookRows = tokenRows([{text: hook || narration, beatId: null}]);
  const hookWords = currentHookRows;
  const currentTitleRows = (Array.isArray(chapterTitles) ? chapterTitles : []).map(title => normalizeWords(title).join(" "));
  for (const prior of currentEpisodes) {
    const priorNarration = tokenRows([{text: prior?.narration ?? "", beatId: null}]);
    const priorNgrams = ngramOccurrences(priorNarration, priorSize);
    const currentNgrams = ngramOccurrences(currentRows, priorSize);
    const shared = [...currentNgrams.keys()].filter(phrase => priorNgrams.has(phrase));
    if (shared.length > Number(priorPolicy.maxShared ?? 0)) {
      const matches = shared.flatMap(phrase => currentNgrams.get(phrase));
      result.push({
        rule: "priorEpisodes.ngram",
        phrase: displayPhrases(shared),
        count: shared.length,
        limit: Number(priorPolicy.maxShared ?? 0),
        beatIds: uniqueBeatIds(matches.flatMap(match => match.rows)),
        episode: prior?.episode ?? null,
      });
    }

    const hookComparison = jaccardNgrams(hookWords, tokenRows([{text: prior?.coldOpen ?? "", beatId: null}]), 3);
    if (hookComparison.score > Number(priorPolicy.hookJaccard3)) {
      const sharedMatches = hookComparison.shared.flatMap(phrase => ngramOccurrences(hookWords, 3).get(phrase) || []);
      result.push({
        rule: "priorEpisodes.hookJaccard3",
        phrase: displayPhrases(hookComparison.shared),
        count: hookComparison.score,
        limit: Number(priorPolicy.hookJaccard3),
        beatIds: uniqueBeatIds(sharedMatches.flatMap(match => match.rows)),
        episode: prior?.episode ?? null,
      });
    }

    const priorTitles = new Set((Array.isArray(prior?.chapterTitles) ? prior.chapterTitles : []).map(title => normalizeWords(title).join(" ")).filter(Boolean));
    for (const title of currentTitleRows) {
      if (title && priorTitles.has(title)) {
        result.push({
          rule: "priorEpisodes.chapterTitle",
          phrase: (Array.isArray(chapterTitles) ? chapterTitles : []).find(value => normalizeWords(value).join(" ") === title) || title,
          count: 1,
          limit: 0,
          beatIds: [],
          episode: prior?.episode ?? null,
        });
      }
    }

    const priorClaims = Array.isArray(prior?.claims) ? prior.claims : [];
    for (const claim of priorClaims) {
      const claimText = String(claim?.text ?? "").trim();
      const claimWords = normalizeWords(claimText);
      if (!claimWords.length) continue;
      const matches = phraseOccurrences(currentRows, claimText);
      if (!matches.length) continue;
      const unauthorized = matches.filter(match => {
        const beat = beats.find(row => String(row?.beatId ?? row?.id ?? "") === String(match.rows[0]?.beatId ?? ""));
        return !String(beat?.callbackOf ?? "").trim();
      });
      if (unauthorized.length) {
        result.push({
          rule: "priorEpisodes.claimText",
          phrase: claimText,
          count: unauthorized.length,
          limit: 0,
          beatIds: uniqueBeatIds(unauthorized.flatMap(match => match.rows)),
          episode: prior?.episode ?? null,
        });
      }
    }
  }

  const selfPolicy = originality.self || {};
  const selfSize = Number(selfPolicy.ngram);
  const selfMax = Number(selfPolicy.maxRepeats);
  const repeated = [...ngramOccurrences(currentRows, selfSize).entries()].filter(([, matches]) => matches.length > selfMax);
  for (const [phrase, matches] of repeated) {
    result.push({
      rule: "self.ngram",
      phrase,
      count: matches.length,
      limit: selfMax,
      beatIds: uniqueBeatIds(matches.flatMap(match => match.rows)),
    });
  }

  const claimUses = new Map();
  for (const beat of Array.isArray(beats) ? beats : []) {
    const ids = Array.isArray(beat?.claimIds) ? beat.claimIds : [];
    for (const id of new Set(ids.map(value => String(value)))) {
      const rows = claimUses.get(id) || [];
      rows.push(beat);
      claimUses.set(id, rows);
    }
  }
  const claimReuseLimit = Number(selfPolicy.claimReuseMaxBeats);
  for (const [claimId, uses] of claimUses) {
    const extraWithoutPayoff = uses.slice(claimReuseLimit).filter(beat => !String(beat?.payoffOf ?? "").trim());
    if (extraWithoutPayoff.length) {
      result.push({
        rule: "self.claimReuse",
        phrase: claimId,
        count: uses.length,
        limit: claimReuseLimit,
        beatIds: uniqueBeatIds(extraWithoutPayoff.map(beat => ({beatId: beat?.beatId ?? beat?.id ?? null}))),
      });
    }
  }

  return result;
}

function claimMapValue(claimsById, id) {
  if (claimsById instanceof Map) return claimsById.get(String(id));
  return claimsById && typeof claimsById === "object" ? claimsById[String(id)] : undefined;
}

export function superlativeFindings({beats = [], claimsById = new Map(), policy} = {}) {
  validatePolicy(policy);
  const result = [];
  for (const [index, beat] of (Array.isArray(beats) ? beats : []).entries()) {
    const beatId = String(beat?.beatId ?? beat?.id ?? `beat-${index + 1}`);
    const rows = tokenRows([{text: beat?.narration ?? "", beatId}]);
    const claimIds = Array.isArray(beat?.claimIds) ? beat.claimIds.map(String) : [];
    for (const phrase of policy.superlatives || []) {
      const matches = phraseOccurrences(rows, phrase);
      if (!matches.length) continue;
      const supported = claimIds.some(id => {
        const claim = claimMapValue(claimsById, id);
        const claimText = typeof claim === "string" ? claim : String(claim?.text ?? claim?.claim ?? "");
        return phraseOccurrences(tokenRows([{text: claimText, beatId: null}]), phrase).length > 0;
      });
      if (!supported) result.push(finding("claims.superlativesSupported", phrase, matches, 0));
    }
  }
  return result;
}
