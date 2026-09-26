import fs from "node:fs";
import path from "node:path";
import { validateClipUseDecision } from "./clip_use_decision.mjs";
import { renameWithRetry } from "./files.mjs";

const oneLine = value => String(value ?? "").replace(/[\r\n]+/g, " ").trim();
const time = seconds => {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = (s % 60).toFixed(3).padStart(6, "0");
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${sec}`;
};

export function formatClipCreditLine(record) {
  validateClipUseDecision(record);
  return oneLine(record.credit.text);
}

export function buildSourcesCreditsSection(records = []) {
  const used = records.map(validateClipUseDecision).filter(row => row.decision !== "reject");
  if (!used.length) return "";
  const lines = ["## Sources & credits"];
  for (const row of used) {
    const details = [
      `${time(row.used.startSec)}–${time(row.used.endSec)} in this video`,
      `“${oneLine(row.source.title)}” by ${oneLine(row.source.owner)}`,
      oneLine(row.source.url),
      `source ${time(row.source.startSec)}–${time(row.source.endSec)}`,
    ];
    if (row.rightsBasis === "fair-use-assessed") details.push("Used for commentary and news reporting (fair use)");
    lines.push(`- ${details.join(" — ")}`);
  }
  return `\n${lines.join("\n")}\n`;
}

export function buildDisputePacket({ episode, records = [] } = {}) {
  const used = records.map(validateClipUseDecision).filter(row => row.decision !== "reject");
  const clips = used.map(row => ({
    id: row.id,
    ourTimestamps: { start: row.used.startSec, end: row.used.endSec, formatted: `${time(row.used.startSec)}–${time(row.used.endSec)}` },
    source: { title: row.source.title, owner: row.source.owner, url: row.source.url, inSec: row.source.startSec, outSec: row.source.endSec, lengthSec: row.source.lengthSec },
    rightsBasis: row.rightsBasis,
    rightsEvidence: row.rightsEvidence,
    decision: row.decision,
    fourFactors: row.fourFactors,
    narrationQuote: row.narrationQuote,
    creditShown: row.credit.text,
    localMedia: row.localMedia || null,
    attributionIsPermission: false,
    reasons: row.reasons,
    notice: row.notice,
  }));
  const document = {
    schemaVersion: 1,
    episode: String(episode || ""),
    purpose: "Evidence packet for human review and, if appropriate, a YouTube copyright dispute. It does not grant rights or guarantee an appeal outcome.",
    attributionNotice: "Credit identifies a source; attribution is never permission and does not establish fair use.",
    clips,
  };
  const md = [
    `# ${document.episode} — Third-party clip use record`,
    "",
    document.purpose,
    "",
    ...clips.flatMap((clip, index) => [
      `## Clip ${index + 1}: ${clip.source.title}`,
      `- Used in our video: ${clip.ourTimestamps.formatted}`,
      `- Source: ${clip.source.owner} — ${clip.source.url}`,
      `- Source interval: ${time(clip.source.inSec)}–${time(clip.source.outSec)} of ${time(clip.source.lengthSec)}`,
      `- Rights basis: ${clip.rightsBasis}; editorial decision: ${clip.decision}`,
      `- Rights evidence: ${oneLine(clip.rightsEvidence || "not supplied")}`,
      `- Credit shown: ${clip.creditShown}`,
      `- Narration around the use: “${oneLine(clip.narrationQuote || "not supplied") }”`,
      ...(clip.fourFactors ? [
        `- Purpose: ${oneLine(clip.fourFactors.purpose)}`,
        `- Nature: ${oneLine(clip.fourFactors.nature)}`,
        `- Amount: ${oneLine(clip.fourFactors.amount)}`,
        `- Market effect: ${oneLine(clip.fourFactors.marketEffect)}`,
      ] : []),
      "- Attribution identifies the source; it does not grant permission or establish fair use.",
      "",
    ]),
  ].join("\n");
  return { json: document, markdown: md };
}

export function writeDisputePacket({ root, episode, records }) {
  if (!/^EP\d{3,4}$/i.test(String(episode || ""))) throw new Error("dispute packet requires a valid episode id");
  const { json, markdown } = buildDisputePacket({ episode, records });
  const directory = path.join(root, "videos", episode, "rights");
  fs.mkdirSync(directory, { recursive: true });
  for (const [name, bytes] of [["dispute_packet.json", `${JSON.stringify(json, null, 2)}\n`], ["dispute_packet.md", markdown]]) {
    const target = path.join(directory, name), temporary = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, bytes, { flag: "wx" });
    renameWithRetry(temporary, target, {removeSourceOnFailure: true});
  }
  return { directory, json, markdown };
}

export { time as formatClipTimestamp };
