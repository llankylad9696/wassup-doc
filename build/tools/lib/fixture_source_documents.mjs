import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import {assertFixtureEpisode} from "./fixture_episode.mjs";

const xml = value => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&apos;");
const slug = value => String(value || "source").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "source";
const wrap = (value, width = 72) => {
  const words = String(value || "").trim().split(/\s+/).filter(Boolean), lines = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > width && line) { lines.push(line); line = word; }
    else line = next;
  }
  if (line) lines.push(line);
  return lines;
};
const tspans = (lines, {x, y, dy = 38, size = 28, weight = 400} = {}) => lines.map((line, index) =>
  `<text x="${x}" y="${y + index * dy}" font-family="Arial, Helvetica, sans-serif" font-size="${size}" font-weight="${weight}" fill="#111">${xml(line)}</text>`).join("\n");

export function fixtureSourceDocumentDescriptors({episode, spec, lines} = {}) {
  const ep = assertFixtureEpisode(episode, "build fixture source documents");
  if (!spec?.id || !Array.isArray(lines) || lines.length < 4) throw new Error("fixture source documents require a bound scenario and at least four narration lines");
  return lines.map((line, index) => {
    const anchors = Array.isArray(line.visualAnchors) ? line.visualAnchors.map(value => String(value || "").trim()).filter(Boolean) : [];
    if (!line?.id || !String(line.text || "").trim() || !anchors.length) throw new Error(`fixture source document line ${index + 1} lacks id, narration, or visual anchors`);
    const id = `source-note-${String(index + 1).padStart(2, "0")}-${slug(line.id)}`;
    return {
      id,
      lineId: String(line.id),
      mediaType: "document",
      width: 1600,
      height: 1000,
      subject: `${anchors.join("; ")} ${line.text} synthetic qualification source document official record primary source`,
      narration: String(line.text).trim(),
      anchors,
      sourceUrl: `fixture://build1-qualification/${ep.toLowerCase()}/source-document/${id}`,
      creator: "Wassup Doc deterministic qualification fixture generator",
      license: "cc0",
      authority: "synthetic-fixture-scenario-only",
      episode: ep,
      scenarioId: String(spec.id),
      scenarioTitle: String(spec.title || spec.id),
      ordinal: index + 1,
      total: lines.length,
    };
  });
}

export async function materializeFixtureSourceDocuments({root = process.cwd(), mediaDir, episode, spec, lines} = {}) {
  const descriptors = fixtureSourceDocumentDescriptors({episode, spec, lines});
  const out = [];
  fs.mkdirSync(mediaDir, {recursive: true});
  for (const descriptor of descriptors) {
    const claim = wrap(descriptor.narration, 72).slice(0, 5);
    const anchors = descriptor.anchors.flatMap(anchor => wrap(`• ${anchor}`, 66)).slice(0, 5);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">
<rect width="1600" height="1000" fill="#f7f4ec"/>
<rect x="70" y="60" width="1460" height="880" rx="14" fill="#fff" stroke="#222" stroke-width="3"/>
<text x="115" y="125" font-family="Arial, Helvetica, sans-serif" font-size="23" font-weight="700" letter-spacing="2" fill="#333">BUILD-1 SYNTHETIC QUALIFICATION SOURCE</text>
<rect x="1120" y="91" width="350" height="54" rx="8" fill="#222"/>
<text x="1295" y="126" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="18" font-weight="700" fill="#fff">NOT REAL-WORLD REPORTING</text>
<line x1="115" y1="170" x2="1470" y2="170" stroke="#bbb" stroke-width="2"/>
<text x="115" y="220" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="700" fill="#555">SCENARIO</text>
${tspans(wrap(descriptor.scenarioTitle, 70).slice(0, 2), {x:115,y:260,dy:34,size:27,weight:700})}
<text x="115" y="350" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="700" fill="#555">BOUND NARRATION CLAIM</text>
${tspans(claim, {x:115,y:392,dy:42,size:31,weight:600})}
<text x="115" y="630" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="700" fill="#555">VISUAL / SOURCE ANCHORS</text>
${tspans(anchors, {x:115,y:672,dy:35,size:25,weight:400})}
<line x1="115" y1="855" x2="1470" y2="855" stroke="#bbb" stroke-width="2"/>
<text x="115" y="895" font-family="Arial, Helvetica, sans-serif" font-size="18" fill="#444">Authority: synthetic-fixture-scenario-only · ${xml(descriptor.episode)} · source note ${descriptor.ordinal}/${descriptor.total}</text>
<text x="115" y="925" font-family="Arial, Helvetica, sans-serif" font-size="18" fill="#444">Generated deterministically from scenario ${xml(descriptor.scenarioId)}. This artifact asserts only the synthetic scenario, never an external fact.</text>
</svg>`;
    const file = path.join(mediaDir, `${descriptor.id}.png`);
    await sharp(Buffer.from(svg)).png({compressionLevel:9}).toFile(file);
    const bytes = fs.readFileSync(file);
    out.push({
      id: descriptor.id,
      file: path.relative(root, file).split(path.sep).join("/"),
      mediaType: "document",
      width: descriptor.width,
      height: descriptor.height,
      durationSec: null,
      subject: descriptor.subject,
      forLine: descriptor.lineId,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.length,
      provenance: {
        provider: "fixture-local",
        sourceRecord: descriptor.sourceUrl,
        sourceId: descriptor.id,
        creator: descriptor.creator,
        creatorUrl: "",
        license: descriptor.license,
        retrievedAt: new Date(0).toISOString(),
        authority: descriptor.authority,
      },
    });
  }
  return out;
}
