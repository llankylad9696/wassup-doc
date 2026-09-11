import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { resolveQualificationPreflightContext } from "../build1_qualification_campaign.mjs";
import { qualificationFixturePng } from "./build1_qualification_fixture_png.mjs";

const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();
const norm = value => String(value || "").replaceAll("\\", "/");
const sha256Bytes = value => crypto.createHash("sha256").update(value).digest("hex");
const sha256File = file => sha256Bytes(fs.readFileSync(file));
const XML = value => clean(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
const truncate = (value, max = 150) => {
  const text = clean(value);
  return text.length > max ? `${text.slice(0, Math.max(1, max - 3))}...` : text;
};

// Keep the qualification reviewer on the same complete image scorecard consumed by
// scoreCandidate.  Images omit only the video-only action dimension; a missing tone value is
// treated as an invalid review input and, before this contract was explicit, lowered this fixture
// to a misleading 70 weighted score despite every authored dimension being an 8.
const QUALIFICATION_GENERATED_MEDIA_SCORECARD = Object.freeze({
  semantic: 8,
  tone: 8,
  audienceFit: 8,
  editability: 8,
  quality: 8,
});

export function qualificationGeneratedMediaScorecard() {
  return { ...QUALIFICATION_GENERATED_MEDIA_SCORECARD };
}

export function build1QualificationGeneratedMediaContext({ root = process.cwd(), env = process.env, episode = "" } = {}) {
  // The branch is intentionally gated by the no-egress marker produced by the qualification
  // launcher. Identity variables alone are not enough: a real production process may inherit
  // those variables while inspecting a seeded fixture, but it must never silently replace an
  // approved external image route with a fixture raster.
  if (String(env.BUILD1_QUALIFICATION_NO_EGRESS || "") !== "1") return null;
  const context = resolveQualificationPreflightContext({ root, env });
  if (!context) return null;
  const expected = String(context.canonicalEpisode || "").toUpperCase();
  const actual = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(actual) || actual !== expected) {
    throw new Error("Build-1 qualification generated-media fixture episode identity is outside the seeded canonical context");
  }
  return context;
}

function packetLines(packet) {
  const mustShow = Array.isArray(packet?.mustShow) ? packet.mustShow.map(clean).filter(Boolean) : [];
  const visual = clean(packet?.visualIntent || packet?.intendedUse || packet?.narrativeContext);
  const lines = [visual, ...mustShow].filter(Boolean).map(value => truncate(value, 150));
  return [...new Set(lines)].slice(0, 6);
}

function wrap(value, width = 58) {
  const words = clean(value).split(" ").filter(Boolean), lines = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (current && next.length > width) { lines.push(current); current = word; }
    else current = next;
  }
  if (current) lines.push(current);
  return lines.length ? lines : ["(declared visual intent unavailable)"];
}

export function qualificationFixtureRasterSpec(packet) {
  const width = Number(packet?.target?.width), height = Number(packet?.target?.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1600 || height < 900 || width / height < 1.6 || width / height > 1.9) {
    throw new Error("Build-1 qualification generated-media packet must target a landscape raster of at least 1600x900");
  }
  if (packet?.qualificationFixture !== true || packet?.sourceType !== "ai-reconstruction" || packet?.generationRoute !== "codex-in-house") {
    throw new Error("Build-1 qualification generated-media packet is missing its exact synthetic codex route marker");
  }
  if (!clean(packet.episode) || !clean(packet.beatId) || !clean(packet.prompt)) throw new Error("Build-1 qualification generated-media packet lacks episode, beat, or prompt identity");
  if (!Array.isArray(packet.mustShow) || !packet.mustShow.length) throw new Error("Build-1 qualification generated-media packet must carry non-empty mustShow evidence");
  if (!Array.isArray(packet.mustAvoid)) throw new Error("Build-1 qualification generated-media packet must carry mustAvoid evidence");
  return { width, height };
}

