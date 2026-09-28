export const BRAND_COMPONENT_VERSION = 1;

export const BRAND_COMPONENTS = Object.freeze({
  "title-card": Object.freeze({version: 1, role: "heading", minFontPx: 48, safeInsetFraction: .035}),
  "lower-third": Object.freeze({version: 1, role: "group", minFontPx: 36, safeInsetFraction: .06}),
  "source-card": Object.freeze({version: 1, role: "note", minFontPx: 32, safeInsetFraction: .015}),
  "chapter-card": Object.freeze({version: 1, role: "heading", minFontPx: 48, safeInsetFraction: .06}),
});

export function brandComponentAttributes(id) {
  const component = BRAND_COMPONENTS[id];
  if (!component) throw new Error(`unknown brand component ${JSON.stringify(id)}`);
  return `data-brand-component-id="${id}" data-brand-component-version="${component.version}"`;
}

export function validateBrandComponentMarkup(html) {
  const errors = [];
  for (const match of String(html || "").matchAll(/data-brand-component-id="([^"]+)"(?:\s+data-brand-component-version="([^"]+)")?/g)) {
    const component = BRAND_COMPONENTS[match[1]];
    if (!component) errors.push(`unknown brand component id ${match[1]}`);
    else if (Number(match[2]) !== component.version) errors.push(`${match[1]} component version ${match[2] || "missing"} is not current (${component.version})`);
  }
  return errors;
}

export function validateBrandComponentEvidence(rows, {width = 1920, height = 1080, minimumContrast = 4.5} = {}) {
  if (!Array.isArray(rows)) return ["brand component pixel evidence must be an array"];
  const errors = [];
  for (const [index, row] of rows.entries()) {
    const component = BRAND_COMPONENTS[row?.id];
    if (!component) { errors.push(`brand component ${index} uses unknown id ${String(row?.id)}`); continue; }
    if (row.version !== component.version) errors.push(`${row.id} component version ${row.version} is not current (${component.version})`);
    if (!row.visible || !String(row.text || "").trim()) errors.push(`${row.id} component is not composited with visible text`);
    if (!Number.isFinite(Number(row.fontSizePx)) || Number(row.fontSizePx) < component.minFontPx) errors.push(`${row.id} component text is below ${component.minFontPx}px at 1080p`);
    if (!Number.isFinite(Number(row.contrastRatio)) || Number(row.contrastRatio) < minimumContrast) errors.push(`${row.id} component contrast is below ${minimumContrast}:1`);
    const box = row.box || {};
    const insetX = width * component.safeInsetFraction, insetY = height * component.safeInsetFraction;
    if (![box.left, box.top, box.right, box.bottom].every(Number.isFinite) || box.left < insetX || box.top < insetY || box.right > width - insetX || box.bottom > height - insetY) errors.push(`${row.id} component escapes its channel safe area`);
  }
  return errors;
}
