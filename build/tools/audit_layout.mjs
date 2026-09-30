#!/usr/bin/env node
// Automated audit gates — PRODUCTION_MASTER.md §8. Run BEFORE rendering.
// Usage: npm run audit -- videos/EP018/chapters [--json]
// Mechanically proves the hard rules on the GENERATED chapter HTML:
//   collisions (space×time), face-zone width, coverage floors, SFX track overlaps,
//   asset existence. Exit non-zero on any FAIL.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {readJson} from "./lib/files.mjs";
import { resolveEpisodeMode, sliceBasename } from "./lib/episode_mode.mjs";
import { validateBrandComponentMarkup } from "../treatments/brand_components.mjs";
import {validateSourceCreditPlacement,sourceCreditCollisionErrors,renderedSourceCreditCoverageErrors} from "./lib/source_credit_layout.mjs";
verifyGateIntegrity("audit_layout.mjs");

const probeCache = new Map();
function mediaDur(file) {
  if (!probeCache.has(file)) {
    try {
      // quote spaced paths — shell:true on Windows splits them (EP018 Issue 8; Ep005: this
      // exact miss silently skipped the B-ROLL WINDOW gate and shipped frozen b-roll + a
      // tint overlay parked over the TH for 3 minutes)
      const arg = file;
      const v = parseFloat(execFileSync(FFPROBE_PATH,
        ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", arg],
        { shell: false, encoding: "utf8" }));
      probeCache.set(file, Number.isFinite(v) ? v : null);
    } catch { probeCache.set(file, null); }
  }
  return probeCache.get(file);
}

const dimCache = new Map();
function mediaDim(file) {
  if (!dimCache.has(file)) {
    try {
      const arg = file;
      const out = execFileSync(FFPROBE_PATH,
        ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=s=x:p=0", arg],
        { shell: false, encoding: "utf8" }).trim().split("\n")[0];
      const [w, h] = out.split("x").map(Number);
      dimCache.set(file, Number.isFinite(w) && Number.isFinite(h) ? { w, h } : null);
    } catch { dimCache.set(file, null); }
  }
  return dimCache.get(file);
}

const argv = process.argv.slice(2);
const chaptersDir = argv.find(a => !a.startsWith("--"));
const asJson = argv.includes("--json");
if (!chaptersDir) { console.error("usage: audit_layout.mjs <chaptersDir>"); process.exit(2); }
const ROOT = process.cwd();
const SLICE_BASENAME = sliceBasename(resolveEpisodeMode(ROOT).mode);
const FFPROBE_PATH = process.env.FFPROBE_PATH || path.join(ROOT, "node_modules", "ffprobe-static", "bin", "win32", process.arch === "ia32" ? "ia32" : "x64", "ffprobe.exe");
const FFMPEG_PATH = process.env.FFMPEG_PATH || path.join(ROOT, "node_modules", "ffmpeg-static", "ffmpeg.exe");
const generatedPolicyFile=path.join(ROOT,"build","config","generated_image_profile.json"),generatedManifestFile=path.join(ROOT,"assets","generated","generated_image_manifest.json");
const generatedPolicy=fs.existsSync(generatedPolicyFile)?readJson(generatedPolicyFile):null;
const generatedFiles=new Set(fs.existsSync(generatedManifestFile)?(readJson(generatedManifestFile).assets||[]).map(row=>path.resolve(ROOT,row.file||"")):[]);

// floors (PRODUCTION_MASTER §4) — DEFAULTS ONLY. Rules adapt per channel/niche/episode:
// build/audit_rules.json (channel-level) then videos/EpXXX/audit_rules.json (episode-level,
// resolved relative to the chapters dir) override any subset. The cue plan names the chosen
// numbers per §10a episode identity — adaptive, never silently loosened (a per-episode
// override is itself the written record).
// coverage/maxGap tightened 2026-07-10 (production overhaul): the default per-item visual is
// now a full-screen takeover (image+broll behind it) covering the ENTIRE item window, so a
// healthy chapter should clear well above the old 45% floor — raising it makes "TH is visible
// with nothing over it" the exception, not routine, per the less-TH/more-B-roll mandate.
// cardTypes floor lowered 6→2 (production overhaul 2026-07-10): the default itemTakeover is ONE
// card-host type carrying image+logo+name+stat/store+source internally (previously that was 5
// separate floating card types: numc/phero/statc/chip/srcc) — variety now lives INSIDE the
// takeover composition, not across the host count. A healthy item chapter is now ~99% coverage
// from just primaryBroll(pbr) + itemtko — denser and more premium than the old floating mix, so
// the old 6-type floor would fail it by construction, not because it's actually thin.
const FLOOR = { coverage: 0.60, maxGap: 15, takeovers: 1, cardTypes: 2,
  brollHoldMax: 8, illusHoldMax: 8, faceZone: true, thCeiling: 0.40 };
// VO-only (faceless documentary, no host footage at all) makes the face-zone gate moot by
// definition — seed it off, but a user-authored audit_rules.json below still wins if present.
if (resolveEpisodeMode(ROOT).mode === "vo-only") FLOOR.faceZone = false;
for (const rp of [path.join(ROOT, "build", "audit_rules.json"),
                  path.join(chaptersDir, "..", "audit_rules.json")]) {
  if (fs.existsSync(rp)) {
    const o = readJson(rp);
    Object.assign(FLOOR, o);
    console.log(`audit rules override: ${path.relative(ROOT, rp)} → ${JSON.stringify(o)}`);
  }
}
// Defaults describe THIS channel's talking-head framing. A channel whose host sits elsewhere in
// frame (or which uses a different caption size) overrides `faceRect` / `captionQuietZoneY` in
// the same audit_rules.json already merged into FLOOR above — hardcoding them meant every other
// channel would false-FAIL (or false-PASS) both gates with no way to correct it but editing this
// shared tool. A present-but-unusable override FAILS rather than silently reverting to default.
if (FLOOR.faceRect !== undefined && (typeof FLOOR.faceRect !== "object" || FLOOR.faceRect === null || !["x1", "x2", "topHalf", "maxW"].every(k => Number.isFinite(FLOOR.faceRect[k])))) {
  console.error(`audit_rules.json faceRect must supply finite x1/x2/topHalf/maxW; got ${JSON.stringify(FLOOR.faceRect)}`); process.exit(2);
}
if (FLOOR.captionQuietZoneY !== undefined && !Number.isFinite(FLOOR.captionQuietZoneY)) {
  console.error(`audit_rules.json captionQuietZoneY must be a number; got ${JSON.stringify(FLOOR.captionQuietZoneY)}`); process.exit(2);
}
const FACE = FLOOR.faceRect ?? { x1: 580, x2: 1340, topHalf: 540, maxW: 540 };
// CAPTION QUIET ZONE (production overhaul 2026-07-10, user directive): burned-in captions
// (.cc-bar, y:1016-1080, 64px) are near-continuously active through any item chapter (VO is
// essentially always talking) — a card technically clear of the 64px strip but sitting right
// above it still reads as visually crowded/competing with the caption. Floor is 150px from the
// bottom (matches Webber hyper's already-adjusted .hookstat precedent, kept uniform across the
// suite) — no card content (other than the caption itself) may render below y:930.
const CAPTION_QUIET_ZONE_Y = FLOOR.captionQuietZoneY ?? (1080 - 150); // = 930

// Optional per-project true-geometry map: build/audit_geometry.json
//   { "types":      { "numc": {"l":60,"t":80,"w":500,"h":330}, ... },
//     "idOverrides":{ "stat2_": {...} },              ← rect by card-id prefix (beats type)
//     "subElements":{ "phero": { "plate": "phero-plate" } },  ← sub-el audited separately,
//                     with its TRUE visibility window parsed from the GSAP timeline
//     "fullFrame":  ["full","title-bg", ...] }
// Card hosts are often generic containers (e.g. 900×1080 columns); the visual card geometry
// comes from the inner class CSS. This map supplies those true rects per type.
let GEO = { types: {}, fullFrame: [], subElements: {}, idOverrides: {} };
const geoPath = path.join(ROOT, "build", "audit_geometry.json");
if (fs.existsSync(geoPath)) GEO = { ...GEO, ...readJson(geoPath) };

// Gate 2D contrast config (production overhaul 2026-07-10) — fg/bg per card type for a real
// WCAG luminance-contrast check, replacing the old broll-tint-opacity proxy (which checks a CSS
// gradient stop, not what actually ends up behind the text). See build/audit_contrast.json.
let CONTRAST = { types: {} };
const contrastPath = path.join(ROOT, "build", "audit_contrast.json");
if (fs.existsSync(contrastPath)) CONTRAST = { ...CONTRAST, ...readJson(contrastPath) };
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

// project languages (Gate 2P: "null" is German for "zero" — only suspicious on en-only channels)
let SPELL_LANGS = [];
try { SPELL_LANGS = readJson(path.join(ROOT, "build", "spell_config.json")).langs || []; } catch {}

const rectsOverlap = (a, b) =>
  a.l < b.l + b.w && b.l < a.l + a.w && a.t < b.t + b.h && b.t < a.t + a.h;