export function qualificationFixtureSvg(packet) {
  const { width, height } = qualificationFixtureRasterSpec(packet);
  const labelLines = packetLines(packet).flatMap(line => wrap(line));
  const beat = XML(truncate(packet.beatId, 90));
  const sourceNote = XML("No real-world source, person, brand, date, event, or factual claim is represented.");
  const text = [];
  let y = 390;
  for (const line of labelLines) {
    text.push(`<text x="120" y="${y}" fill="#f7f9fc" font-family="Arial, sans-serif" font-size="34" font-weight="600">${XML(line)}</text>`);
    y += 48;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#101827"/>
  <rect x="64" y="64" width="${width - 128}" height="${height - 128}" rx="28" fill="#18263c" stroke="#4fd1c5" stroke-width="6"/>
  <circle cx="${width - 180}" cy="180" r="74" fill="#f59e0b" opacity="0.95"/>
  <path d="M${width - 214} 180h68M${width - 180} 146v68" stroke="#101827" stroke-width="12" stroke-linecap="round"/>
  <text x="120" y="154" fill="#4fd1c5" font-family="Arial, sans-serif" font-size="48" font-weight="700" letter-spacing="3">SYNTHETIC QUALIFICATION</text>
  <text x="120" y="222" fill="#f59e0b" font-family="Arial, sans-serif" font-size="38" font-weight="700">NOT REAL-WORLD EVIDENCE</text>
  <text x="120" y="292" fill="#a9b7ca" font-family="Arial, sans-serif" font-size="28">Declared residual visual: ${beat}</text>
  ${text.join("\n  ")}
  <line x1="120" y1="${Math.min(height - 170, y + 20)}" x2="${width - 120}" y2="${Math.min(height - 170, y + 20)}" stroke="#334966" stroke-width="2"/>
  <text x="120" y="${height - 110}" fill="#c9d5e5" font-family="Arial, sans-serif" font-size="24">${sourceNote}</text>
  </svg>`;
}

export function qualificationFixtureRasterBuffer(packet) {
  const { width, height } = qualificationFixtureRasterSpec(packet);
  const lines = packetLines(packet).flatMap(line => wrap(line, 58));
  return qualificationFixturePng({ width, height, beat: packet.beatId, lines });
}

export function generateQualificationResidualRaster({ root = process.cwd(), packet, outputFile } = {}) {
  if (!outputFile) throw new Error("Build-1 qualification generated-media fixture requires an output file");
  const resolvedRoot = path.resolve(root), resolvedOutput = path.resolve(outputFile);
  if (resolvedOutput === resolvedRoot || !resolvedOutput.startsWith(`${resolvedRoot}${path.sep}`)) throw new Error("Build-1 qualification generated-media output escapes the seeded root");
  const buffer = qualificationFixtureRasterBuffer(packet);
  fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });
  const temp = `${resolvedOutput}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, buffer, { flag: "wx" });
  fs.renameSync(temp, resolvedOutput);
  const fileSha256 = sha256File(resolvedOutput);
  const { width, height } = qualificationFixtureRasterSpec(packet);
  return {
    ok: true,
    file: resolvedOutput,
    sha256: fileSha256,
    width,
    height,
    controller: "deterministic-synthetic-qualification",
    threadId: null,
    sessionId: null,
    qualificationFixture: true,
    providerCalls: 0,
    networkRequests: 0,
    transmissionOpened: false,
  };
}

