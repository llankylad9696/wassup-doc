#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { learnRetention } from "./lib/retention_feedback.mjs";

const args = process.argv.slice(2);
const value = flag => { const index = args.indexOf(flag); return index >= 0 ? String(args[index + 1] || "") : ""; };
const root = process.cwd();
const required = ["--export", "--transcript", "--storyboard"];
for (const flag of required) if (!value(flag)) throw new Error(`usage: npm run retention:learn -- --export path.json --transcript path.json --storyboard path.json --channel channel-name [--profile path.json] (missing ${flag})`);
const readJson = (relative, label) => {
  const file = path.resolve(root, relative);
  if (file !== root && !file.startsWith(`${root}${path.sep}`)) throw new Error(`${label} path escapes project root`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
};
const channel = String(value("--channel") || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
if (!channel) throw new Error("--channel is required");
const profilePath = path.resolve(root, value("--profile") || path.join("build", "channels", channel, "retention_learned.json"));
if (profilePath !== root && !profilePath.startsWith(`${root}${path.sep}`)) throw new Error("profile path escapes project root");
const retentionExport = readJson(value("--export"), "retention export");
const transcript = readJson(value("--transcript"), "word-timed transcript");
const storyboard = readJson(value("--storyboard"), "storyboard");
const policy = readJson(value("--policy") || "build/config/retention_policy.json", "retention policy");
const existingProfile = fs.existsSync(profilePath) ? JSON.parse(fs.readFileSync(profilePath, "utf8")) : null;
const { analysis, profile } = learnRetention({ retentionExport, transcript, storyboard, channel, existingProfile, policy });
fs.mkdirSync(path.dirname(profilePath), { recursive: true });
const temp = `${profilePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
fs.writeFileSync(temp, `${JSON.stringify(profile, null, 2)}\n`, { flag: "wx" });
fs.renameSync(temp, profilePath);
console.log(JSON.stringify({ analysis, profilePath: path.relative(root, profilePath).replaceAll("\\", "/"), profile: { channel: profile.channel, videoCount: profile.videoCount, featureCount: Object.keys(profile.featureEffects).length, eligibleAdvisories: profile.advisories.length } }, null, 2));