const timesOverlap = (a, b) => a.start < b.start + b.dur - 0.02 && b.start < a.start + a.dur - 0.02;

function parseChapter(file) {
  const html = fs.readFileSync(file, "utf8");
  const cards = [], sfx = [], assets = [], creditVideos = [];
  // BUG FIX (2026-07-20): the exact literal `class="card-host clip"` never matched a real
  // storyboard-media card (gen.mjs emits `class="card-host clip storyboard-media"`, AND with
  // `id="${id}"` before `class=`), making every designed-scene/storyboard-media card
  // completely invisible to this scan -- not undercounted, absent. Rewritten with per-attribute
  // lookaheads so match is independent of attribute order and tolerates extra classes.
  const hostRe = /<div(?=[^>]*\bclass="card-host\b)(?=[^>]*\bdata-card-id="([^"]*)")(?=[^>]*\bdata-start="([\d.]+)")(?=[^>]*\bdata-duration="([\d.]+)")(?=[^>]*\bstyle="([^"]*)")[^>]*>([\s\S]*?)(?=<div(?=[^>]*\bclass="(?:card-host|cc-bar)\b)|<audio|<\/div>\s*<script|$)/g;
  let m;
  while ((m = hostRe.exec(html))) {
    const style = m[4];
    const px = (k) => { const mm = style.match(new RegExp(`${k}:(-?[\\d.]+)px`)); return mm ? parseFloat(mm[1]) : 0; };
    const inner = m[5];
    // type = first inner class that isn't the generic "card" wrapper
    const typeM = inner.match(/<div class="card(?: [\w-]+)?"[^>]*>\s*<div class="([a-z][\w-]*)/) ||
                  inner.match(/<div class="(?!card")([a-z][\w-]*)/);
    const type = typeM ? typeM[1] : m[1].replace(/[\d_]+$/, "");
    const hostRect = { l: px("left"), t: px("top"), w: px("width"), h: px("height") };
    const idOv = Object.keys(GEO.idOverrides).find(pre => m[1].startsWith(pre));
    const rect = (idOv && GEO.idOverrides[idOv]) || GEO.types[type] || hostRect;
    // plain visible text (tags stripped) for the TEXT OVERFLOW gate
    const plainText = inner.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ").trim();
    cards.push({ id: m[1], start: parseFloat(m[2]), dur: parseFloat(m[3]), ...rect, type,
      textLen: plainText.length, geoMapped: !!(idOv || GEO.types[type]),
      sourceCredit: /\bdata-layout-role="source-credit"/.test(m[0]),
      creditFor: (m[0].match(/\bdata-credit-for="([^"]+)"/) || [])[1] || null,
      creditPosition: (m[0].match(/\bdata-credit-position="([^"]+)"/) || [])[1] || null,
      text: plainText,
      // gen.mjs stamps data-designed-scene="true" only on emitDesignedCardSegment's own host
      // div -- the one reliable, content-based signal that this is a genuine multi-element
      // designed card, not a plain single image/video beat sharing the same id-prefix shape.
      designedScene: /\bdata-designed-scene="true"/.test(m[0]) });
  }
  const videoRe = /<video\b([^>]*)>/g;
  while ((m = videoRe.exec(html))) {
    const attrs = m[1];
    const get = key => (attrs.match(new RegExp(`\\b${key}="([^"]*)"`)) || [])[1] || null;
    const creditRequired = /\bdata-credit-required="true"/.test(attrs);
    const src = String(get("src") || "").replaceAll("\\", "/");
    const knownThirdPartyPath = /^assets\/(?:history|archive|stock|openmedia|credited_excerpts|sot)\//i.test(src);
    if (!creditRequired && !knownThirdPartyPath) continue;
    creditVideos.push({id:get("id"),creditFor:get("data-credit-for") || get("id"),creditRequired,start:Number(get("data-start")),dur:Number(get("data-duration")),muted:/\smuted(?:\s|$)/.test(attrs),sourceAudioPolicy:get("data-credit-audio-policy")});
  }
  const audRe = /<audio[^>]*src="([^"]+)"[^>]*data-start="([\d.]+)"[^>]*data-duration="([\d.]+)"[^>]*data-track-index="(\d+)"/g;
  while ((m = audRe.exec(html))) sfx.push({ src: m[1], start: parseFloat(m[2]), dur: parseFloat(m[3]), track: +m[4] });
  // b-roll videos: exempt from collision (background layer) but they DO cover the frame.
  // tkobr* = itemTakeover's per-item multi-clip chain (correction pass 2026-07-11, gen.mjs
  // buildBrollChain) — video segments AND still image (illus) segments, id pattern
  // "tkobr<itemN>_<segIndex>" so the per-item B-ROLL FLOOR gate below can group by item.
  const brolls = [];
  const brRe = /<video([^>]*id="(?:brvid|tkobr\d+_\d+|sbmedia\d+_\d+|hookmedia_\d+|closemedia_\d+)[^"]*"[^>]*)>/g;
  while ((m = brRe.exec(html))) {
    const attrs = m[1];
    const g = (k) => { const mm = attrs.match(new RegExp(`${k}="([^"]+)"`)); return mm ? mm[1] : null; };
    brolls.push({ id: g("id"), start: parseFloat(g("data-start") || "0"), dur: parseFloat(g("data-duration") || "0"),
      src: g("src"), hasLoop: /\sloop[\s>]/.test(`<video${attrs}>`) });
  }
  const brImgRe = /<div id="((?:tkobr\d+_\d+|sbmedia\d+_\d+|hookmedia_\d+|closemedia_\d+))"[^>]*data-start="([\d.]+)"[^>]*data-duration="([\d.]+)"[^>]*(?:background-image|background:)/g;
  while ((m = brImgRe.exec(html))) brolls.push({ id: m[1], start: parseFloat(m[2]), dur: parseFloat(m[3]) });
  // BUG FIX (2026-07-20): brImgRe requires an inline background-image/background: property in
  // the SAME div tag -- true for emitStillShowcase's bg/fg divs, but emitDesignedCard's wrapper
  // (id="sbmedia9_0" etc) carries no inline background at all, its visual content lives in
  // nested children. brImgRe silently never matched those, undercounting every item's
  // designed-scene b-roll segments down to 0s. `cards` (built above from the already-fixed
  // hostRe, which correctly captures every card-host div regardless of attribute order or
  // background styling) is the authoritative source; supplement brolls from it directly rather
  // than maintaining a second, narrower, staleness-prone id+background regex.
  // The trailing `(?:s\d+)?` covers gen.mjs's designed-scene hold splitter (2026-07-20): a beat
  // whose hold exceeds 12s renders as multiple sub-cards ("sbmedia9_0", "sbmedia9_0s1", "…s2"…)
  // sharing one beatId -- without it only each beat's first sub-segment counted, silently
  // dropping the rest of the split content from sbCov.
  const brIdPattern = /^(?:tkobr\d+_\d+|sbmedia\d+_\d+|hookmedia_\d+|closemedia_\d+)(?:s\d+)?$/;
  for (const c of cards) if (brIdPattern.test(c.id) && !brolls.some((b) => b.id === c.id)) brolls.push({ id: c.id, start: c.start, dur: c.dur, designedScene: c.designedScene });
  const assetRe = /(?:src|href)="((?:assets|fonts|vendor)\/[^"]+)"|url\('?((?:\.\.\/)*(?:assets|fonts)\/[^')]+)'?\)/g;
  while ((m = assetRe.exec(html))) assets.push(m[1] || m[2]);
  // Sub-element decomposition: a card like phero keeps its host window for the image zone,
  // while its plate sub-element gets its TRUE visibility window parsed from the generated
  // GSAP timeline (fade-in → fade-out opacity events), audited as a separate pseudo-card.
  const tlEvents = {}; // composite key: cardId plus sub-element name -> [{t, visible}]
  const tlRe = /tl\.(?:fromTo|to)\('\.card\[data-card-id="([^"]+)"\] \[data-el="([^"]+)"\]',(.+?),([\d.]+)\);/g;
  while ((m = tlRe.exec(html))) {
    const ops = [...m[3].matchAll(/opacity:([\d.]+)/g)];
    if (!ops.length) continue;
    const finalOpacity = parseFloat(ops[ops.length - 1][1]);
    (tlEvents[m[1] + "::" + m[2]] ||= []).push({ t: parseFloat(m[4]), visible: finalOpacity > 0 });
  }
  const pseudo = [];
  for (const c of cards) {
    const subs = GEO.subElements[c.type];
    if (!subs) continue;
    for (const [el, subType] of Object.entries(subs)) {
      const ev = (tlEvents[c.id + "::" + el] || []).sort((a, b) => a.t - b.t);
      const rect = GEO.types[subType];
      if (!rect) continue;
      let openT = null;
      const windows = [];
      for (const e of ev) {
        if (e.visible && openT === null) openT = e.t;
        else if (!e.visible && openT !== null) { windows.push([openT, e.t]); openT = null; }
      }
      if (openT !== null) windows.push([openT, c.start + c.dur]);
      if (!windows.length) windows.push([c.start, c.start + c.dur]); // no timeline info → host window
      windows.forEach(([s, e], i) =>
        pseudo.push({ id: `${c.id}.${el}${i ? "#" + i : ""}`, type: subType, start: s, dur: e - s, ...rect, geoMapped: true }));
    }
  }
  cards.push(...pseudo);
  const durM = html.match(/data-duration="([\d.]+)"[^>]*data-track-index="1"/) ||
    html.match(/id="bg-video"[^>]*data-duration="([\d.]+)"/) ||
    // documentary format (no talking head): the VO <audio> on track 0 anchors the chapter
    html.match(/<audio[^>]*data-duration="([\d.]+)"[^>]*data-track-index="0"/) ||
    html.match(/<audio[^>]*data-track-index="0"[^>]*data-duration="([\d.]+)"/);
  // durAnchored: chapter duration proven by the track-1 slice (or the track-0 VO in
  // documentary format), not inferred from card ends — an unanchored duration makes every
  // timing gate vacuous (Gate 2Q fails on it).
  return { cards, sfx, assets, brolls, creditVideos, brandErrors: validateBrandComponentMarkup(html), durAnchored: !!durM,
    chapterDur: durM ? parseFloat(durM[1]) : Math.max(0, ...cards.map(c => c.start + c.dur)) };
}

