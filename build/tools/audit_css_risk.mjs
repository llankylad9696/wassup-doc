#!/usr/bin/env node
// CSS ANTI-PATTERN GATE (2026-07-13) — converts the Webber Ep007 post-mortem's manual "check
// for this pattern" instructions (SUITE_LESSONS.md 2026-07-10/11) into a real, automated,
// hard-fail gate. Scans rendered chapter HTML's inline styles for four specific patterns that
// caused real shipped overflow/occlusion defects a rect-based collision gate cannot see:
//   1. bottom-anchored content inside an overflow:visible host — tall content can render ABOVE
//      the box's own top edge into whatever sits above it.
//   2. fixed-width flex child with wrappable text but no min-width:0 — flex items default to
//      min-width:auto, so the browser refuses to shrink below content's intrinsic width and the
//      text overflows the declared width regardless.
//   3. a fixed-width, no-wrap text container (white-space:nowrap, no overflow-wrap) — long/
//      German compound words run straight past the box with nowhere to wrap.
//   4. any of the above found only heuristically — this is INLINE-STYLE static analysis, not a
//      full CSS cascade resolver, so it can miss cases handled by an external <style> rule or a
//      class the composition doesn't override. It catches the exact bug patterns already proven
//      to ship broken; it is not a substitute for visual review of anything genuinely novel.
// Usage: node build/tools/audit_css_risk.mjs <chaptersDir>
import fs from "node:fs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("audit_css_risk.mjs");
import path from "node:path";

const chaptersDir = process.argv[2];
if (!chaptersDir) { console.error("usage: audit_css_risk.mjs <chaptersDir>"); process.exit(2); }

function parseStyle(styleAttr) {
  const out = {};
  for (const decl of styleAttr.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    out[decl.slice(0, i).trim().toLowerCase()] = decl.slice(i + 1).trim().toLowerCase();
  }
  return out;
}

function checkChapter(file) {
  const html = fs.readFileSync(file, "utf8");
  const issues = [];
  // FAIL CLOSED on input this analyzer cannot read: the element scan below only understands
  // style="..." (double-quoted). A single-quoted style='...' attribute is equally valid HTML but
  // would be skipped in silence, so the chapter would report PASS on styles that were never
  // examined. Flag it as unanalyzable instead. Script bodies are excluded — GSAP setup code can
  // legitimately contain quoted markup fragments and is not rendered CSS.
  const markupOnly = html.replace(/<script[\s\S]*?<\/script>/gi, "");
  for (const m of markupOnly.matchAll(/<(\w+)[^>]*\bstyle='([^']*)'/g)) {
    issues.push(`<${m[1]}>: single-quoted inline style (style='${m[2].slice(0, 60)}') — this gate only parses double-quoted style attributes, so these declarations cannot be analyzed. Emit style="..." so the anti-pattern scan can actually read them.`);
  }
  // Every element with an inline style + an id or data-el, so findings are locatable.
  for (const m of html.matchAll(/<(\w+)([^>]*\bstyle="([^"]*)"[^>]*)>/g)) {
    const [, tag, attrs, styleAttr] = m;
    const idM = attrs.match(/\bid="([^"]*)"/) || attrs.match(/data-el="([^"]*)"/);
    const label = idM ? idM[1] : `<${tag}>`;
    const s = parseStyle(styleAttr);

    // 1. bottom-anchored inside overflow:visible with no height/max-height cap.
    // DeepSeek sweep fix (2026-08-05): s.bottom was truthy for the STRING "auto" too, which is not
    // an anchor at all (it's the CSS default/no-op) -- an element with bottom:auto was being flagged
    // as "bottom-anchored" when it isn't anchored to anything. Exclude the literal "auto" value.
    // "auto"/"none" are the CSS no-op values for height/max-height respectively -- an element
    // declaring height:auto or max-height:none is NOT actually capped, so those values must not
    // suppress the flag any more than bottom:auto counts as an anchor (same fix class as above).
    const hasHeightCap = s.height && s.height !== "auto";
    const hasMaxHeightCap = s["max-height"] && s["max-height"] !== "none";
    if (s.position === "absolute" && s.bottom && s.bottom !== "auto" && !s.top && (!s.overflow || s.overflow === "visible") && !hasMaxHeightCap && !hasHeightCap) {
      issues.push(`${label}: bottom-anchored (bottom:${s.bottom}) with no top/height/max-height cap and overflow not hidden — tall content can render above its own box into whatever sits above it (Webber Ep007 post-mortem)`);
    }
    // 2. fixed-width flex child, no min-width:0.
    // DeepSeek sweep fix (2026-08-05): the regex required a trailing space + basis after "0 0"
    // (e.g. "0 0 auto"), missing the equally-valid two-value shorthand "0 0" (meaning grow:0
    // shrink:0, basis defaults to auto) with no trailing content -- the same real overflow risk,
    // just a shorter shorthand. \b0\b anchors on the second "0" without requiring anything after it.
    // `width:auto` is the CSS no-op, not a fixed width — same "auto is not a value" fix class as
    // bottom:auto / height:auto above; without this both checks below false-FAIL a safe element.
    const hasFixedWidth = s.width && s.width !== "auto";
    if (s.flex && /^0\s+0\b/.test(s.flex) && hasFixedWidth && !s["min-width"]) {
      issues.push(`${label}: flex:${s.flex} with a fixed width but no min-width:0 — flex items default to min-width:auto, so long text WILL overflow the declared width regardless (Webber Ep007 post-mortem round 2)`);
    }
    // 3. fixed-width nowrap text box.
    if (s["white-space"] === "nowrap" && hasFixedWidth && !s["overflow-wrap"] && !s["text-overflow"]) {
      issues.push(`${label}: white-space:nowrap on a fixed-width box (width:${s.width}) with no overflow-wrap/text-overflow — a long unbreakable word/phrase runs straight past the box`);
    }
  }
  return issues;
}

const chapters = fs.readdirSync(chaptersDir)
  .filter(d => fs.existsSync(path.join(chaptersDir, d, "index.html")))
  .map(d => ({ id: d, file: path.join(chaptersDir, d, "index.html") }));
if (!chapters.length) { console.error(`no chapters with index.html under ${chaptersDir}`); process.exit(2); }

console.log("\n━━━ CSS ANTI-PATTERN RISK (inline-style static analysis) ━━━\n");
let anyFail = false;
for (const ch of chapters) {
  const issues = checkChapter(ch.file);
  console.log(`${issues.length ? "FAIL" : "PASS"}  ${ch.id}  ${issues.length ? `${issues.length} risk(s)` : "clean"}`);
  for (const i of issues) console.log(`   ✗ ${i}`);
  if (issues.length) anyFail = true;
}
console.log(`\nNote: inline-style heuristic only — does not resolve external <style> cascade. A finding here is a proven-dangerous pattern; a clean pass here is not a guarantee of zero overflow risk.`);
process.exit(anyFail ? 1 : 0);
