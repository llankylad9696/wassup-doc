#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { learnRetention } from "./lib/retention_feedback.mjs";
import { loadChannelStandards, learningProposal } from "./lib/channel_standards.mjs";
import { loadNarrationTimingSource, NARRATION_ALIGNMENT_BASENAME } from "./lib/narration_alignment.mjs";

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
const storyboard = readJson(value("--storyboard"), "storyboard");
const suppliedTranscriptPath = path.resolve(root, value("--transcript"));
const suppliedTranscriptRelative = path.relative(root, suppliedTranscriptPath).replaceAll("\\", "/");
const episodeMatch = suppliedTranscriptRelative.match(/^videos\/(EP\d{3})\/build\/transcript\/(?:audio\.json|narration_alignment\.v1\.json)$/i);
if (!episodeMatch) throw new Error("--transcript must identify an episode's retained S05 transcript or NarrationAlignmentV1 artifact");
const episodeId = episodeMatch[1].toUpperCase();
const storyboardEpisode = String(storyboard.episode ?? storyboard.episodeId ?? "").toUpperCase();
if (storyboardEpisode && storyboardEpisode !== episodeId) throw new Error("storyboard episode does not match the retained narration timing source");
const transcript = loadNarrationTimingSource({root, episodeId});
const canonicalTranscriptPath = path.join(root, "videos", episodeId, "build", "transcript", "audio.json");
const alignmentPath = path.join(root, "videos", episodeId, "build", "transcript", NARRATION_ALIGNMENT_BASENAME);
const policy = readJson(value("--policy") || "build/config/retention_policy.json", "retention policy");
const existingProfile = fs.existsSync(profilePath) ? JSON.parse(fs.readFileSync(profilePath, "utf8")) : null;
const { analysis, profile } = learnRetention({ retentionExport, transcript, storyboard, channel, existingProfile, policy });
fs.mkdirSync(path.dirname(profilePath), { recursive: true });
const temp = `${profilePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
fs.writeFileSync(temp, `${JSON.stringify(profile, null, 2)}\n`, { flag: "wx" });
fs.renameSync(temp, profilePath);
let standardsProposalPath=null;
const standards=loadChannelStandards(root,{channel_id:channel,channel_slug:channel});
if(standards){
  const evidence=[value("--export"),value("--transcript"),path.relative(root,alignmentPath),value("--storyboard"),path.relative(root,profilePath)].map(relative=>{const file=path.resolve(root,relative),normalized=path.relative(root,file).replaceAll("\\","/");if(normalized===".."||normalized.startsWith("../"))throw new Error("retention evidence path escapes project root");return{path:normalized,sha256:crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),claim:"retention-learning input/profile evidence"};});
  const mappings=[["open-loops:present","script.openLoopCount",1],["visual-change:high","visual.cutsPerMinute.body",1],["visual-change:low","visual.cutsPerMinute.body",-1]];
  const changes=[];
  const totalEvents=Object.values(profile.videos||{}).reduce((sum,row)=>sum+Number(row.eventCount||0),0);
  for(const [feature,metricPath,polarity] of mappings){const row=profile.featureEffects?.[feature],standard=standards.metrics[metricPath];if(!row?.eligible||!standard||!Number.isFinite(Number(standard.target)))continue;const direction=Math.sign(Number(row.meanEffectPp))*polarity;if(!direction)continue;const proposedTarget=Math.max(standard.hardGate.floor,Math.min(standard.hardGate.ceiling,Number(standard.target)+direction));if(proposedTarget===Number(standard.target))continue;changes.push({metricPath,proposedTarget,rationale:`Test a small ${direction>0?"increase":"decrease"} after ${feature} showed ${row.meanEffectPp} retention points; association remains advisory.`,sampleCounts:{videos:row.sampleVideos,events:totalEvents,featureBeats:row.sampleBeats},provenance:evidence});}
  if(changes.length){
    const proposal=learningProposal({channel,source:"retention-learn",sampleCounts:{videos:profile.videoCount,events:totalEvents},changes,evidence});
    const proposalFile=path.join(root,"build","channels",channel,"standards_update_proposal.retention.json");fs.mkdirSync(path.dirname(proposalFile),{recursive:true});const proposalTemp=`${proposalFile}.${process.pid}.tmp`;fs.writeFileSync(proposalTemp,`${JSON.stringify(proposal,null,2)}\n`,{flag:"wx"});fs.renameSync(proposalTemp,proposalFile);standardsProposalPath=path.relative(root,proposalFile).replaceAll("\\","/");
  }
}
console.log(JSON.stringify({ analysis, profilePath: path.relative(root, profilePath).replaceAll("\\", "/"), standardsProposalPath, profile: { channel: profile.channel, videoCount: profile.videoCount, featureCount: Object.keys(profile.featureEffects).length, eligibleAdvisories: profile.advisories.length } }, null, 2));
