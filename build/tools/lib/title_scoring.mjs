const finiteNonNegative = value => Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : 0;
const clean = value => String(value ?? "").trim();
const round = value => Number(Number(value || 0).toFixed(6));
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function containsTerm(text, term) {
  const value = clean(term);
  if (!value) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(value)}(?=$|[^\\p{L}\\p{N}])`, "iu").test(text);
}

function percentile(values, fraction) {
  if (!values.length) return null;
  const position = (values.length - 1) * fraction;
  const lower = Math.floor(position), upper = Math.ceil(position);
  if (lower === upper) return values[lower];
  return values[lower] + (values[upper] - values[lower]) * (position - lower);
}

function keywordRows(patternsDoc) {
  const source = patternsDoc?.keywordResearch;
  const rows = Array.isArray(source) ? source : Array.isArray(source?.keywords) ? source.keywords : [];
  return rows.map(row => ({keyword: clean(row?.keyword), monthlySearches: finiteNonNegative(row?.monthlySearches)}))
    .filter(row => row.keyword);
}

function words(value) {
  return String(value ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}

function externalRow(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !clean(value.source) ||
      !Number.isFinite(Number(value.score)) || Number(value.score) < 0 || Number(value.score) > 100 ||
      !clean(value.fetchedAt)) return null;
  return {source: clean(value.source), score: Number(value.score), fetchedAt: clean(value.fetchedAt)};
}

/** Score title candidates using only the measured packaging record and retained package brief. */
export function scoreTitleCandidates({titles, patternsDoc, brief, thumbnailCopy, externalScores = {}} = {}) {
  const patterns = Array.isArray(patternsDoc?.patterns) ? patternsDoc.patterns : [];
  const measuredKeywords = keywordRows(patternsDoc);
  const maxDemand = Math.max(0, ...measuredKeywords.map(row => row.monthlySearches));
  const maxPatternOutlier = Math.max(0, ...patterns.flatMap(pattern => (pattern?.sourceVideos || []).map(video => finiteNonNegative(video?.outlierScore))));
  const promiseTerms = Array.isArray(brief?.promiseTerms) ? brief.promiseTerms.map(clean).filter(Boolean) : [];
  const copyRows = (thumbnailCopy && typeof thumbnailCopy === "object") ? Object.values(thumbnailCopy) : [thumbnailCopy];

  const rows = (Array.isArray(titles) ? titles : []).map(candidate => {
    const text = clean(typeof candidate === "string" ? candidate : candidate?.text ?? candidate?.title);
    const patternId = clean(candidate?.patternId);
    const formulaId = clean(candidate?.formulaId);
    const pattern = patterns.find(row => row?.id === patternId);
    const outlierScore = Math.max(0, ...(pattern?.sourceVideos || []).map(video => finiteNonNegative(video?.outlierScore)));
    const patternStrength = maxPatternOutlier > 0 ? 30 * outlierScore / maxPatternOutlier : 0;

    const lowerText = text.toLowerCase();
    const containedKeywords = measuredKeywords.filter(row => containsTerm(lowerText, row.keyword));
    const highestDemand = Math.max(0, ...containedKeywords.map(row => row.monthlySearches));
    const keywordDemand = maxDemand > 0 && highestDemand > 0
      ? 25 * Math.log10(1 + highestDemand) / Math.log10(1 + maxDemand)
      : 0;

    const titleLengths = (pattern?.sourceVideos || []).map(video => clean(video?.title).length).filter(length => length > 0).sort((a, b) => a - b);
    const p25 = percentile(titleLengths, .25), p75 = percentile(titleLengths, .75);
    const outsideBand = p25 === null || p75 === null ? null : Math.max(0, p25 - text.length, text.length - p75);
    const lengthFit = outsideBand === null ? 0 : Math.max(0, 15 - outsideBand);

    const aligns = promiseTerms.some(term => containsTerm(lowerText, term));
    const briefAlignment = aligns ? 15 : 0;
    const frontLoaded = [...measuredKeywords.map(row => row.keyword), ...promiseTerms]
      .some(term => {
        const index = lowerText.indexOf(term.toLowerCase());
        return index >= 0 && index < 40;
      });
    const frontLoading = frontLoaded ? 10 : 0;

    const titleWords = new Set(words(text));
    const maxRepeatedCopyWords = Math.max(0, ...copyRows.map(copy => words(copy).filter(word => titleWords.has(word)).length));
    const thumbnailComplementarity = Math.max(0, 5 - Math.max(0, maxRepeatedCopyWords - 1) * 2.5);

    const components = {
      patternStrength: round(patternStrength),
      keywordDemand: round(keywordDemand),
      lengthFit: round(lengthFit),
      briefAlignment,
      frontLoading,
      thumbnailComplementarity,
    };
    const score = round(Object.values(components).reduce((total, value) => total + value, 0));
    const external = externalRow(externalScores?.[text]);
    const finalScore = round(external ? .8 * score + .2 * external.score : score);
    return {text, patternId, formulaId, components, score, external: external || "none", finalScore};
  });

  return rows.sort((left, right) => right.finalScore - left.finalScore || (left.text < right.text ? -1 : left.text > right.text ? 1 : 0));
}
