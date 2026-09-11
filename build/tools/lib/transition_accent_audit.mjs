const ACCENT_REFERENCE = /#accent-([a-z0-9_-]+)/gi;
const ACCENT_FIRING = /tl\.fromTo\(\s*["']#accent-([a-z0-9_-]+)["']/gi;
const FORBIDDEN_WHIP = /tl\.fromTo\(\s*["'][^"']+["']\s*,\s*\{\s*x\s*:\s*-140\s*\}\s*,\s*\{\s*x\s*:\s*0\s*,\s*duration\s*:\s*0\.22\s*,\s*ease\s*:\s*["']power4\.out["']/i;

export function inspectTransitionAccentMarkup(html, { allowedKinds = [] } = {}) {
  if (typeof html !== "string") throw new TypeError("transition accent markup must be a string");
  const allowed = new Set(allowedKinds.map((kind) => String(kind).toLowerCase()));
  const counts = Object.fromEntries([...allowed].map((kind) => [kind, 0]));
  const referenced = new Set();
  for (const match of html.matchAll(ACCENT_REFERENCE)) referenced.add(match[1].toLowerCase());
  for (const match of html.matchAll(ACCENT_FIRING)) {
    const kind = match[1].toLowerCase();
    referenced.add(kind);
    if (allowed.has(kind)) counts[kind] += 1;
  }
  return {
    counts,
    unknownKinds: [...referenced].filter((kind) => !allowed.has(kind)).sort(),
    forbiddenWhipPattern: FORBIDDEN_WHIP.test(html),
  };
}
