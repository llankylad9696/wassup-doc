#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { analyzeCommentBatch, collectChannelComments, normalizeChannelUrl } from "./lib/comments_learn.mjs";
import { appendCommentLearningProfile } from "./lib/retention_feedback.mjs";
import { loadChannelStandards, learningProposal } from "./lib/channel_standards.mjs";

const root = process.cwd();
const args = process.argv.slice(2);
const values = new Map();
for (let index = 0; index < args.length; index += 1) {
  const flag = args[index];
  if (!flag.startsWith("--")) throw new Error(`unexpected argument: ${flag}`);
  if (values.has(flag)) throw new Error(`duplicate argument: ${flag}`);
  if (flag === "--help") { values.set(flag, "true"); continue; }
  if (!args[index + 1] || args[index + 1].startsWith("--")) throw new Error(`missing value for ${flag}`);
  values.set(flag, args[++index]);
}
if (values.has("--help")) {
  console.log("Usage: npm run comments:learn -- --channel slug --channel-url @handle [--max-videos 100] [--max-comments 100] [--profile path.json]");
  process.exit(0);
}
for (const flag of values.keys()) if (!["--channel", "--channel-url", "--max-videos", "--max-comments", "--profile"].includes(flag)) throw new Error(`unknown argument: ${flag}`);

const channel = String(values.get("--channel") || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
if (!channel) throw new Error("--channel is required and must contain letters or numbers");
if (!values.has("--channel-url")) throw new Error("--channel-url is required");
const channelUrl = normalizeChannelUrl(values.get("--channel-url"));
const boundedInteger = (flag, fallback, maximum) => {
  const value = values.has(flag) ? Number(values.get(flag)) : fallback;
  if (!Number.isInteger(value) || value < 1 || value > maximum) throw new Error(`${flag} must be an integer from 1 to ${maximum}`);
  return value;
};
const maxVideos = boundedInteger("--max-videos", 100, 1000);
const maxComments = boundedInteger("--max-comments", 100, 500);
const profilePath = path.resolve(root, values.get("--profile") || path.join("build", "channels", channel, "retention_learned.json"));
if (profilePath !== root && !profilePath.startsWith(`${root}${path.sep}`)) throw new Error("profile path escapes project root");
const apiKey = process.env.YOUTUBE_DATA_API_KEY || process.env.YOUTUBE_API_KEY || "";

const batch = await collectChannelComments({ channelUrl, maxVideos, maxComments, apiKey, root });
if (!batch.comments.length) throw new Error("no public comments were collected; the learned profile was not changed");
const analysis = analyzeCommentBatch(batch.comments);
const categoryCounts = {
  complaints: Object.fromEntries(Object.entries(analysis.complaints).map(([id, row]) => [id, row.count])),
  praise: Object.fromEntries(Object.entries(analysis.praise).map(([id, row]) => [id, row.count])),
  topicRequests: analysis.topicRequests.length,
  questions: analysis.questions.count,
  factualCorrections: analysis.factualCorrections.count,
};
const learning = {
  provider: batch.provider,
  commentCount: analysis.commentCount,
  videoCount: analysis.videoCount,
  videoIds: analysis.videoIds,
  corpusSha256: analysis.corpusSha256,
  categoryCounts,
  advisories: analysis.advisories,
};
const existingProfile = fs.existsSync(profilePath) ? JSON.parse(fs.readFileSync(profilePath, "utf8")) : null;
const profile = appendCommentLearningProfile({ channel, existingProfile, learning });
fs.mkdirSync(path.dirname(profilePath), { recursive: true });
const temp = `${profilePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
fs.writeFileSync(temp, `${JSON.stringify(profile, null, 2)}\n`, { flag: "wx" });
fs.renameSync(temp, profilePath);
let standardsProposalPath=null;
const standards=loadChannelStandards(root,{channel_id:channel,channel_slug:channel});
if(standards){
  const evidence=[{path:path.relative(root,profilePath).replaceAll("\\","/"),sha256:crypto.createHash("sha256").update(fs.readFileSync(profilePath)).digest("hex"),claim:`W50 phrase-matched ${analysis.commentCount} comments across ${analysis.videoCount} videos; correlations are advisory`}];
  const changes=[],add=(id,metricPath,delta,rationale)=>{
    const row=analysis.complaints?.[id],standard=standards.metrics[metricPath],target=metricPath==="antiTemplate.maxNgramJaccard"?standards.antiTemplate.maxNgramJaccard:standard?.target;
    if(!row||row.count<2||row.videoCount<2||!Number.isFinite(Number(target)))return;
    const floor=standard?.hardGate.floor??0,ceiling=standard?.hardGate.ceiling??.6,proposedTarget=Math.max(floor,Math.min(ceiling,Number(target)+delta));
    if(proposedTarget===Number(target))return;
    changes.push({metricPath,proposedTarget,rationale,sampleCounts:{videos:analysis.videoCount,comments:analysis.commentCount,categoryComments:row.count,categoryVideos:row.videoCount},provenance:evidence});
  };
  add("slow-intro","script.firstMechanismPayoffSec",-10,"Test a ten-second earlier mechanism payoff after slow-intro complaints appeared across videos.");
  add("repetition","antiTemplate.maxNgramJaccard",-.02,"Tighten the cross-episode overlap ceiling after repetition complaints appeared across videos.");
  add("clickbait","script.hook.titlePromiseOverlap",.05,"Require a closer title-promise phrase match after misleading-packaging complaints.");
  if(changes.length){
    const proposal=learningProposal({channel,source:"comments-learn",sampleCounts:{videos:analysis.videoCount,comments:analysis.commentCount},changes,evidence});
    const proposalFile=path.join(root,"build","channels",channel,"standards_update_proposal.comments.json");fs.mkdirSync(path.dirname(proposalFile),{recursive:true});const proposalTemp=`${proposalFile}.${process.pid}.tmp`;fs.writeFileSync(proposalTemp,`${JSON.stringify(proposal,null,2)}\n`,{flag:"wx"});fs.renameSync(proposalTemp,proposalFile);standardsProposalPath=path.relative(root,proposalFile).replaceAll("\\","/");
  }
}
console.log(JSON.stringify({
  channel,
  provider: batch.provider,
  channelUrl: batch.channelUrl,
  videos: analysis.videoCount,
  comments: analysis.commentCount,
  standardsProposalPath,
  commentsDisabledVideoCount: batch.unavailableVideoIds.length,
  newCommentAdvisories: analysis.advisories.length,
  learnedProfile: path.relative(root, profilePath).replaceAll("\\", "/"),
}, null, 2));