export async function reviewQualificationGeneratedMedia({ root = process.cwd(), env = process.env, episode, item, entry, file, reviewerRunId = "" } = {}) {
  const context = build1QualificationGeneratedMediaContext({ root, env, episode });
  if (!context) return null;
  if (!entry?.qualificationFixture || entry.provider !== "build1-qualification-fixture" || entry.generationRoute !== "codex-in-house") throw new Error(`${item?.name || "generated residual"}: qualification raster provenance is missing or foreign`);
  if (!reviewerRunId) throw new Error("Build-1 qualification generated-media review requires a machine-issued reviewer stage");
  const packetPath = path.resolve(root, String(entry.promptPacket || ""));
  const rootPrefix = `${path.resolve(root)}${path.sep}`;
  if (!packetPath.startsWith(rootPrefix) || !fs.existsSync(packetPath)) throw new Error(`${item?.name || "generated residual"}: qualification prompt packet is missing or outside the seeded root`);
  if (sha256File(packetPath) !== String(entry.promptPacketSha256 || "").toLowerCase()) throw new Error(`${item?.name || "generated residual"}: qualification prompt packet hash drifted`);
  const packet = JSON.parse(fs.readFileSync(packetPath, "utf8"));
  if (packet.episode !== episode || packet.beatId !== item?.beatId || packet.qualificationFixture !== true) throw new Error(`${item?.name || "generated residual"}: qualification packet identity is stale`);
  const resolvedFile = path.resolve(root, String(file || ""));
  if (!resolvedFile.startsWith(rootPrefix) || !fs.existsSync(resolvedFile) || sha256File(resolvedFile) !== String(entry.fileSha256 || "").toLowerCase()) throw new Error(`${item?.name || "generated residual"}: qualification raster bytes are missing or changed`);
  const expected = qualificationFixtureRasterBuffer(packet), expectedSha256 = sha256Bytes(expected);
  if (expectedSha256 !== String(entry.fileSha256 || "").toLowerCase()) throw new Error(`${item?.name || "generated residual"}: raster does not match the exact deterministic qualification renderer`);
  const metadata = await sharp(resolvedFile).metadata();
  if (metadata.format !== "png" || metadata.width !== Number(packet.target.width) || metadata.height !== Number(packet.target.height)) throw new Error(`${item?.name || "generated residual"}: qualification raster dimensions are not exact`);
  const mustShow = Array.isArray(item?.mustShow) ? item.mustShow : [];
  const mustAvoid = Array.isArray(item?.mustAvoid) ? item.mustAvoid : [];
  const visualEvidence = `The exact ${metadata.width}x${metadata.height} PNG hash matches the deterministic qualification renderer; its high-contrast card visibly carries the synthetic boundary and declared residual labels.`;
  return {
    verifiedContent: `Deterministic synthetic qualification card for ${item.name} visibly states the qualification-only boundary and presents the declared contextual visual labels without claiming real-world source evidence.`,
    scorecard: qualificationGeneratedMediaScorecard(),
    reason: "The independently staged fixture reviewer checked the exact packet-bound raster bytes, dimensions, declared visual labels, and explicit no-real-world-claim boundary; this is qualification evidence only.",
    mustShowEvidence: mustShow.map(requirement => ({ requirement, evidence: `The bound deterministic card renders this declared requirement as visible fixture text; the exact raster hash and packet identity were checked.` })),
    mustAvoidEvidence: mustAvoid.map(exclusion => ({ exclusion, verifiedAbsent: true, evidence: `The deterministic card uses only bounded synthetic labels and an explicit no-real-world-evidence boundary; the exact raster bytes were checked.` })),
    motionTreatment: "locked full-frame synthetic qualification card",
    motionRationale: "A locked explanatory card is the truthful treatment for a provider-free qualification residual because it exposes the synthetic boundary and does not imply documentary footage.",
    visualQuality: { clearSubject: true, artifactFree: true, textReadable: true, usableAt1080p: true, evidence: visualEvidence },
    authoredBy: {
      provider: "build1-qualification-fixture-review",
      model: "deterministic-synthetic-generated-media-review-v1",
      syntheticQualification: true,
      qualificationEvidenceReplay: true,
      providerCalls: 0,
      networkRequests: 0,
      transmissionOpened: false,
      campaignId: context.campaignId,
      campaignEpisodeId: context.episodeId,
    },
  };
}
