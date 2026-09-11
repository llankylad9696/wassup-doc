#!/usr/bin/env node
// PIXEL-LEVEL post-render visual QA (production overhaul 2026-07-10). Gate 2D (audit_layout.mjs)
// checks CSS-DECLARED colors — it assumes the background behind text is what the stylesheet
// says. That's blind to the actual composited result: a card sitting over a bright B-roll frame,
// a busted image render, or a wash gradient that didn't apply. This is the gap behind the EP021
// 14:36 failure — a genuinely illegible frame that shipped past a 10/10 structural-gate pass.
// Requires each chapter's render.mp4 to already exist — run AFTER render, before final concat.
// Usage: node build/tools/audit_visual.mjs <chaptersDir>
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("audit_visual.mjs");

let sharp;
try { sharp = (await import("sharp")).default; }
catch { console.error("sharp not available — run from project root with devDependencies installed"); process.exit(2); }

const __dir = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dir, "..", "..");
const argv = process.argv.slice(2);
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const chaptersDir = argv.find(a => !a.startsWith("--"));
if (!chaptersDir) { console.error("usage: audit_visual.mjs <chaptersDir>"); process.exit(2); }

let CONTRAST = { types: {} };
const contrastPath = path.join(ROOT, "build", "audit_contrast.json");
if (fs.existsSync(contrastPath)) CONTRAST = { ...CONTRAST, ...JSON.parse(fs.readFileSync(contrastPath, "utf8")) };

// PORTABILITY (2026-08-06): three things in this gate used to be this producer's conventions baked
// into gated tool code -- the render canvas size, the id patterns that identify chrome/media
// elements, and one card type's sampling rectangle. Any other channel whose gen.mjs names its
// background video "bgvideo" instead of "bg-video", or renders 4K or square, would have had every
// chapter FAIL on "UNKNOWN FULL-FRAME TYPE" (or be cropped wrongly) with no fix short of editing
// this file. All three are now optional, VALIDATED keys in build/audit_contrast.json -- the gate
// DATA file this tool already reads. Absent = the defaults below (this channel unchanged); present
// but malformed is a hard exit, never a silent fall-back to another channel's conventions.
const DEFAULT_FRAME = { width: 1920, height: 1080 };
const DEFAULT_CHROME_IDS = "^(bg-video|stinger|wash|grain|rail|railfill|railknob)$";
const DEFAULT_MEDIA_IDS = "^(brvid|tkobr\\d+_\\d+|sbmedia\\d+_\\d+|hookmedia_\\d+|closemedia_\\d+)";
const bad = (message) => { console.error(`audit_visual: build/audit_contrast.json ${message}`); process.exit(2); };
const positiveInt = (value, where, fallback) => {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) bad(`${where} must be a positive integer, got ${JSON.stringify(value)}`);
  return n;
};
const configuredRegex = (value, where, fallback) => {
  if (value === undefined) return new RegExp(fallback);
  if (typeof value !== "string" || !value.trim()) bad(`${where} must be a non-empty regular-expression source string`);
  try { return new RegExp(value); } catch (error) { bad(`${where} is not a valid regular expression (${error.message})`); }
};
const FRAME_W = positiveInt(CONTRAST.frame?.width, "frame.width", DEFAULT_FRAME.width);
const FRAME_H = positiveInt(CONTRAST.frame?.height, "frame.height", DEFAULT_FRAME.height);

