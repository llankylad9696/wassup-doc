export function isNonSpokenScriptLine(line) {
  return /^\s*(?:(?:[-*]\s*)?)(?:visual(?:\s+intent)?|on[ -]?screen)\s*:/i.test(line);
}

export function spokenScriptParagraphs(scriptText) {
  return String(scriptText || "").split(/\r?\n\s*\r?\n/).map(block => block.split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !/^#{1,6}\s/.test(line) && !/^title\s*:/i.test(line) && !isNonSpokenScriptLine(line))
    .join(" ")).filter(Boolean);
}

export const normalizeSpokenWhitespace = value => String(value || "").replace(/\s+/g, " ").trim();