const isFullFrame = (c) => (c.w >= 1900 && c.h >= 1000) || GEO.fullFrame.includes(c.type);
const isChrome = (c) => /rail|bug|grain|tint|cc-bar|cc_/i.test(c.id) || /rail|bug|grain|tint|cc-bar/i.test(c.type);

const chapters = fs.readdirSync(chaptersDir)
  .filter(d => fs.existsSync(path.join(chaptersDir, d, "index.html")))
  .map(d => ({ id: d, file: path.join(chaptersDir, d, "index.html") }));
if (!chapters.length) { console.error(`no chapters with index.html under ${chaptersDir}`); process.exit(2); }

const results = [];
let anyFail = false;
const excerptPolicy = readJson(path.join(ROOT,"build","config","credited_excerpt_policy.json"));
const creditStyle = excerptPolicy?.creditOverlay;
if (!creditStyle || !Number.isFinite(creditStyle.titleSafeInsetPx) || !Number.isFinite(creditStyle.bottomSafeInsetPx)) throw new Error("credited_excerpt_policy.json is missing source-credit safe margins");
for (const ch of chapters) {
  const { cards, sfx, assets, brolls, creditVideos, brandErrors, chapterDur, durAnchored } = parseChapter(ch.file);
  const fails = [], warns = [];
  for (const error of brandErrors) fails.push(`BRAND COMPONENT ${error}`);
  for (const credit of cards.filter(row=>row.sourceCredit)) for (const error of validateSourceCreditPlacement(credit,{titleSafeInsetPx:creditStyle.titleSafeInsetPx,bottomSafeInsetPx:creditStyle.bottomSafeInsetPx,captionQuietZoneY:CAPTION_QUIET_ZONE_Y})) fails.push(`SOURCE CREDIT ${credit.id}: ${error}`);
  for (const error of renderedSourceCreditCoverageErrors(creditVideos,cards)) fails.push(`SOURCE CREDIT ${error}`);
  const overlay = cards.filter(c => !isChrome(c));
  const normal = overlay.filter(c => !isFullFrame(c));

  // 1. collisions among non-full-frame cards
  for (let i = 0; i < normal.length; i++) for (let j = i + 1; j < normal.length; j++) {
    const a = normal[i], b = normal[j];
    if (!a.sourceCredit && !b.sourceCredit && timesOverlap(a, b) && rectsOverlap(a, b))
      fails.push(`COLLISION ${a.id}(${a.type}) × ${b.id}(${b.type}) @${Math.max(a.start, b.start).toFixed(1)}s`);
  }
  for (const error of sourceCreditCollisionErrors(normal)) fails.push(`SOURCE CREDIT COLLISION ${error}; move the colliding callout outside the protected lower-left label area`);
  // full-frame overlapping a normal card = HARD FAIL (takeover must own the frame cleanly).
  // chip* is exempt (three-phase pattern 2026-07-12): the corner chip is DESIGNED to sit over
  // full-frame b-roll during the release phase — it's a badge, not a competing card.
  for (const f of overlay.filter(isFullFrame)) for (const n of normal.filter(n => !/^chip\d+$/.test(n.id)))
    if (timesOverlap(f, n)) fails.push(`TAKEOVER OVERLAP ${f.id} overlaps ${n.id} in time � end the card before the takeover starts or delay the takeover until the card exits`);

  // 2. face zone (skippable for documentary/no-host formats via audit_rules faceZone:false)
  // — ANY overlay card that intersects the talking-head face rect is a FAIL,
  // regardless of width (Ep005: a 220px patient portrait parked dead-center on the TH face
  // passed because the old rule only caught cards wider than FACE.maxW)
  for (const c of FLOOR.faceZone ? normal : [])
    if (c.t < FACE.topHalf && c.l < FACE.x2 && c.l + c.w > FACE.x1)
      fails.push(`FACE-ZONE ${c.id}(${c.type}) rect x:${c.l}-${c.l + c.w} y:${c.t}- enters face zone x:${FACE.x1}-${FACE.x2} top-half — move it out of the TH face area`);

  // 2a2. CAPTION QUIET ZONE (production overhaul 2026-07-10): burned-in captions are near-
  // continuously active in any item chapter — a card sitting in the 150px band above them
  // reads as visually crowded even without literal pixel overlap. FAIL on any NON-full-frame
  // card whose bottom edge sits at or below y:930 (150px floor) — full-frame takeovers
  // legitimately span the whole 1920x1080 host; their internal sub-element spacing is what
  // gen.mjs's CSS controls (verified by moving the real bottom: px values, not this gate).
  for (const c of normal)
    if (c.t + c.h > CAPTION_QUIET_ZONE_Y)
      fails.push(`CAPTION QUIET ZONE ${c.id}(${c.type}) rect bottom y:${c.t + c.h} enters the caption quiet zone (y>${CAPTION_QUIET_ZONE_Y}, 150px floor) — move it up, it will read as crowding the burned-in captions even without literal overlap`);

  // 2b. TEXT OVERFLOW — each card type has a max visible-char budget (audit_geometry
  // "textCaps") sized from its CSS box. Text past the budget wraps beyond the card
  // background (Ep005: "Pulsdruck & Arterienwand-Risiko" spilled out of its card).
  if (GEO.textCaps) for (const c of overlay) {
    const cap = GEO.textCaps[c.type];
    if (cap && c.textLen > cap)
      fails.push(`TEXT OVERFLOW ${c.id}(${c.type}) ${c.textLen} chars > cap ${cap} — shorten copy or use a larger card type`);
  }

  // 3. coverage / gaps / takeovers / variety
  const iv = [...overlay, ...brolls].map(c => [c.start, Math.min(c.start + c.dur, chapterDur)]).sort((x, y) => x[0] - y[0]);
  let covered = 0, gapMax = 0, cursor = 0;
  for (const [s, e] of iv) {
    if (s > cursor) gapMax = Math.max(gapMax, s - cursor);
    covered += Math.max(0, e - Math.max(s, cursor));
    cursor = Math.max(cursor, e);
  }
  gapMax = Math.max(gapMax, chapterDur - cursor);
  const coverage = chapterDur ? covered / chapterDur : 0;
  const takeovers = overlay.filter(isFullFrame).length;
  // Storyboard media are full-frame visual elements even though they are not
  // card-host overlays. Count their explicit visual role in variety checks.
  const types = new Set([
    ...overlay.map(c => c.type),
    ...brolls.filter(b => /^(?:sbmedia|hookmedia|closemedia)/.test(b.id || "")).map(() => "storyboard-media")
  ]);
  if (coverage < FLOOR.coverage) fails.push(`COVERAGE ${(coverage * 100).toFixed(0)}% < ${FLOOR.coverage * 100}% — talking-head is bare (no overlay/B-roll) too much of the runtime; add takeovers/B-roll (less-TH mandate, PRODUCTION_MASTER §4)`);
  const thOnly = 1 - coverage;
  if (thOnly > FLOOR.thCeiling) fails.push(`TH-DOMINANT ${(thOnly * 100).toFixed(0)}% bare talking-head > ${FLOOR.thCeiling * 100}% ceiling — this chapter leans on TH instead of B-roll/takeovers`);

  // 3b. ITEM B-ROLL FLOOR (correction pass 2026-07-11, post-EP021 review): the chapter-level
  // COVERAGE gate above is satisfied by the full-frame itemtko card alone — a static takeover
  // with zero motion behind it still reads as 100% "covered". That's exactly how EP021 shipped
  // 50-75s of dead motion per item and no gate caught it. This checks B-ROLL SPECIFICALLY,
  // per item window, using the tkobr* chain (gen.mjs buildBrollChain) — not just any overlay.
  // Three-phase update (2026-07-12): the ITEM WINDOW is now [takeover start, chip end] — the
  // takeover card itself is only phase A (≤8s); the tkobr chain runs in phase B AFTER it. The
  // floor is measured over the full window minus phase A (the card legitimately owns phase A)
  // and minus the TH tail allowance (phase C is designed talking-head).
  const itemCards = overlay.filter(c => /^tko\d+$/.test(c.id));
  for (const it of itemCards) {
    const n = it.id.replace("tko", "");
    const chip = overlay.find(c => c.id === `chip${n}`);
    const storySegments = brolls.filter(c => c.id.startsWith(`sbmedia${n}_`));
    const winStart = it.start;
    const winEnd = Math.max(chip ? chip.start + chip.dur : 0, ...storySegments.map(c => c.start + c.dur), it.start + it.dur);
    const phaseBEnd = winEnd, phaseBStart = it.start + it.dur; // after the card exits
    const phaseBLen = Math.max(0, phaseBEnd - phaseBStart);
    // NOTE: brCov intentionally stays scoped to the legacy tkobr{n}_* chain only. Items
    // authored through the current storyboard architecture use sbmedia{n}_* ids instead, and
    // those are already fully represented in sbCov below (storySegments covers every
    // sbmedia{n}_* entry, video or designed, via the brolls-population fix above) --
    // widening brCov to also match sbmedia{n}_* would double-count the same real <video>
    // entries in both brCov and sbCov, since scheduled = brCov + sbCov sums them.
    const brCov = brolls
      .filter(b => b.id && new RegExp(`^tkobr${n}_\\d+$`).test(b.id))
      .reduce((sum, b) => sum + Math.max(0, Math.min(b.start + b.dur, winEnd) - Math.max(b.start, winStart)), 0);
    // phase C (TH tail) allowance: up to 25% of phase B may be designed talking-head
    const sbCov = storySegments
      .reduce((sum, c) => sum + Math.max(0, Math.min(c.start + c.dur, winEnd) - Math.max(c.start, phaseBStart)), 0);
    const scheduled = brCov + sbCov;
    const need = phaseBLen > 2 ? phaseBLen * 0.70 : 0;
    const frac = phaseBLen > 0 ? brCov / phaseBLen : 1;
    // Literal footage remains a single proof insert; any long visual coverage
    // must be generated from unique locked-storyboard panels, never repeated media.
    if (brCov > 8.1)
      fails.push(`ITEM B-ROLL CAP ${it.id} uses ${brCov.toFixed(1)}s of literal footage (>8s) â€” split into distinct sources; never loop a clip.`);
    if (phaseBLen > 2 && sbCov < Math.min(phaseBLen * 0.55, 48))
      fails.push(`ITEM STORYBOARD OUTPUT ${it.id} has only ${sbCov.toFixed(1)}s of designed locked-storyboard segments â€” compile success alone is not timeline use.`);
    if (phaseBLen > 2 && scheduled < need)
      fails.push(`ITEM B-ROLL FLOOR ${it.id} motion b-roll covers only ${(frac * 100).toFixed(0)}% of its ${phaseBLen.toFixed(1)}s release window (phase B) — chain more clips via it.stock[] in build/data.mjs (PRODUCTION_MASTER §0c.3)`);
  }
  if (gapMax > FLOOR.maxGap) fails.push(`BARE GAP ${gapMax.toFixed(1)}s > ${FLOOR.maxGap}s`);
  else if (gapMax > 15) warns.push(`bare gap ${gapMax.toFixed(1)}s (>15s soft ceiling)`);
  if (takeovers < FLOOR.takeovers) fails.push(`TAKEOVERS ${takeovers} < ${FLOOR.takeovers}`);
  if (types.size < FLOOR.cardTypes) fails.push(`CARD VARIETY ${types.size} < ${FLOOR.cardTypes} (${[...types].join(",")}) — storyboard ≥6 distinct card types (PRODUCTION_MASTER §4)`);

  // 3b. NO-LOOP RETENTION HARD RULE (PRODUCTION_MASTER §4): b-roll must never loop or
  // freeze on screen — a repeating clip reads as cheap and kills retention/AVD, worst of
  // all in the hook. FAIL on a `loop` attribute AND on any b-roll window longer than its
  // source clip.
  const chapterDirForBroll = path.dirname(ch.file);
  // Designed-scene segments (sbmedia/hookmedia) are multi-beat storyboard output, not a single
  // literal clip parked on screen -- they're governed by their own dedicated 35s/14s cap
  // (GATE 2S FULL-FRAME HOLD below, scoped over `cards`/`overlay`). The 8s HOLD CAP below exists
  // for literal video b-roll (a single clip looping/frozen too long); applying it to designed
  // segments too would double-regulate the same content under the wrong doctrine.
  //
  // BUG FIX (2026-07-20): this used to be an id-SHAPE test (`/^sbmedia\d+_\d+.../`). gen.mjs's
  // buildStoryboardSchedule assigns that identical id shape to a genuine multi-element designed
  // card AND to a plain single image/video beat that merely reuses the same naming convention --
  // the id shape cannot tell them apart, so a plain video beat with an sbmedia-shaped id was
  // silently exempted from the 8s cap too and landed uncapped (it's a <video> element, not a
  // card-host, so GATE 2S's looser 35s/14s cap never saw it either). Fixed at the source: gen.mjs
  // now stamps data-designed-scene="true" only on emitDesignedCardSegment's own host div, and
  // that marker (threaded onto each `brolls` entry above) is what this now checks -- a real
  // content signal, not an inferred one.
  const isDesignedSegment = (b) => b.designedScene === true;
  for (const b of brolls) {
    if (b.hasLoop) fails.push(`B-ROLL LOOP ATTR (${b.src || "?"}) — looping footage is a retention hard-fail`);
    // GATE 2O: HOLD CAP (PRODUCTION_MASTER §4, adaptive via audit_rules.json) — a single
    // clip parked too long reads as cheap and bleeds AVD; long VO windows use ≥2 clips.
    if (!isDesignedSegment(b) && b.dur > FLOOR.brollHoldMax + 0.5)
      fails.push(`B-ROLL HOLD ${b.dur.toFixed(1)}s > ${FLOOR.brollHoldMax}s cap (${path.basename(b.src || "?")}) — split the window across ≥2 different clips (§4)`);
    if (b.src) {
      const rel = b.src.replace(/^(\.\.\/)+/, "");
      const f = [ROOT, chapterDirForBroll, chaptersDir, path.dirname(chaptersDir)]
        .map(base => path.join(base, rel)).find(p => fs.existsSync(p));
      if (f) {
        const d = mediaDur(f);
        // NO SILENT DEGRADATION: an unprobeable b-roll means the gate can't run — that is
        // itself a FAIL, not a skip (Ep005: silent skip shipped a frozen-b-roll episode)
        if (d == null)
          fails.push(`B-ROLL UNPROBEABLE ${path.basename(rel)} — ffprobe failed; gate cannot verify window vs clip length`);
        else if (b.dur > d + 0.25)
          fails.push(`B-ROLL WINDOW ${b.dur.toFixed(1)}s > clip ${d.toFixed(1)}s (${path.basename(rel)}) — would loop/freeze; trim window or source a longer clip`);
      }
    }
  }
  // B-ROLL PRESENCE (PRODUCTION_MASTER §3.2): ≥1 real b-roll clip per chapter with content.
  // Short chapters (<30s) exempt — cold-open title cards don't require b-roll.
  const hasDesignedStoryboard = brolls.some(c => isDesignedSegment(c));
  if (chapterDur >= 30 && normal.length > 0 && !hasDesignedStoryboard) {
    if (brolls.length === 0)
      fails.push(`B-ROLL ABSENT: ${normal.length} overlay cards but no b-roll clip — run "npm run stock" and wire ≥1 clip into data.mjs (PRODUCTION_MASTER §3.2)`);
    else {
      const missingFile = brolls.filter(b => {
        if (/^(?:sbmedia|hookmedia|closemedia)/.test(b.id || "")) return false;
        if (!b.src) return true;
        const rel = b.src.replace(/^(\.\.\/)+/, "");
        return ![ROOT, chapterDirForBroll, chaptersDir, path.dirname(chaptersDir)]
          .some(base => fs.existsSync(path.join(base, rel)));
      });
      if (missingFile.length === brolls.length)
        fails.push(`B-ROLL ABSENT: all ${brolls.length} b-roll src file(s) missing from disk — fetch clips with "npm run stock" (PRODUCTION_MASTER §3.2)`);
    }
  }

  // 4. SFX same-track overlaps + files exist
  const byTrack = {};
  for (const s of sfx) (byTrack[s.track] ||= []).push(s);
  for (const [track, list] of Object.entries(byTrack)) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i++)
      if (list[i].start < list[i - 1].start + list[i - 1].dur - 0.01)
        fails.push(`SFX TRACK ${track} overlap @${list[i].start.toFixed(2)}s (${path.basename(list[i - 1].src)} × ${path.basename(list[i].src)})`);
  }
  // cross-track SFX clash (EP018 debug log, Issue 3): two stings landing within 0.15s of
  // each other — even on different tracks — smear into one unclean hit. Stagger ≥0.15s.
  // Only SFX lanes (track >= 10): voice/bgm tracks are continuous audio, not stings.
  // Threshold raised 0.15→0.35 (overhaul 2026-07-12): EP021 shipped audible pileups that the
  // 0.15s floor let through — 0.35s is the minimum clean separation for these sting lengths.
  // gen.mjs's SFX scheduler enforces the same constant; this gate re-proves it on the HTML.
  const allSfx = sfx.filter(s => s.track >= 10).sort((a, b) => a.start - b.start);
  for (let i = 1; i < allSfx.length; i++)
    if (allSfx[i].start - allSfx[i - 1].start < 0.35)
      fails.push(`SFX CLASH @${allSfx[i].start.toFixed(2)}s: ${path.basename(allSfx[i - 1].src)} + ${path.basename(allSfx[i].src)} start <0.35s apart — gen's SFX scheduler should have spaced/dropped these`);
  // 5. FONT GATE — first choice is MANDATORY (master §14): every font family used in the
  // chapter must have a declared @font-face whose src file EXISTS. A missing face or file
  // means Chrome silently substitutes a system font — that silent fallback is a HARD FAIL.
  const chapterDir = path.dirname(ch.file);
  const html = fs.readFileSync(ch.file, "utf8");
  const GENERIC = new Set(["ui-sans-serif", "system-ui", "sans-serif", "serif", "monospace",
    "ui-monospace", "cursive", "fantasy", "ui-serif", "ui-rounded"]);
  const resolveAsset = (rel) => [ROOT, chapterDir, chaptersDir, path.dirname(chaptersDir)]
    .map(b => path.join(b, rel.replace(/^(\.\.\/)+/, ""))).find(p => fs.existsSync(p));
  const faces = new Map(); // family -> [{src, ok}]
  for (const fm of html.matchAll(/@font-face\{[^}]*font-family:\s*'([^']+)'[^}]*src:url\('([^']+)'\)[^}]*\}/g)) {
    const ok = !!resolveAsset(fm[2]) || /^https?:/.test(fm[2]);
    (faces.get(fm[1]) || faces.set(fm[1], []).get(fm[1])).push({ src: fm[2], ok });
    if (!ok) fails.push(`FONT FILE MISSING: '${fm[1]}' → ${fm[2]} — would silently fall back to a system font`);
  }
  const used = new Set();
  for (const um of html.matchAll(/font-family:\s*'([^']+)'/g)) used.add(um[1]);
  for (const fam of used)
    if (!GENERIC.has(fam) && !faces.has(fam))
      fails.push(`FONT UNDECLARED: '${fam}' used with no @font-face — would silently fall back to a system font`);

  for (const a of new Set([...assets, ...sfx.map(s => s.src)])) {
    const rel = a.replace(/^(\.\.\/)+/, "");
    if (![ROOT, chapterDir, chaptersDir, path.dirname(chaptersDir)]
        .some(base => fs.existsSync(path.join(base, rel))))
      fails.push(`MISSING ASSET ${a}`);
  }

  // GATE 2J: slice duration — the per-chapter slice (input-video.mp4, or input-audio.mp3 for a
  // VO-only episode with no host footage) must be within ±3s of chapter duration. If >30s over,
  // the slice step was skipped and the full unsliced source is being used → hard fail.
  const inputVid = path.join(chapterDirForBroll, SLICE_BASENAME);
  if (!fs.existsSync(inputVid)) {
    fails.push(`SLICE MISSING: ${SLICE_BASENAME} not found in ${ch.id} — run npm run slice first`);
  } else {
    const ivDur = mediaDur(inputVid);
    if (ivDur == null) {
      fails.push(`SLICE UNPROBEABLE: ${ch.id}/${SLICE_BASENAME} — ffprobe failed`);
    } else if (ivDur > chapterDur + 30) {
      fails.push(`SLICE MISSING: ${ch.id}/${SLICE_BASENAME} is ${ivDur.toFixed(0)}s but chapter is ${chapterDur.toFixed(0)}s — full unsliced source in place; run npm run slice`);
    } else if (Math.abs(ivDur - chapterDur) > 3) {
      warns.push(`SLICE DRIFT: ${ch.id}/${SLICE_BASENAME} is ${ivDur.toFixed(1)}s vs expected ${chapterDur.toFixed(1)}s`);
    }
  }

  // GATE 2K: cutout PNGs referenced in HTML must be RGBA (not rgb24)
  const seenCutouts = new Set();
  for (const cm of html.matchAll(/src="(?:\.\.\/)+assets\/cutouts\/([^"]+\.png)"/g)) {
    const fname = cm[1];
    if (seenCutouts.has(fname)) continue;
    seenCutouts.add(fname);
    const cutoutPath = path.join(ROOT, "assets", "cutouts", fname);
    if (!fs.existsSync(cutoutPath)) { fails.push(`CUTOUT MISSING: assets/cutouts/${fname}`); continue; }
    try {
      const pf = execFileSync(FFPROBE_PATH, ["-v","error","-show_entries","stream=pix_fmt","-of","csv=p=0", cutoutPath],
        { shell: false, windowsHide: true, encoding: "utf8" }).trim();
      if (pf && pf !== "rgba") fails.push(`CUTOUT NO ALPHA: ${fname} is ${pf} — run: npx hyperframes remove-background assets/cutouts/${fname}`);
      else {
        // GATE 2K (strengthened, production overhaul 2026-07-10): pix_fmt=rgba only proves the
        // FORMAT supports transparency, not that chroma_key.mjs actually keyed anything out — a
        // failed key (e.g. a similar-toned background like baking-soda's white box) can produce a
        // fully-opaque RGBA image that still passes the format check and silently ships. Cross-
        // check via ffmpeg's signalstats: a real cutout must have a meaningful % of transparent
        // pixels (background removed), not just a valid alpha channel.
        const stats = execFileSync(process.env.FFMPEG_PATH || "ffmpeg", ["-v","error","-i", cutoutPath,
          "-vf", "alphaextract,signalstats,metadata=print", "-f", "null", "-"],
          { shell: false, windowsHide: true, encoding: "utf8" });
        const avgM = stats.match(/lavfi\.signalstats\.YAVG=([\d.]+)/);
        const avg = avgM ? parseFloat(avgM[1]) : null; // alpha-as-luma: 0=fully transparent, 255=fully opaque
        if (avg == null) warns.push(`CUTOUT ALPHA UNPROBEABLE: ${fname}`);
        else if (avg > 250) fails.push(`CUTOUT NOT KEYED: ${fname} alpha avg ${avg.toFixed(1)}/255 — background was not removed (chroma_key.mjs likely failed silently); re-run chroma_key.mjs with an adjusted key color/threshold`);
      }
    } catch { warns.push(`CUTOUT UNPROBEABLE: ${fname}`); }
  }

  // GATE 2M: stale prior-episode narrative strings in rendered HTML. The default list is this
  // channel's own known-stale phrases; another channel/niche supplies its own via
  // `staleStrings` in audit_rules.json (same override path as FLOOR above). Baking one
  // episode's topic words into shared tool code both false-FAILs unrelated episodes that
  // legitimately use those words and catches nothing at all for every other topic.
  const FORBIDDEN_STRINGS = FLOOR.staleStrings ?? ["3,000 year-old honey","30 year storage","honey egypt","year-old honey found","honey found still edible","beans can"];
  if (!Array.isArray(FORBIDDEN_STRINGS) || FORBIDDEN_STRINGS.some(s => typeof s !== "string")) {
    console.error(`audit_rules.json staleStrings must be an array of strings; got ${JSON.stringify(FLOOR.staleStrings)}`); process.exit(2);
  }
  const htmlLow = html.toLowerCase();
  for (const s of FORBIDDEN_STRINGS)
    if (htmlLow.includes(s.toLowerCase()))
      fails.push(`STALE CONTENT: "${s}" found in ${ch.id} — hardcoded prior-episode content; gen.mjs must be data-driven`);

  // GATE 2A: phero cards must end ≥0.4s before next phero starts (prevents bleed at item transitions)
  const pheroCards = cards.filter(c => /^ph\d/.test(c.id) && !c.id.includes(".")).sort((a, b) => a.start - b.start);
  for (let i = 0; i < pheroCards.length - 1; i++) {
    const cur = pheroCards[i], nxt = pheroCards[i + 1];
    const gap = nxt.start - (cur.start + cur.dur);
    if (gap < 0.4) fails.push(`PHERO BLEED: ${cur.id} ends ${(cur.start+cur.dur).toFixed(2)}s, next ${nxt.id} starts ${nxt.start.toFixed(2)}s (gap ${gap.toFixed(2)}s < 0.4s floor)`);
  }

  // GATE 2B: .broll-tint gradient opacity must be ≥0.55 on all stops
  const styleBlock = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] || "";
  const btRule = styleBlock.match(/\.broll-tint\{[^}]+\}/);
  if (btRule) {
    for (const am of btRule[0].matchAll(/rgba\([^)]+,\s*([\d.]+)\s*\)/g)) {
      const opacity = parseFloat(am[1]);
      if (opacity < 0.40) fails.push(`BROLL TINT CRITICAL: opacity ${opacity} < 0.40 floor — text unreadable over footage`);
      else if (opacity < 0.55) warns.push(`BROLL TINT LOW: opacity ${opacity} below 0.55 floor`);
    }
  }

  // GATE 2D: ON-SCREEN TEXT CONTRAST (production overhaul 2026-07-10) — real WCAG luminance
  // contrast between a card type's declared text/background colors (build/audit_contrast.json),
  // not a proxy like tint opacity. Catches readability failures that structural gates miss
  // (Ep021 lesson: a 10/10-PASS episode still had an unreadable card at 14:36).
  for (const c of overlay) {
    const cc = CONTRAST.types[c.type];
    if (!cc) continue; // unmapped type — not yet configured, doesn't block (see audit_contrast.json)
    const ratio = contrastRatio(cc.fg, cc.bg);
    const threshold = cc.threshold ?? 4.5;
    if (ratio < threshold)
      fails.push(`TEXT CONTRAST ${c.id}(${c.type}) ratio ${ratio.toFixed(2)}:1 < ${threshold}:1 floor (fg ${cc.fg} / bg ${cc.bg}) — raise contrast or move off this background`);
  }

  // GATE 2N: AI ILLUSTRATIVE FULL-FRAME B-ROLL (assets/illus/, PRODUCTION_MASTER §7 tier 5b)
  // Full-frame AI illustration plates: must be real 16:9 ≥1080p files, carry the brand tint,
  // and move (Ken Burns scale tween) — a static raw AI image on screen is a FAIL.
  const illusHostRe = /<div class="[^"]*\bcard-host\b[^"]*\bclip\b[^"]*"([^>]*)data-card-id="([^"]*)"([^>]*)>([\s\S]*?)(?=<div class="[^"]*\bcard-host\b|<audio|<\/div>\s*<script|$)/g;
  let ihm;
  const seenIllusFiles = new Set();
  while ((ihm = illusHostRe.exec(html))) {
    const [, attrsBefore, hostId, attrsAfter, inner] = ihm;
    const attrs = `${attrsBefore} ${attrsAfter}`;
    const rels = [...inner.matchAll(/(?:src=["']|url\(["']?)((?:\.\.\/)*assets\/(?:illus|generated)\/[^"')]+)/g)]
      .map(m => m[1].replace(/^(\.\.\/)+/, ""));
    if (!rels.length) continue;
    for (const rel of new Set(rels)) {
      const f = [ROOT, chapterDirForBroll, chaptersDir, path.dirname(chaptersDir)]
        .map(b => path.join(b, rel)).find(p => fs.existsSync(p));
      if (!f) { fails.push(`ILLUS MISSING ${rel} (${hostId})`); continue; }
      if (!seenIllusFiles.has(f)) {
        seenIllusFiles.add(f);
        const dim = mediaDim(f);
        if (!dim) fails.push(`ILLUS UNPROBEABLE ${path.basename(rel)} — gate cannot verify resolution`);
        else {
          const generated=generatedFiles.has(path.resolve(f)),minW=generated?Number(generatedPolicy?.minimumLandscapeWidth||1600):1920,minH=generated?Number(generatedPolicy?.minimumLandscapeHeight||900):1080;
          if (dim.w < minW || dim.h < minH)
            fails.push(`ILLUS RES ${path.basename(rel)} ${dim.w}x${dim.h} < ${minW}x${minH} — replace with a clear artifact-free production asset (§7b)`);
          if (Math.abs(dim.w / dim.h - 16 / 9) > 0.02)
            fails.push(`ILLUS ASPECT ${path.basename(rel)} ${dim.w}x${dim.h} not 16:9 — full-frame illustrative b-roll must be 16:9 (§7 tier 5b)`);
        }
      }
    }
    if (!/broll-tint/.test(inner))
      fails.push(`ILLUS TINT MISSING ${hostId} — .broll-tint brand layer is mandatory over full-frame imagery (§7 tier 5b)`);
    const safeHostId = hostId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const kbRe = new RegExp(`tl\\.(?:fromTo|to)\\('[^']*data-card-id="${safeHostId}"[^']*'[^;]*scale:`);
    const treatment = (attrs.match(/data-motion-treatment="([^"]+)"/) || [])[1] || "";
    const declaredMotionRe = new RegExp(`tl\\.(?:fromTo|to)\\('#${safeHostId}_(?:bg|fg|card\\d+)'[^;]*(?:scale:|x:|y:|rotation:)`);
    if (!kbRe.test(html) && !(treatment && declaredMotionRe.test(html)))
      fails.push(`ILLUS STATIC ${hostId} — locked still treatment "${treatment || "missing"}" has no substantive scale/drift/rotation tween (§10)`);
    const hostDur = Number((attrs.match(/data-duration="([0-9.]+)"/) || [])[1]);
    if (Number.isFinite(hostDur) && hostDur > FLOOR.illusHoldMax + 0.5)
      fails.push(`ILLUS HOLD ${hostId} ${hostDur.toFixed(1)}s > ${FLOOR.illusHoldMax}s cap — split the window across ≥2 different images (§4)`);
  }

  // GATE 2O (illus half): hold cap also applies to illustrative plates (adaptive)
  for (const c of cards.filter(c => c.id.startsWith("aibr")))
    if (c.dur > FLOOR.illusHoldMax + 0.5)
      fails.push(`ILLUS HOLD ${c.id} ${c.dur.toFixed(1)}s > ${FLOOR.illusHoldMax}s cap — split the window across ≥2 different images (§4)`);

  // GATE 2P: PLACEHOLDER / VARIABLE LEAKS — unreplaced template variables or JS artifacts
  // reaching the screen. Raw mustaches anywhere in the doc are never legitimate.
  const mustache = html.match(/\{\{[^}]{0,80}\}\}/);
  if (mustache) fails.push(`PLACEHOLDER ${mustache[0]} — unreplaced template variable`);
  const visibleText = html.replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ");
  for (const [pat, label] of [
    [/\$\{[^}]{0,80}\}/, "unreplaced template literal"],
    [/\bundefined\b/, "JS undefined leaked to screen"],
    [/\bNaN\b/, "NaN leaked to screen"],
    [/\[object Object\]/, "object serialization leaked to screen"],
    [/\[EST\]/, "estimated-timing marker leaked to screen"],
  ]) {
    const mm = visibleText.match(pat);
    if (mm) fails.push(`PLACEHOLDER LEAK "${mm[0]}" (${label})`);
  }
  // "null" is the German word for "zero" — only suspicious on en-only channels, and soft.
  if (SPELL_LANGS.length === 1 && SPELL_LANGS[0] === "en" && /\bnull\b/.test(visibleText))
    warns.push(`bare "null" visible on screen — possible JS null leak (en-only channel)`);

  // GATE 2Q: TEMPORAL INTEGRITY — every timed element must fit inside the proven chapter
  // window; an unanchored chapter duration makes all timing gates vacuous and is itself a FAIL.
  if (!durAnchored)
    fails.push(`CHAPTER DURATION UNRESOLVED — no track-1 <video data-duration>; timing gates cannot anchor`);
  const timed = [
    ...cards.map(c => ({ id: `${c.id}(${c.type})`, start: c.start, dur: c.dur, kind: "card" })),
    ...brolls.map(b => ({ id: `broll(${path.basename(b.src || "?")})`, start: b.start, dur: b.dur, kind: "broll" })),
    ...sfx.map(s => ({ id: `sfx(${path.basename(s.src)})`, start: s.start, dur: s.dur, kind: "sfx" })),
  ];
  for (const x of timed) {
    if (x.start < -0.001) fails.push(`NEGATIVE START ${x.id} @${x.start}s`);
    if (!(x.dur > 0)) fails.push(`NON-POSITIVE DURATION ${x.id} (${x.dur})`);
    if (durAnchored && x.start + x.dur > chapterDur + (x.kind === "sfx" ? 0.5 : 0.05))
      fails.push(`OVERRUN ${x.id} ends ${(x.start + x.dur).toFixed(2)}s > chapter ${chapterDur.toFixed(2)}s`);
  }
  // Chapter-edge clearance: the renderer uses a hard cut and schedules no automatic wash,
  // transition, or boundary hit. Keep the margins clear so authored overlays/SFX do not stack
  // against the cut or narration edge.
  for (const c of overlay.filter(c => !isFullFrame(c))) {
    if (c.start > 0 && c.start < 0.4)
      fails.push(`CHAPTER-EDGE KEEP-OUT: ${c.id} starts ${c.start.toFixed(2)}s — inside head margin (<0.4s)`);
    if (durAnchored && c.start + c.dur > chapterDur - 0.4 && c.start + c.dur <= chapterDur + 0.05)
      fails.push(`CHAPTER-EDGE KEEP-OUT: ${c.id} runs into the tail margin (last 0.4s of chapter)`);
  }
  // Keep the first/last 0.95s clear of SFX. No boundary hits are injected by the renderer.
  if (durAnchored) for (const s of allSfx) {
    if (s.start < 0.95 || s.start > chapterDur - 0.95)
      fails.push(`SFX CHAPTER-EDGE KEEP-OUT: ${path.basename(s.src)} @${s.start.toFixed(2)}s inside quiet margin`);
  }
  // GATE 2S: TAKEOVER RELEASE (overhaul 2026-07-12, cap tightened 2026-07-20) — no full-frame
  // takeover card may hold longer than 5s; the item window must release to clean b-roll/TH
  // (three-phase pattern). Item takeovers: hard 5s cap, down from the old 8s -- TwelveLabs
  // Pegasus analysis of all 5 reference channels (build/analysis/TWELVELABS_COMPETITOR_ANALYSIS.md)
  // found every observed item/section takeover runs 1.5-5s, clustering 2-3s; production/
  // BRAND_SYSTEM.md's competitor contract documents this as a hard 2-5s ceiling gen.mjs's own
  // holdA now targets. Other full-frame content cards (title/prom/recap wall…) carry internal
  // animation beats and get a looser 14s ceiling — beyond that even an animated full-frame card
  // reads as inert (same retention doctrine).
  for (const c of overlay.filter(isFullFrame)) {
    if (/^(pbr|aibr|brvid)/.test(c.id)) continue;
    if (/^tko\d+$/.test(c.id) && c.dur > 5.5)
      fails.push(`GATE 2S TAKEOVER HOLD: ${c.id} full-frame for ${c.dur.toFixed(1)}s (>5s) — must release to overlay-free b-roll`);
    // Floor half of production/BRAND_SYSTEM.md's documented 2-5s item-takeover range -- only the
    // ceiling was previously checked, so an item authored with a very short hold (e.g. a future
    // episode's it.hold below ~1.5s) would pass silently despite falling under the competitor-
    // observed floor. 1.8s (not a strict 2.0s) leaves a small render-quantization margin.
    else if (/^tko\d+$/.test(c.id) && c.dur < 1.8)
      fails.push(`GATE 2S TAKEOVER HOLD: ${c.id} full-frame for only ${c.dur.toFixed(1)}s (<2s) — below the documented item-takeover floor`);
    else if (!/^tko\d+$/.test(c.id) && c.dur > 35)
      fails.push(`GATE 2S FULL-FRAME HOLD: ${c.id} full-frame for ${c.dur.toFixed(1)}s (>35s) — split the beat or release to b-roll`);
    else if (!/^tko\d+$/.test(c.id) && c.dur > 14)
      warns.push(`${c.id} full-frame for ${c.dur.toFixed(1)}s (>14s) — fine only if internally animated in sequenced beats (summary/recap walls); static content this long is a retention leak`);
  }

  // SAFE-MARGIN CHECK (2026-07-21, new): frame.md's spacing.safeHorizontal/safeVertical
  // (192px/108px, the 10% competitor margin convention -- see production/BRAND_SYSTEM.md and
  // frame.md's own provenance comment) was a design token honored only by hand in gen.mjs's
  // literal CSS values, with nothing checking a card's actual rendered rect against it -- a
  // future author placing a card at e.g. left:100px would pass every existing gate silently.
  // Scoped to non-full-bleed cards with real text content (isFullFrame/isEdgeToEdge exemptions
  // mirror GATE 2S and the existing collision-check exemptions: full-width lower-third bars like
  // .srcc/.disc and pure-image treatment cards with no captured text are intentionally exempt --
  // this only covers the same outer card-host rects every other gate here can see, not nested
  // inner text elements the parser doesn't capture as separate cards). WARN, not FAIL: this is a
  // heuristic over already-diverse card geometry, not an exhaustively-verified hard constraint.
  const isEdgeToEdge = (c) => c.w >= 1900 || c.h >= 1000;
  const SAFE_H = 192, SAFE_V = 108, TOL = 5;
  for (const c of overlay) {
    if (isFullFrame(c) || isEdgeToEdge(c) || !c.textLen) continue;
    const violations = [];
    if (c.l < SAFE_H - TOL) violations.push(`left ${c.l.toFixed(0)}px < ${SAFE_H}px`);
    if (c.t < SAFE_V - TOL) violations.push(`top ${c.t.toFixed(0)}px < ${SAFE_V}px`);
    if (1920 - (c.l + c.w) < SAFE_H - TOL) violations.push(`right ${(1920 - c.l - c.w).toFixed(0)}px < ${SAFE_H}px`);
    if (1080 - (c.t + c.h) < SAFE_V - TOL) violations.push(`bottom ${(1080 - c.t - c.h).toFixed(0)}px < ${SAFE_V}px`);
    if (violations.length) warns.push(`SAFE MARGIN: ${c.id} (${c.type}) — ${violations.join(", ")} (frame.md spacing.safeHorizontal/safeVertical)`);
  }

  const status = fails.length ? "FAIL" : "PASS";
  if (fails.length) anyFail = true;
  results.push({ chapter: ch.id, status, chapterDur, coverage: +(coverage * 100).toFixed(1), gapMax: +gapMax.toFixed(1), takeovers, cardTypes: types.size, cards: overlay.length, sfx: sfx.length, fails, warns });
}