function relLuminance(hex) {
  const n = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map(i => parseInt(n.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrastRatio(hex1, hex2) {
  const l1 = relLuminance(hex1), l2 = relLuminance(hex2);
  const [lighter, darker] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (lighter + 0.05) / (darker + 0.05);
}

// FULL-FRAME COVERAGE (2026-07-14 Codex-incident remediation, Fix 6): the old parser sampled
// ONLY card-host types with a CONTRAST entry — an unknown full-frame element type was silently
// SKIPPED, which is exactly the hole the fabricated storyboard plates sailed through. Now every
// full-frame timed element is enumerated; a type with no contrast entry and no known-chrome
// classification is a FAIL, not a skip.
const KNOWN_CHROME_IDS = configuredRegex(CONTRAST.knownChromeIds, "knownChromeIds", DEFAULT_CHROME_IDS);
const KNOWN_MEDIA_IDS = configuredRegex(CONTRAST.knownMediaIds, "knownMediaIds", DEFAULT_MEDIA_IDS);
function parseFullFrameUnknowns(html) {
  const unknowns = [];
  const elRe = /<(div|img|video)([^>]*class="[^"]*\bclip\b[^"]*"[^>]*data-start="[\d.]+"[^>]*)>/g;
  let m;
  while ((m = elRe.exec(html))) {
    const attrs = m[2];
    const styleM = attrs.match(/style="([^"]*)"/);
    const style = styleM ? styleM[1] : "";
    const fullFrame = (new RegExp(`width:\\s*(?:${FRAME_W}px|100%)`).test(style) && new RegExp(`height:\\s*(?:${FRAME_H}px|100%)`).test(style))
      || /inset:\s*0(?:px)?(?:\s|;|$)/.test(style);
    if (!fullFrame) continue;
    const id = (attrs.match(/id="([^"]+)"/) || [])[1] || "";
    if (KNOWN_CHROME_IDS.test(id) || KNOWN_MEDIA_IDS.test(id)) continue; // b-roll media & chrome are covered by layout/near-dupe gates
    const cls = (attrs.match(/class="([^"]+)"/) || [])[1] || "";
    const type = (cls.split(/\s+/).find(c => c !== "clip" && c !== "card-host") || id || "unknown").replace(/[\d_]+$/, "");
    if (!CONTRAST.types[type] && !/card-host/.test(cls)) unknowns.push({ id: id || cls, type });
  }
  return unknowns;
}

// Returns {cards, total, unmapped}: `cards` are the ones this gate can actually check, `total` is every
// card-host found, and `unmapped` names the types skipped for want of an audit_contrast.json entry.
// Reporting the skipped set is what makes a silently-empty run detectable (see the FAIL CLOSED note below).
function parseChapter(file) {
  const html = fs.readFileSync(file, "utf8");
  const cards = [];
  const unmapped = new Set();
  let total = 0;
  const hostRe = /<div class="card-host clip"[^>]*data-card-id="([^"]*)"[^>]*data-start="([\d.]+)"[^>]*data-duration="([\d.]+)"[^>]*style="([^"]*)"[^>]*>([\s\S]*?)(?=<div class="card-host|<audio|<\/div>\s*<script|$)/g;
  let m;
  while ((m = hostRe.exec(html))) {
    const style = m[4];
    const px = (k) => { const mm = style.match(new RegExp(`${k}:(-?[\\d.]+)px`)); return mm ? parseFloat(mm[1]) : 0; };
    const inner = m[5];
    const typeM = inner.match(/<div class="card(?: [\w-]+)?"[^>]*>\s*<div class="([a-z][\w-]*)/) ||
                  inner.match(/<div class="(?!card")([a-z][\w-]*)/);
    const type = typeM ? typeM[1] : m[1].replace(/[\d_]+$/, "");
    total++;
    if (!CONTRAST.types[type]) { unmapped.add(type); continue; } // no expected fg/bg for this type
    let rect = { l: px("left"), t: px("top"), w: px("width"), h: px("height") };
    // broll-caption's card-host is intentionally full-frame (1920x1080, so the B-roll <video>
    // underneath it can render) — the ACTUAL visible caption text sits in a small band at
    // bottom:150px via its own CSS, not tracked by this parser. Sampling the full-frame host
    // rect measures the whole B-roll frame's average brightness, not the caption text's real
    // position — override to the known real box instead of a geometrically meaningless result.
    // the gradient itself fades to fully transparent past 65% width (see gen.mjs .broll-caption) —
    // sampling out to the full 1800px width catches that see-through zone (raw bright B-roll, no
    // cream text there either) and skews the average light. Restrict to the solid-backing portion.
    // The override rectangle is per-type gate DATA (audit_contrast.json types.<type>.sampleRect),
    // not a constant: it mirrors one channel's CSS for that card type, so the next channel needs
    // its own numbers, not an edit here. A partially-specified rect is a hard exit -- a rect with a
    // missing side would silently sample a meaningless region and report a confident ratio.
    const sampleRect = CONTRAST.types[type]?.sampleRect;
    if (sampleRect !== undefined) {
      if (!sampleRect || typeof sampleRect !== "object" || ["l", "t", "w", "h"].some(k => !Number.isFinite(Number(sampleRect[k])))) bad(`types.${type}.sampleRect must be an object with finite numeric l, t, w and h`);
      rect = { l: Number(sampleRect.l), t: Number(sampleRect.t), w: Number(sampleRect.w), h: Number(sampleRect.h) };
    }
    if (rect.w < 50 || rect.h < 50) continue;
    cards.push({ id: m[1], type, start: parseFloat(m[2]), dur: parseFloat(m[3]), ...rect });
  }
  return { cards, total, unmapped: [...unmapped].sort() };
}

const chapters = fs.readdirSync(chaptersDir)
  .filter(d => fs.existsSync(path.join(chaptersDir, d, "index.html")) && fs.existsSync(path.join(chaptersDir, d, "render.mp4")))
  .map(d => ({ id: d, html: path.join(chaptersDir, d, "index.html"), mp4: path.join(chaptersDir, d, "render.mp4") }));
if (!chapters.length) { console.error(`no chapters with both index.html + render.mp4 under ${chaptersDir}`); process.exit(2); }

let anyFail = false;
const results = [];
for (const ch of chapters) {
  const { cards, total: totalCards, unmapped } = parseChapter(ch.html);
  const fails = [], warns = [];
  // unknown full-frame timed elements = FAIL (not skip) — skipping unknown types is the hole
  for (const u of parseFullFrameUnknowns(fs.readFileSync(ch.html, "utf8")))
    fails.push(`UNKNOWN FULL-FRAME TYPE "${u.type}" (id="${u.id}") — every full-frame timed element must be a classified, contrast-audited type; an unclassifiable one is the fabrication signature (2026-07-14). Add a CONTRAST entry for legitimate new card types.`);
  for (const c of cards) {
    const mid = c.start + c.dur / 2;
    const chapterDir = path.join(chaptersDir, ch.id);
    const framePath = path.join(chapterDir, `.qa-frame-${c.id}.png`);
    // c.id comes from the HTML's data-card-id attribute -- constrain the resulting temp-frame
    // path to the chapter directory so a crafted/malformed id (e.g. containing "..") cannot
    // write outside it.
    if (!(framePath === chapterDir || framePath.startsWith(chapterDir + path.sep))) {
      fails.push(`card id "${c.id}" produces a QA frame path outside ${ch.id} — refusing to write it`);
      continue;
    }
    try {
      execFileSync("ffmpeg", ["-y", "-ss", mid.toFixed(2), "-i", ch.mp4, "-frames:v", "1", framePath],
        { stdio: "pipe" });
      // Crop to a central inset of the card's rect (avoid edge/border pixels skewing the mean).
      // Clamp width/height (not just left/top) to the 1920x1080 render canvas -- a card near the
      // right/bottom edge otherwise produces a crop that extends past the frame and sharp.extract()
      // throws, turning a perfectly fine near-edge card into a spurious "could not sample" failure.
      const l = Math.max(0, c.l + c.w * 0.15), t = Math.max(0, c.t + c.h * 0.15);
      const w = Math.max(1, Math.min(Math.round(c.w * 0.7), FRAME_W - Math.round(l)));
      const h = Math.max(1, Math.min(Math.round(c.h * 0.7), FRAME_H - Math.round(t)));
      const { data, info } = await sharp(framePath).extract({ left: Math.round(l), top: Math.round(t), width: w, height: h })
        .greyscale().raw().toBuffer({ resolveWithObject: true });
      // BACKGROUND ESTIMATOR (2026-08-06): this used to take the MEAN of the crop, but the crop
      // necessarily contains the card's TEXT as well as its background, so the mean is a blend of
      // the two -- white text on a dark plate pulled the "background" luminance up and understated
      // the real contrast (false FAIL), dark text on a light plate pulled it down and overstated it
      // (false PASS, the more dangerous direction for a legibility gate). Text is a minority of the
      // pixels in a card's central inset, so the MEDIAN lands on actual background rather than on a
      // text/background average. Same threshold, same comparison -- only the measurement is fixed.
      const sorted = Uint8Array.from(data).sort(); // copy, then TypedArray numeric sort
      const medianLum = (sorted.length % 2
        ? sorted[(sorted.length - 1) / 2]
        : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) / 255; // 0=black, 1=white
      const bgHexFromLum = `#${Math.round(medianLum * 255).toString(16).padStart(2, "0").repeat(3)}`;
      const cc = CONTRAST.types[c.type];
      const ratio = contrastRatio(cc.fg, bgHexFromLum);
      const threshold = cc.threshold ?? 4.5;
      if (ratio < threshold) {
        const msg = `VISUAL CONTRAST ${c.id}(${c.type}) @${mid.toFixed(1)}s: actual rendered background luminance gives ~${ratio.toFixed(2)}:1 vs declared fg ${cc.fg} (< ${threshold}:1 floor) — the composited frame doesn't match what the CSS assumed (image/video/gradient underneath is lighter/darker than expected)`;
        // broll-caption's real on-screen box position varies by cue (a wide left-aligned banner vs
        // a narrower centered pill depending on caption length) — our fixed sampling rect can miss
        // it and average in raw B-roll instead. Manually spot-checked cases confirm the true caption
        // box is fine; treat as a warning until the sampler tracks the real per-cue box.
        fails.push(msg);
      }
    } catch (e) {
      fails.push(`could not sample ${c.id} @${mid.toFixed(1)}s: ${e.message.split("\n")[0]}`);
    } finally {
      if (fs.existsSync(framePath)) fs.unlinkSync(framePath);
    }
  }
  // FAIL CLOSED (2026-07-26). This gate previously reported PASS having sampled zero frames:
  // build/audit_contrast.json did not exist, so CONTRAST.types was {}, so the loop above skipped
  // every card via `if (!cc) continue`, so fails stayed empty. EP001's whole run recorded
  // "8/8 chapters pass visual QA ... sampled=0 frame(s)" while this gate -- the one written for the
  // EP021 illegible-frame incident -- checked nothing at all. A gate that cannot evaluate its input
  // must say so; silence that looks like success is worse than no gate.
  if (!Object.keys(CONTRAST.types || {}).length)
    fails.push(`no contrast map: build/audit_contrast.json is missing or has no types{} — this gate cannot evaluate anything (author it; build/audit_geometry.json lists the real card types)`);
  else if (totalCards && !cards.length)
    fails.push(`sampled 0 of ${totalCards} card(s): every card type present is absent from build/audit_contrast.json (${unmapped.join(", ")}) — add them rather than leaving them silently unchecked`);
  else if (unmapped.length)
    // FAIL CLOSED: a chapter can mix mapped and unmapped card types. Only failing when ALL types
    // are unmapped let a real unclassified/unaudited card type ship silently whenever at least one
    // OTHER type in the same chapter happened to have a contrast entry (sampled=N/total looked like
    // partial coverage, not a hole) — the same silent-skip class Fix 6 exists to close.
    fails.push(`${unmapped.length} card type(s) present but absent from build/audit_contrast.json (${unmapped.join(", ")}) — every card type must be contrast-audited, not just the ones that happen to have an entry`);
  const status = fails.length ? "FAIL" : "PASS";
  if (fails.length) anyFail = true;
  results.push({ chapter: ch.id, status, sampled: cards.length, cards: totalCards, unmapped, fails, warns });
}

for (const r of results) {
  // Report coverage, not just a count: "sampled=0 frame(s)" next to PASS is exactly how this gate
  // hid for weeks. Showing sampled/total plus the unchecked types makes a hollow pass self-evident.
  const unchecked = r.unmapped?.length ? `  unchecked types: ${r.unmapped.join(", ")}` : "";
  console.log(`\n${r.status}  ${r.chapter}  sampled=${r.sampled}/${r.cards} card(s)${unchecked}`);
  for (const f of r.fails) console.log(`   ✗ ${f}`);
  for (const w of r.warns) console.log(`   ! ${w}`);
}
console.log(`\n${results.filter(r => r.status === "PASS").length}/${results.length} chapters pass visual QA`);

// PASS STAMP (2026-07-13, pipeline-contract gap close): PRODUCTION_MASTER §2 step 10 marks
// this MANDATORY post-render/pre-concat, but nothing previously verified it actually ran before
// final_concat.sh concatenated chapters — same failure class as the handoff/slice/audit gaps
// closed earlier this pass. Write a stamp pipeline.contract.mjs's "visualqa" step can check.
const epMatch = path.resolve(chaptersDir).match(/\b(EP\d{3})\b/i) || path.resolve(chaptersDir).match(/\b(Ep\d{3})\b/);
// The pipeline contract binds every stamp to the canonical uppercase episode identity. A
// qualification/host runner may inherit a lowercase EPISODE_ID from an older launcher, so
// normalize the producer value here rather than emitting a stamp that the strict verifier rejects.
const episodeRaw = process.env.EPISODE_ID || (epMatch ? epMatch[1] : null);
const episode = episodeRaw ? String(episodeRaw).toUpperCase() : null;
// SEMANTIC FRAME QA COVERAGE (2026-07-14, Fix 5 — MANDATORY): the visualqa stamp may not say
// PASS unless every beat frame has been extracted, reviewed against its final.json intent, and
// recorded with a substantive verdict in build/semantic_qa_pass.json (zero FAILs). This is the
// proxy-resistant half of visual QA: pixels can be legible and still be the WRONG picture.
let semanticEvidence = null;
if (!anyFail && episode) {
  const r = (await import("node:child_process")).spawnSync(process.execPath,
    [path.join(ROOT, "build", "tools", "audit_semantic_frames.mjs"), episode.toUpperCase(), "--verify"],
    { stdio: "inherit", cwd: ROOT });
  if (r.status !== 0) {
    anyFail = true;
    console.error("✘ visual QA cannot PASS without complete semantic frame QA coverage (extract: node build/tools/audit_semantic_frames.mjs " + episode.toUpperCase() + "; then review each frame and write build/semantic_qa_pass.json).");
  } else {
    const passFile = path.join(ROOT, "build", "semantic_qa_pass.json");
    const sheetFile = path.join(ROOT, "build", "semantic_qa", episode.toUpperCase(), "review_sheet.json");
    semanticEvidence = { passFile:path.relative(ROOT,passFile), passSha256:sha256(passFile), reviewSheet:path.relative(ROOT,sheetFile), reviewSheetSha256:sha256(sheetFile) };
  }
}
if (episode) {
  const renderHashes = chapters.map(ch => ({ chapter:ch.id, file:path.relative(ROOT,ch.mp4), sha256:sha256(ch.mp4) }));
  fs.writeFileSync(
    path.join(ROOT, "build", "visual_qa_pass.json"),
    JSON.stringify({ schemaVersion:2, episode, status: anyFail ? "FAIL" : "PASS", at: new Date().toISOString(), semanticEvidence, renderHashes, results: results.map(r => ({ chapter: r.chapter, status: r.status })) }, null, 2)
  );
} else {
  console.error("⚠ could not resolve episode ID from chaptersDir — visual_qa_pass.json not stamped (pipeline-contract 'visualqa' check will fail closed).");
}
process.exit(anyFail ? 1 : 0);
