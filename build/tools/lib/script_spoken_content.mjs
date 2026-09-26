export function isNonSpokenScriptLine(line) {
  return /^\s*(?:(?:[-*]\s*)?)(?:visual(?:\s+intent)?|on[ -]?screen)\s*:/i.test(line);
}

export function parseSpokenScript(scriptText) {
  const paragraphs = [], headings = [];
  let pendingHeadings = [];
  for (const block of String(scriptText || "").split(/\r?\n\s*\r?\n/)) {
    const spokenLines = [], leadingHeadings = [], trailingHeadings = [];
    for (const rawLine of block.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^#{2,6}\s/.test(line)) {
        const heading = {title: line.replace(/^#{2,6}\s*/, "").trim(), paragraphIndex: null};
        headings.push(heading);
        (spokenLines.length ? trailingHeadings : leadingHeadings).push(heading);
        continue;
      }
      if (/^#{1,6}\s/.test(line) || /^title\s*:/i.test(line) || isNonSpokenScriptLine(line)) continue;
      spokenLines.push(line);
    }
    const paragraph = spokenLines.join(" ");
    if (!paragraph) {
      pendingHeadings = [...pendingHeadings, ...leadingHeadings, ...trailingHeadings];
      continue;
    }
    const paragraphIndex = paragraphs.length;
    paragraphs.push(paragraph);
    for (const heading of [...pendingHeadings, ...leadingHeadings]) heading.paragraphIndex = paragraphIndex;
    pendingHeadings = trailingHeadings;
  }
  return {paragraphs, headings};
}

export function spokenScriptParagraphs(scriptText) {
  return parseSpokenScript(scriptText).paragraphs;
}

export const normalizeSpokenWhitespace = value => String(value || "").replace(/\s+/g, " ").trim();