if (asJson) console.log(JSON.stringify(results, null, 2));
else for (const r of results) {
  console.log(`\n${r.status}  ${r.chapter}  dur=${r.chapterDur}s cover=${r.coverage}% gapMax=${r.gapMax}s takeovers=${r.takeovers} types=${r.cardTypes} cards=${r.cards} sfx=${r.sfx}`);
  for (const f of r.fails) console.log(`   ✗ ${f}`);
  for (const w of r.warns) console.log(`   ! ${w}`);
}
console.log(`\n${results.filter(r => r.status === "PASS").length}/${results.length} chapters pass`);

// GATE 2C: ASSET UTILIZATION (production overhaul 2026-07-10, PRODUCTION_MASTER §8) — every
// image/stock/logo asset the storyboard (build/data.mjs) DECLARES as needed for this episode
// must actually land in the generated timeline, or the planning/fetch stage did work that was
// never used. Aggregate every asset reference across all chapters, then diff against data.mjs's
// declared ITEMS[]/SPECIAL asset fields. A hard fail is a hard fail, same severity as PROVENANCE.
{
  const allAssetRefs = new Set();
  for (const ch of chapters) {
    const html = fs.readFileSync(ch.file, "utf8");
    for (const m of html.matchAll(/(?:src|href)="((?:\.\.\/)*(?:assets)\/[^"]+)"|url\('?((?:\.\.\/)*assets\/[^')]+)'?\)/g))
      allAssetRefs.add(path.basename((m[1] || m[2]).replace(/^(\.\.\/)+/, "")));
  }
  try {
    const dataPath = path.join(ROOT, "build", "data.mjs");
    if (fs.existsSync(dataPath)) {
      const mod = await import(`file://${dataPath.replace(/\\/g, "/")}?t=${Date.now()}`);
      const { ITEMS = [], SPECIAL = {}, CASES = [] } = mod;
      const planned = []; // { field, file }
      for (const it of ITEMS) {
        if (it.img) planned.push({ field: `ITEMS[${it.n}].img`, file: it.img });
        // it.stock may be a single filename (legacy) or an array (multi-clip b-roll chain,
        // correction pass 2026-07-11) — every entry planned+fetched must be placed.
        if (it.stock) for (const f of (Array.isArray(it.stock) ? it.stock : [it.stock]))
          planned.push({ field: `ITEMS[${it.n}].stock`, file: f });
        if (it.story) planned.push({ field: `ITEMS[${it.n}].story`, file: it.story });
        if (it.logo) planned.push({ field: `ITEMS[${it.n}].logo`, file: it.logo });
      }
      // 2026-07-13 fix (Webber Ep007 post-mortem, SUITE_LESSONS.md 2026-07-10): CASES[].portrait
      // was never checked by Gate 2C — 2 approved NanoBananaPro patient portraits shipped
      // completely unused because this field simply wasn't in the diff. Generic across all 3
      // projects: no-ops harmlessly where a data.mjs has no CASES array (e.g. TQP).
      for (const c of CASES)
        if (c.portrait) planned.push({ field: `CASES[${c.id ?? "?"}].portrait`, file: c.portrait });
      for (const pb of (SPECIAL.primaryBroll || []))
        if (pb.stock) planned.push({ field: "SPECIAL.primaryBroll", file: pb.stock });
      for (const il of (SPECIAL.illustrations || []))
        if (il.file) planned.push({ field: "SPECIAL.illustrations", file: il.file });
      const unused = planned.filter(p => !allAssetRefs.has(path.basename(p.file)));
      // STALE-EPISODE-DATA EXEMPTION (2026-07-13, user-directed, all projects): assets/illus
      // and assets/cutouts/logos are PERSISTENT libraries by design (§13 — never cleared
      // between episodes, reuse-first doctrine). The orphan checks below were written and
      // tested against an empty library (SUITE_LESSONS.md 2026-07-10: "Confirmed zero logos
      // currently on disk... no immediate block") and never re-verified once a library actually
      // accumulated assets across multiple episodes — the first real multi-episode run (EP021,
      // 2026-07-13) hard-failed on 30+ logos legitimately left over from EP018/EP020 (Jif, Land
      // O'Lakes, McCormick, Domino, Bigelow, Birdseye...) that this episode's storyboard simply
      // has no use for. A shared library is NOT supposed to be 100%-utilized by every single
      // episode — that would defeat the entire point of "check own libraries first, never
      // re-fetch." The orphan check's real job is catching a FRESH fetch THIS episode that
      // never got wired in — not auditing the whole historical library against one episode's
      // needs. Fix: any file older than this episode's OWN storyboard lock predates this
      // episode's work and is exempt; only files fetched/generated AFTER the lock (i.e. by this
      // episode's own asset-fetch pass) are held to the "must be wired in" standard.
      let episodeLockTime = 0;
      try {
        const lockP = path.join(ROOT, "build", "storyboard_lock.json");
        if (fs.existsSync(lockP)) episodeLockTime = new Date(readJson(lockP).lockedAt).getTime() || 0;
      } catch {}
      const fetchedThisEpisode = (dir, f) => {
        if (!episodeLockTime) return true; // no lock found — fail loud via the STORYBOARD provenance gate elsewhere, don't silently exempt everything here
        try { return fs.statSync(path.join(dir, f)).mtimeMs > episodeLockTime; } catch { return true; }
      };
      // Illustrative-asset diff (closes the EP021 gap): assets/illus/* on disk with NO
      // SPECIAL.illustrations entry at all is the same failure mode as "fetched but unused" —
      // the file exists (nano-generated, delivered) but the storyboard never asked gen.mjs to
      // place it, so it can't even show up in allAssetRefs. Catch that here, not just the
      // planned-vs-placed diff above (which only sees assets already declared in data.mjs).
      const illusDir = path.join(ROOT, "assets", "illus");
      const orphanedIllus = [];
      if (fs.existsSync(illusDir)) {
        // an illus file counts as "declared" via SPECIAL.illustrations OR by being folded into
        // an item's own it.stock[] chain (both are valid placement paths — see gen.mjs buildBrollChain)
        const declared = new Set((SPECIAL.illustrations || []).map(il => il.file));
        for (const p of planned) declared.add(path.basename(p.file));
        for (const f of fs.readdirSync(illusDir))
          if (/\.(png|jpe?g)$/i.test(f) && !declared.has(f) && fetchedThisEpisode(illusDir, f)) orphanedIllus.push(f);
      }
      // Same "orphaned" pattern for fetched logos (SUITE_LESSONS.md 2026-07-10 Webber Ep007
      // post-mortem): fetch_logos.mjs has fetched + alpha-verified real brand logos every
      // episode, across the whole suite, but NONE of the 3 projects' citstrip/citation card
      // types has ever had an <img> slot to actually display one — meaning every fetched logo
      // was invisible to the OLD Gate 2C (never even reached `it.logo` in data.mjs to be
      // "planned") and every future episode will keep fetching logos nobody sees. This FAILS by
      // design until a real decision is made: either wire a logo-image slot into gen.mjs, or
      // stop calling fetch_logos.mjs. Surfacing it beats leaving it silently invisible forever.
      const logosDir = path.join(ROOT, "assets", "cutouts", "logos");
      const orphanedLogos = [];
      const unverifiedLogos = [];
      if (fs.existsSync(logosDir)) {
        const declared = new Set(planned.map(p => path.basename(p.file)));
        for (const f of fs.readdirSync(logosDir))
          if (/\.png$/i.test(f) && !declared.has(f) && !allAssetRefs.has(f) && fetchedThisEpisode(logosDir, f)) orphanedLogos.push(f);
        // VERIFIED-BEFORE-USE (2026-07-13): a logo actually wired into a composition must have
        // been visually confirmed as the right brand (fetch_logos.mjs --mark-verified) — the
        // "visually verify every logo" rule used to be a printed reminder only.
        const logoManPath = path.join(logosDir, "logo_manifest.json");
        if (fs.existsSync(logoManPath)) {
          try {
            const logoMan = readJson(logoManPath);
            for (const p of planned.filter(p => p.field.includes(".logo"))) {
              const usedFile = path.basename(p.file);
              if (allAssetRefs.has(usedFile)) {
                const entry = logoMan.find(m => m.file === usedFile);
                if (entry && !entry.verified) unverifiedLogos.push(usedFile);
              }
            }
          } catch {}
        }
      }
      // FULL-FRAME OVER B-ROLL (2026-07-13, new gate — real EP021 defect, not a checker false
      // positive): host()'s z-index comes from a monotonic nextZ() counter, not a fixed
      // per-type value, so ANY SPECIAL full-frame card (title, hookStat, ch0Stat, ch0Src,
      // promises, summary, disclaimer, prescription, poll2, sectionCards) whose time window
      // overlaps a SPECIAL.primaryBroll entry unavoidably stacks ABOVE that b-roll's hardcoded
      // z:7/8 layer for the entire overlap — silently burying "no tint on b-roll, pure footage"
      // b-roll (and its lower-third caption, if any) behind an opaque card. This produced a real
      // (not sampling-blind) WCAG contrast FAIL on ch0's honey b-roll caption in EP021: the
      // title card held 12s instead of its mandated ~3s cold-open (§3.8) and buried the caption
      // for its entire visible run. Root cause was a TIMING bug, but the STRUCTURAL risk (any
      // full-frame card able to bury any b-roll window without warning) is general — this gate
      // makes the overlap itself a hard fail so the next instance is caught before a render,
      // not discovered via an opaque contrast-ratio number three gates later.
      const FULLFRAME_KEYS = ["title", "hookStat", "ch0Stat", "ch0Src", "promises", "summary", "disclaimer", "prescription", "poll2"];
      const fullFrameWindows = [];
      for (const key of FULLFRAME_KEYS) {
        const s = SPECIAL[key];
        if (s && typeof s.start === "number") {
          const e = typeof s.end === "number" ? s.end : s.start + (s.dur ?? 0);
          if (e > s.start) fullFrameWindows.push({ key, start: s.start, end: e });
        }
      }
      for (const sc of (SPECIAL.sectionCards || []))
        if (typeof sc.start === "number" && typeof sc.end === "number") fullFrameWindows.push({ key: "sectionCards", start: sc.start, end: sc.end });
      const brollOverlaps = [];
      for (const pb of (SPECIAL.primaryBroll || [])) {
        if (typeof pb.start !== "number" || typeof pb.end !== "number") continue;
        for (const fw of fullFrameWindows) {
          if (pb.start < fw.end && fw.start < pb.end)
            brollOverlaps.push(`SPECIAL.${fw.key} [${fw.start}-${fw.end}] overlaps SPECIAL.primaryBroll [${pb.start}-${pb.end}]${pb.caption ? ` (caption: "${pb.caption.slice(0, 40)}...")` : ""} — the full-frame card will silently bury the b-roll for the overlap window`);
        }
      }

      if (unused.length || orphanedIllus.length || orphanedLogos.length || unverifiedLogos.length || brollOverlaps.length) {
        anyFail = true;
        console.log(`\nFAIL  ASSET UTILIZATION (Gate 2C)`);
        for (const o of brollOverlaps)
          console.log(`   ✗ FULL-FRAME OVER B-ROLL: ${o}`);
        for (const u of unused)
          console.log(`   ✗ FETCHED BUT UNUSED: ${u.field} = ${u.file} — never referenced in any generated chapter HTML (PRODUCTION_MASTER §8: planned+fetched assets must be placed, no exceptions)`);
        for (const f of orphanedIllus)
          console.log(`   ✗ ILLUSTRATIVE ASSET NOT WIRED: assets/illus/${f} exists on disk but has no SPECIAL.illustrations entry in build/data.mjs — generated (nano) but never placed`);
        for (const f of orphanedLogos)
          console.log(`   ✗ LOGO NOT WIRED: assets/cutouts/logos/${f} exists on disk but is never referenced (it.logo or raw HTML) in any chapter — either wire a logo-image slot into gen.mjs or stop fetching it`);
        for (const f of unverifiedLogos)
          // Remediation is manual by design: no tool writes this flag. fetch_logos.mjs --mark-verified
          // was the original writer, but that file had already been reduced to a throw-only tombstone
          // (retired in favour of the unified fetch_history_media.mjs engine) long before it was
          // deleted 2026-07-26, so the flag has had no automated writer for some time. Confirming a
          // logo is the right brand is a human visual judgement anyway — point at the field, not a
          // command that does not exist.
          console.log(`   ✗ LOGO NOT VERIFIED: assets/cutouts/logos/${f} is used in a composition but was never visually confirmed as the right brand — open the file, confirm it is the correct brand, then set "verified": true on its entry in assets/cutouts/logos/logo_manifest.json`);
      } else {
        console.log(`\nPASS  ASSET UTILIZATION (Gate 2C) — ${planned.length} planned assets all placed`);
      }
    }
  } catch (e) {
    console.log(`\nWARN  ASSET UTILIZATION (Gate 2C) — could not load build/data.mjs: ${e.message}`);
  }
}

process.exit(anyFail ? 1 : 0);
