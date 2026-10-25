const PREFILTER_CODE = "PREFILTER_PAGE_CHROME";

const hasOwn = (value, key) => value != null && Object.hasOwn(value, key);
const positiveInteger = value => Number.isSafeInteger(value) && value > 0;

export function validateP05PrefilterConfig(config) {
  if (!config || !Array.isArray(config.patterns) || !config.patterns.length ||
      config.patterns.some(value => typeof value !== "string" || !/^[a-z]+(?:-[a-z]+)*$/i.test(value)) ||
      !positiveInteger(config.minLongSidePx)) {
    throw new TypeError("P05 page-chrome prefilter config is malformed");
  }
  return config;
}

function patternFor(config) {
  const patterns = validateP05PrefilterConfig(config).patterns;
  return new RegExp(`\\b(?:${patterns.map(value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "i");
}

function urlPath(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const pathname = new URL(value).pathname;
    try { return decodeURIComponent(pathname); } catch { return pathname; }
  } catch {
    const pathOnly = value.split(/[?#]/, 1)[0];
    return pathOnly.replace(/^[a-z][a-z\d+.-]*:\/\/[^/]+/i, "");
  }
}

function urlsFor(candidate) {
  const provenance = candidate?.provenance || {};
  return [candidate?.directUrl, candidate?.downloadUrl, candidate?.previewUrl, candidate?.thumbnailUrl,
    candidate?.fullResolutionUrl, candidate?.assetUrl, candidate?.url,
    provenance.directUrl, provenance.downloadUrl, provenance.previewUrl, provenance.assetUrl, provenance.imageUrl]
    .filter(value => typeof value === "string");
}

function dimensionPairs(candidate) {
  const rows = [candidate, {width:candidate?.resolutionWidth, height:candidate?.resolutionHeight}, candidate?.dimensions, candidate?.technical, candidate?.probe,
    candidate?.probed, candidate?.probedDimensions, candidate?.declaredDimensions, candidate?.resolution,
    candidate?.mediaProbe, candidate?.technicalEvidence, candidate?.metadata?.dimensions,
    candidate?.technical?.dimensions, candidate?.technical?.probedDimensions];
  return rows.map(row => [Number(row?.width), Number(row?.height)])
    .filter(([width, height]) => Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0);
}

function isHeaderFooterOrNav(value) {
  return /(?:^|[^a-z0-9])(?:header|footer|nav|navigation)(?=$|[^a-z0-9])/i.test(String(value || ""));
}

function hasDecorativePageChrome(candidate) {
  const roots = [candidate?.pageMetadata, candidate?.pageContext, candidate?.webPageMetadata,
    candidate?.decorativeMetadata, candidate?.provenance?.pageMetadata, candidate?.provenance?.pageContext,
    candidate?.sourceMetadata, candidate?.providerMetadata].filter(Boolean);
  const visit = (value, depth = 0) => {
    if (depth > 5 || value == null) return false;
    if (Array.isArray(value)) return value.some(item => visit(item, depth + 1));
    if (typeof value !== "object") return false;
    const selector = [value.selector, value.element, value.elementName, value.tagName, value.region, value.container].filter(Boolean).join(" ");
    const background = value.cssBackground === true || value.backgroundType === "css" ||
      value.kind === "css-background" || value.type === "css-background" || value.presentation === "css-background";
    const markedDecorative = value.decorative === true || value.isDecorative === true || value.pageChrome === true ||
      [value.role, value.kind, value.type].some(item => typeof item === "string" && /^(?:decorative|page-chrome)$/i.test(item));
    if (isHeaderFooterOrNav(selector) && (background || markedDecorative)) return true;
    return Object.values(value).some(item => visit(item, depth + 1));
  };
  return roots.some(root => visit(root));
}

export function p05PageChromeRejection(candidate, config) {
  validateP05PrefilterConfig(config);
  if (candidate?.providerId !== "web-discovery") return null;
  const pattern = patternFor(config);
  for (const value of urlsFor(candidate)) {
    const pathname = urlPath(value);
    if (pathname && pattern.test(pathname)) {
      return {code: PREFILTER_CODE, reason: `URL path matches page-chrome pattern: ${pathname}`};
    }
  }
  const tooSmall = dimensionPairs(candidate).find(([width, height]) => Math.max(width, height) < config.minLongSidePx);
  if (tooSmall) return {code: PREFILTER_CODE, reason: `declared or probed long side ${Math.max(...tooSmall)}px is below ${config.minLongSidePx}px`};
  if (hasDecorativePageChrome(candidate)) return {code: PREFILTER_CODE, reason: "page metadata marks a header, footer, or navigation CSS background as decorative"};
  return null;
}

export async function runP05CandidatePrefiltered({candidate, config, onReject, onCandidate} = {}) {
  if (typeof onReject !== "function" || typeof onCandidate !== "function") throw new TypeError("P05 prefilter callbacks are required");
  const rejection = p05PageChromeRejection(candidate, config);
  return rejection ? onReject(rejection) : onCandidate();
}
