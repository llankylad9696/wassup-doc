import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {readJson} from "./files.mjs";
import {spokenAtSec, transcriptWords} from "./asr_timing.mjs";

const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const words = text => String(text || "").toLowerCase().match(/[a-z0-9]+(?:['’-][a-z0-9]+)*/g) || [];
const round = value => Number(Number(value).toFixed(2));
const slug = value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function percentile(values, fraction) {
  const rows = values.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!rows.length) return null;
  const position = (rows.length - 1) * fraction, lower = Math.floor(position), upper = Math.ceil(position);
  return round(rows[lower] + (rows[upper] - rows[lower]) * (position - lower));
}

function dist(values) {
  const rows = values.map(Number).filter(Number.isFinite);
  return {p25: percentile(rows, .25), median: percentile(rows, .5), p75: percentile(rows, .75), n: rows.length, status: rows.length ? "measured" : "not_measured"};
}

function readInput(root, relative) {
  const absolute = path.resolve(root, relative);
  if (!absolute.startsWith(path.resolve(root) + path.sep)) throw new Error("standards input escapes project root: " + relative);
  const bytes = fs.readFileSync(absolute);
  const value = relative.endsWith(".json") ? readJson(absolute) : bytes.toString("utf8");
  return {path: relative.replaceAll("\\", "/"), sha256: hash(bytes), value};
}

const proof = (input, claim) => ({path: input.path, sha256: input.sha256, claim});
function metric(unit, target, floor, ceiling, variation, provenance, values = [], hardness = "hard", note = "") {
  return {unit, competitorDistribution: dist(values), target, hardGate: {floor, ceiling}, variationBand: {floor: variation[0], ceiling: variation[1]}, provenance, hardness, note};
}

function findTitleFormulas(text) {
  return Array.from(String(text).matchAll(/\|\s*\*\*(.*?)\*\*\s*\|/g), row => row[1].trim()).filter(Boolean);
}

function sectionMap(visual) {
  const videos=visual.perVideo||visual.videos||[];
  const names = {hook_0_30s: "hook", build_30_120s: "build", body: "body", final_60s: "finale"};
  const sections = {};
  for (const entry of Object.keys(visual.aggregate || {})) {
    const row = visual.aggregate[entry], cuts = row.cutsPerMinute, gaps = row.shotLenMedianAcrossVideosSec;
    if (!cuts || !gaps) continue;
    const values = videos.map(video => video.sections && video.sections[entry] && video.sections[entry].cutsPerMinute).filter(Number.isFinite);
    const shots = videos.map(video => video.sections && video.sections[entry] && video.sections[entry].shotLen && video.sections[entry].shotLen.median).filter(Number.isFinite);
    sections["visual.cutsPerMinute." + entry] = metric("cuts/minute", cuts.median, Math.max(0, cuts.p25 - 2), cuts.p75 + 2, [cuts.p25, cuts.p75], [], values, "hard", "W49 sample-window detector may count motion or encoding changes.");
    sections["visual.shotLengthSec." + entry] = metric("detected-gap-seconds", {range: [percentile(shots, .25), percentile(shots, .75)]}, Math.max(.1, percentile(shots, .25) - 1), percentile(shots, .75) + 2, [percentile(shots, .25), percentile(shots, .75)], [], shots, "hard", "Detector gaps are not hand-labelled shot lengths.");
  }
  return {names, sections};
}

function learningSources(root) {
  const rows = [];
  for (const relative of ["build/fixtures/orders/W37/W37-ADAPT.report.md", "build/fixtures/orders/W48/W48-SPOKEN.report.md"]) {
    const bytes = fs.readFileSync(path.join(root, relative));
    rows.push({path: relative, sha256: hash(bytes), claim: relative.includes("W37") ? "W37 adaptive contract and bounded channel override" : "W48 spoken-number gate"});
  }
  return rows;
}

export function buildChannelStandards({root = process.cwd(), channel} = {}) {
  const id = slug(channel);
  if (!id || id !== channel) throw new Error("--channel must be a normalized channel slug");
  const base = "research/channels/" + id;
  const input = {
    summary: readInput(root, base + "/summary.json"),
    editDna: readInput(root, base + "/edit_dna.json"),
    visual: readInput(root, base + "/visual_measurements.json"),
    packaging: readInput(root, base + "/packaging.md"),
    comments: readInput(root, base + "/comments/improvement_rules.md"),
    brief: readInput(root, base + "/video1_brief.md"),
    profile: readInput(root, "build/intelligence/channel_profile.json"),
    audience: readInput(root, "production/AUDIENCE_STYLE.md"),
  };
  const summary = input.summary.value, dna = input.editDna.value, visual = input.visual.value;
  const lowPerformer = summary.aggregate && summary.aggregate.lowPerformer && summary.aggregate.lowPerformer.id;
  const winners = (summary.videos || []).filter(row => row.id !== lowPerformer && row.lowPerformer !== true && row.performance !== "LOWPERFORMER");
  if (winners.length < 3) throw new Error("at least three winning transcripts are required");
  if (dna.slug !== id) throw new Error("EDIT_DNA channel slug differs from requested channel");
  const beatThem = dna.originality && dna.originality.beatThem || [];
  if (!beatThem.length || beatThem.some(row => !row.weakness || !row.engineAnswer || !row.engineAnswer.length || !row.qualityBar)) throw new Error("each beat-them item needs a specific weakness, engine answer, and measurable quality bar");
  const summaryProof = proof(input.summary, "W42 competitor transcript and structure measures; marked low performer excluded");
  const visualProof = proof(input.visual, "W49 window-sampled measurements with detector caveats");
  const dnaProof = proof(input.editDna, "W49 edit DNA and measured weakness-to-craft quality bars");
  const packagingProof = proof(input.packaging, "Channel title formulas and package rules");
  const commentsProof = proof(input.comments, "W50 phrase-matched viewer rules, not verified claims");
  const briefProof = proof(input.brief, "Channel episode brief and editorial targets");
  const w37 = learningSources(root)[0], w48 = learningSources(root)[1];
  const narration = summary.proposedEDIT_DNA && summary.proposedEDIT_DNA.narration || {};
  const sample = {
    sections: winners.map(row => row.sections && row.sections.length).filter(Number.isFinite),
    sentences: winners.map(row => Number(row.sentenceLenMedian)).filter(Number.isFinite),
    titleLengths: winners.map(row => String(row.title || "").length),
    wpm: winners.map(row => Number(row.wpm)).filter(Number.isFinite),
    payoff: winners.map(row => Number(row.hookPayoffSec)).filter(Number.isFinite),
    loops: winners.map(row => row.openLoops && row.openLoops.length).filter(Number.isFinite),
  };
  const metrics = {
    "script.hook.firstStakeWords": metric("words", 18, 1, 30, [8,24], [summaryProof,briefProof], [], "hard", "Editorial target; first-stake word timing was not separately coded."),
    "script.hook.numberCount": metric("number mentions", 1, 0, 1, [0,1], [briefProof]),
    "script.hook.anatomyPass": metric("boolean", 1, 1, 1, [1,1], [summaryProof,briefProof]),
    "script.hook.titlePromiseOverlap": metric("ratio", .35, .15, 1, [.2,.8], [summaryProof,packagingProof]),
    "script.firstMechanismPayoffSec": metric("seconds", 120, 0, 180, [60,150], [summaryProof,briefProof], sample.payoff, "hard", "Target beats the winning-sample median; two competitor payoffs were estimated."),
    "script.rehookMaxGapSec": metric("seconds", 60, 35, 90, [45,75], [briefProof], [], "hard", "45–75 seconds is the episode brief recommendation, not a measured competitor distribution."),
    "script.openLoopCount": metric("loops", 4, 2, 6, [3,5], [summaryProof], sample.loops),
    "script.openLoopClosureRate": metric("ratio", 1, 1, 1, [1,1], [summaryProof,commentsProof]),
    "script.sectionCount": metric("sections", 8, 6, 10, [7,9], [summaryProof], sample.sections),
    "script.sectionMedianWords": metric("words", {range:[180,420]}, 80, 1200, [120,650], [summaryProof], [], "soft", "Competitor section boundaries are approximate."),
    "script.sentenceLengthMedianWords": metric("words", {range:[9,16]}, 5, 22, [8,17], [summaryProof,briefProof], sample.sentences),
    "script.sentenceLengthMaxWords": metric("words", 18, 1, Number(narration.sentenceLengthCeilingWords || 22), [8,Number(narration.sentenceLengthCeilingWords || 22)], [briefProof]),
    "script.spokenWpm": metric("words/minute", {range:narration.wpmRange || [135,150]}, 132, 158, narration.wpmRange || [135,150], [summaryProof,briefProof], sample.wpm, "hard", "Episode pace is measured from voice full-read timing; competitor WPM includes non-speech runtime."),
    "script.numbersAsNumerals": metric("numeral tokens", 0, 0, 0, [0,0], [w48]),
    "script.verifiedClaimCoverage": metric("ratio", 1, 1, 1, [1,1], [commentsProof,briefProof]),
    "script.endingTeasePresent": metric("boolean", 1, 1, 1, [0,1], [summaryProof,commentsProof], [], "soft"),
    "visual.firstPlaceLocatorSec": metric("seconds", 30, 0, 30, [0,30], [dnaProof], [], "hard", "W49 observed locators in one of nine sampled hooks; require one when a place is named."),
    "visual.numericCalloutSourceContext": metric("ratio", 1, 1, 1, [1,1], [dnaProof]),
    "visual.chartEvidenceChangeMaxGapSec": metric("seconds", 6, 0, 6, [0,6], [dnaProof]),
    "visual.factualEventSourceCoverage": metric("ratio", 1, 1, 1, [1,1], [dnaProof,commentsProof]),
    "visual.reconstructionLabelCoverage": metric("ratio", 1, 1, 1, [1,1], [dnaProof]),
    "visual.routeSupportCoverage": metric("ratio", 1, 1, 1, [1,1], [dnaProof,briefProof]),
    "visual.trackedAnnotationCoverage": metric("ratio", 1, 1, 1, [1,1], [dnaProof]),
    "visual.stockShare": metric("ratio", .25, 0, .35, [.1,.3], [dnaProof,commentsProof], [], "soft", "Fewer generic stock shots follows sampled generic establishing imagery; each shot still needs claim-specific fit."),
    "visual.textCardsPerMinute": metric("cards/minute", 6, 0, 24, [0,12], [visualProof], [], "soft", "Text cards were not classified; W49 says edge density is not OCR."),
    "visual.transitionsPerMinute": metric("transitions/minute", .5, 0, 1, [0,.75], [w37], [], "soft", "W49 transition types were unclassified; W37 channel cap is used."),
    "visual.musicChangesPerMinute": metric("changes/minute", .5, 0, 1, [0,.75], [w37], [], "soft", "W49 could not isolate music from mixed audio."),
    "visual.sfxPerMinute": metric("cues/minute", .8, .4, 1.2, [.4,1.2], [w37], [], "soft", "W37 engineering adaptive preset; competitor SFX were not classified."),
    "packaging.titleLengthChars": metric("characters", {range:[50,85]}, 35, 100, [50,90], [summaryProof,packagingProof], sample.titleLengths, "soft"),
    "packaging.titleFormulaConformance": metric("boolean", 1, 1, 1, [1,1], [packagingProof]),
    "packaging.thumbnailConceptCoverage": metric("ratio", 1, 1, 1, [1,1], [packagingProof]),
    "packaging.chaptersCoverage": metric("ratio", 1, 1, 1, [1,1], [packagingProof,summaryProof]),
  };
  const visualMetrics = sectionMap(visual);
  for (const [key,row] of Object.entries(visualMetrics.sections)) {
    row.provenance = [visualProof];
    metrics[key] = row;
  }
  const sourceBudgets={archival:.55,stock:.25,generated:.08,sot:.15,designed:.35,evidence:.75};
  for(const [name,cap] of Object.entries(sourceBudgets))metrics["visual.sourceClassShare."+name]=metric("share",{range:[0,cap]},0,cap,[0,cap],[dnaProof,visualProof],[],"hard","Channel source-class ceiling; W49 did not classify frame source classes.");
  const familyCaps={"map":.4,"chart":.4,"tracked-annotation":.35,"3d":.35,"diagram":.4,"stock-video":.35,"archival-still":.5,"text-card":.2};
  for(const [name,cap] of Object.entries(familyCaps))metrics["visual.familyShare."+name]=metric("share",{range:[0,cap]},0,cap,[0,cap],[dnaProof,visualProof],[],"hard","Treatment-family cap protects visual variety; competitor family census was not measured.");
  const profile = input.profile.value;
  const configured = profile.audience && Object.values(profile.audience).some(value => value != null && value !== "");
  const sourceEvidence = Object.values(input).map(row => proof(row,"hash-bound channel standards input")).concat([w37,w48]);
  const sourceClassMix = {archival:.55,stock:.25,generated:.08,sot:.15,designed:.35,evidence:.75};
  const adaptiveSections = {};
  for (const [key,row] of Object.entries(visual.aggregate || {})) {
    const section = visualMetrics.names[key];
    if (!section || !row.cutsPerMinute || !row.shotLenMedianAcrossVideosSec) continue;
    adaptiveSections[section] = {
      visual: {cutsPerMinute:[Math.max(4,row.cutsPerMinute.p25-2),Math.min(28,row.cutsPerMinute.p75+2)],minShotSec:Math.max(1.25,row.shotLenMedianAcrossVideosSec.p25*.75),maxShotSec:Math.min(14,row.shotLenMedianAcrossVideosSec.p75+2)},
      sourceClassMix: {...sourceClassMix},
    };
  }
  const doc = {
    schemaVersion:1, kind:"channel-quality-standards", version:1, status:"active", generatedAt:new Date().toISOString(),
    channel:{channelId:profile.channel_id || id,slug:id,name:profile.name || dna.channel || id,domainStrategy:profile.domain_strategy || profile.niche_id || null},
    audience:{profile:profile.audience || null,status:configured?"configured":"channel-profile-required",provenance:[proof(input.profile,"channel identity and audience profile"),proof(input.audience,"unset audience template is not evidence")]},
    sampleCounts:{winningTranscripts:winners.length,totalTranscripts:(summary.videos||[]).length,lowPerformersExcluded:(summary.videos||[]).length,visualVideos:(visual.perVideo||visual.videos||[]).length},
    sourceEvidence,metrics,beatThem:structuredClone(beatThem),
    packaging:{titleFormulas:findTitleFormulas(input.packaging.value),thumbnailRules:readRules(input.packaging.value,/thumbnail/i),chapterRules:readRules(input.packaging.value,/chapter/i)},
    antiTemplate:{windowEpisodes:5,maxNgramJaccard:.42,maxStructureSimilarity:.88,shingleWords:5,provenance:[summaryProof,commentsProof]},
    variation:{windowEpisodes:4,minimumDistinct:2,features:["hookDevice","sectionOrderVariant","visualOpener"],provenance:[summaryProof,dnaProof]},
    drift:{windowEpisodes:5,metrics:["script.spokenWpm","script.firstMechanismPayoffSec","visual.cutsPerMinute.body","visual.stockShare"]},
    variationRequirements:{
      hookDevice:{distinctWithinWindow:2,windowEpisodes:4},
      sectionOrderVariant:{distinctWithinWindow:2,windowEpisodes:4},
      visualOpener:{distinctWithinWindow:2,windowEpisodes:4},
    },
    evolution:{minimumSamples:{retentionVideos:5,retentionEvents:20,commentVideos:5,comments:100},preserveHistory:true},
    adaptiveContract:{sections:adaptiveSections},
    warnings:["W42 WPM includes pauses and non-speech runtime; two mechanism times are estimated.","W49 data is window-sampled; shot gaps are not true shot lengths; text and sound classifications remain unmeasured.","W50 comment categories are phrase matches, not verified audience judgments."],
  };
  validateChannelStandards(doc);
  return doc;
}

function readRules(markdown, pattern) {
  const lines=String(markdown).split(/\r?\n/), start=lines.findIndex(line=>/^#{1,3}\s+/i.test(line)&&pattern.test(line));
  if(start<0)return[];
  const out=[];
  for(const line of lines.slice(start+1)){if(/^#{1,3}\s+/.test(line))break;const value=line.replace(/^\s*[-*]\s*/,"").trim();if(value)out.push(value);}
  return out;
}

export function validateChannelStandards(doc) {
  const errors=[];
  if(doc?.schemaVersion!==1||doc?.kind!=="channel-quality-standards"||!doc.channel?.channelId||!doc.channel?.slug||!doc.channel?.name||!Number.isInteger(doc.version)||doc.version<1||!["active","superseded"].includes(doc.status)||!Number.isFinite(Date.parse(doc.generatedAt||"")))errors.push("versioned channel identity, status, and timestamp are required");
  if(!doc.audience||!["configured","channel-profile-required"].includes(doc.audience.status)||!Array.isArray(doc.audience.provenance)||!doc.audience.provenance.length)errors.push("audience identity and provenance are required");
  if(!doc.sampleCounts||!["winningTranscripts","totalTranscripts","lowPerformersExcluded","visualVideos"].every(key=>Number.isInteger(doc.sampleCounts[key])&&doc.sampleCounts[key]>=0))errors.push("sample counts are required");
  if(!Array.isArray(doc.sourceEvidence)||!doc.sourceEvidence.length||doc.sourceEvidence.some(source=>!source.path||!/^[a-f0-9]{64}$/i.test(source.sha256||"")||!source.claim))errors.push("hash-bound channel source evidence is required");
  if(!doc.metrics||Object.keys(doc.metrics).length<20)errors.push("metrics are incomplete");
  for(const [name,row] of Object.entries(doc.metrics||{})){
    if(!row.unit||!row.competitorDistribution||!["p25","median","p75","n","status"].every(key=>Object.hasOwn(row.competitorDistribution,key))||!Number.isInteger(row.competitorDistribution?.n)||row.competitorDistribution.n<0||!["measured","not_measured"].includes(row.competitorDistribution.status))errors.push(name+": competitor quartiles/status required");
    if(!Object.hasOwn(row,"target")||!row.hardGate||!row.variationBand||!row.provenance?.length||typeof row.note!=="string")errors.push(name+": target, hard floor/ceiling, variation band, note, and provenance required");
    for(const key of ["p25","median","p75"])if(row.competitorDistribution&&row.competitorDistribution[key]!==null&&!Number.isFinite(Number(row.competitorDistribution[key])))errors.push(name+": competitor "+key+" must be numeric or null");
    if(row.competitorDistribution?.status==="measured"&&["p25","median","p75"].some(key=>row.competitorDistribution[key]===null))errors.push(name+": measured distribution requires all quartiles");
    if(row.competitorDistribution?.status==="measured"&&(Number(row.competitorDistribution.p25)>Number(row.competitorDistribution.median)||Number(row.competitorDistribution.median)>Number(row.competitorDistribution.p75)))errors.push(name+": competitor quartiles are not ordered");
    if(!Number.isFinite(Number(row.hardGate?.floor))||!Number.isFinite(Number(row.hardGate?.ceiling))||Number(row.hardGate.floor)>Number(row.hardGate.ceiling))errors.push(name+": hard gate invalid");
    if(!Number.isFinite(Number(row.variationBand?.floor))||!Number.isFinite(Number(row.variationBand?.ceiling))||Number(row.variationBand.floor)>Number(row.variationBand.ceiling))errors.push(name+": variation band invalid");
    if(row.target&&typeof row.target==="object"&&(!Array.isArray(row.target.range)||row.target.range.length!==2||!row.target.range.every(Number.isFinite)||row.target.range[0]>row.target.range[1]))errors.push(name+": target range invalid");
    if(!["hard","soft"].includes(row.hardness)||row.provenance.some(source=>!source.path||!/^[a-f0-9]{64}$/i.test(source.sha256||"")||!source.claim))errors.push(name+": hardness/provenance invalid");
  }
  if(!doc.beatThem?.length||doc.beatThem.some(row=>!row.weakness||!row.engineAnswer?.length||!row.qualityBar))errors.push("beat-them entries need weakness, answer, and quality bar");
  if(!doc.packaging||!Array.isArray(doc.packaging.titleFormulas)||!Array.isArray(doc.packaging.thumbnailRules)||!Array.isArray(doc.packaging.chapterRules))errors.push("title, thumbnail, and chapter packaging rules are required");
  if(!doc.antiTemplate||!Number.isInteger(doc.antiTemplate.windowEpisodes)||!Number.isFinite(doc.antiTemplate.maxNgramJaccard)||!Number.isFinite(doc.antiTemplate.maxStructureSimilarity)||!Array.isArray(doc.antiTemplate.provenance)||!doc.antiTemplate.provenance.length)errors.push("anti-template similarity thresholds and provenance are required");
  if(!doc.variation||!Number.isInteger(doc.variation.windowEpisodes)||!Number.isInteger(doc.variation.minimumDistinct)||!Array.isArray(doc.variation.features)||!doc.variation.features.length||!Array.isArray(doc.variation.provenance)||!doc.variation.provenance.length)errors.push("episode variation features and provenance are required");
  for(const feature of doc.variation?.features||[]){const requirement=doc.variationRequirements?.[feature];if(!requirement||!Number.isInteger(requirement.distinctWithinWindow)||!Number.isInteger(requirement.windowEpisodes)||requirement.distinctWithinWindow<2||requirement.windowEpisodes<2)errors.push(feature+": explicit rolling variation requirement is required");}
  if(!doc.drift||!Number.isInteger(doc.drift.windowEpisodes)||!Array.isArray(doc.drift.metrics)||!doc.drift.metrics.length)errors.push("rolling drift metrics are required");
  if(!doc.evolution?.minimumSamples||!["retentionVideos","retentionEvents","commentVideos","comments"].every(key=>Number.isInteger(doc.evolution.minimumSamples[key])&&doc.evolution.minimumSamples[key]>0)||doc.evolution.preserveHistory!==true)errors.push("sample-gated standards evolution is required");
  if(!doc.adaptiveContract?.sections||!doc.antiTemplate||!doc.variation||!doc.drift||!doc.variationRequirements||!doc.evolution)errors.push("adaptive, anti-template, variation, drift, and evolution are required");
  if(errors.length)throw new Error("channel standards invalid:\n- "+errors.join("\n- "));
  return true;
}

export function resolveChannelStandardsPath(root, profile={}) {
  const configured=profile.channel_standards_file||profile.channelStandardsFile, channel=slug(profile.channel_id||profile.channel_slug||profile.slug);
  if(!configured&&!channel)return null;
  const file=path.resolve(root,configured||path.join("research","channels",channel,"channel_standards.json"));
  if(!file.startsWith(path.resolve(root)+path.sep))throw new Error("channel standards path escapes project root");
  return file;
}

export function loadChannelStandards(root,profile,{required=false}={}) {
  if(!profile?.channel_id&&!profile?.channel_standards_file&&!profile?.channelStandardsFile)return null;
  const file=resolveChannelStandardsPath(root,profile);
  if(!fs.existsSync(file)){if(required)throw new Error("channel standards missing for "+profile.channel_id+"; generate channel-owned standards before production");return null;}
  const bytes=fs.readFileSync(file),doc=readJson(file);
  validateChannelStandards(doc);
  // A channel's research folder may be named for its niche (research/channels/<niche>/) while its
  // profile carries the channel id; either identity binds the standards to this channel.
  const owners=new Set([doc.channel.slug,doc.channel.channelId].filter(Boolean).map(slug));
  if(profile.channel_id&&!owners.has(slug(profile.channel_id)))throw new Error("channel standards belong to a different channel");
  return Object.assign({},doc,{__file:path.relative(root,file).replaceAll("\\","/"),__sha256:hash(bytes)});
}

function range(target) { return Number.isFinite(Number(target))?[Number(target),Number(target)]:Array.isArray(target?.range)?target.range.map(Number):null; }
function inBand(value,lo,hi) { return Number.isFinite(Number(value))&&Number(value)>=Number(lo)-1e-6&&Number(value)<=Number(hi)+1e-6; }
function result(name,value,standard,deferred=false) {
  if(value==null||!Number.isFinite(Number(value)))return{name,value:null,status:deferred?"deferred":"missing"};
  const target=range(standard.target),pass=inBand(value,standard.hardGate.floor,standard.hardGate.ceiling),varied=inBand(value,standard.variationBand.floor,standard.variationBand.ceiling),aimed=!target||inBand(value,target[0],target[1]);
  return{name,value:round(value),unit:standard.unit,hardGate:standard.hardGate,target:standard.target,variationBand:standard.variationBand,status:!pass?"hard-fail":!varied?"variation-fail":!aimed?"soft-warn":"pass"};
}

function phrasePosition(text,phrase) { const all=words(text).join(" "),part=words(phrase).join(" ");if(!part)return null;const at=all.indexOf(part);return at<0?null:all.slice(0,at).split(/\s+/).filter(Boolean).length+part.split(" ").length; }
function overlap(a,b) { const stop=new Set(["the","and","that","with","from","this","they","their","have","what","when","where","into","about","over","then","than","your","are","but","not","how","why","who","which"]);const x=new Set(words(a).filter(v=>v.length>2&&!stop.has(v))),y=new Set(words(b).filter(v=>v.length>2&&!stop.has(v)));if(!x.size||!y.size)return 0;const common=[...x].filter(v=>y.has(v)).length;return common/(x.size+y.size-common); }
const marker = row => row.chapterStart===true||row.sectionStart===true||row.isSectionStart===true;
const roles = rows => rows.filter(marker).map(row=>String(row.sectionRole||row.role||row.kind||row.id||"section").toLowerCase());
const metadata = doc => doc.channelStandards||doc.standards||{};

// An explicit next-episode cue spoken in the final beat is an ending tease even when the author did not flag it
// (Video 1's recorded ending "In the next story, we follow another American river..." was reported absent, 2026-09-26).
const NEXT_EPISODE_CUE=/\b(?:in|on)\s+(?:the|our)\s+next\s+(?:story|episode|video|film|chapter)\b|\bnext\s+(?:time|week)\s+(?:we|on)\b|\bcoming\s+up\s+next\b/i;
// One counter for the hook number standard, shared by the writers' room hook lab (2026-10-22: the hook lab locked openings
// with several numbers that no revision could remove).
export function hookNumberMentions(text){return (String(text??"").match(/\b\d+(?:[.,]\d+)?\b|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|billion)\b/gi)||[]).length;}
export function evaluateScriptStandards({standards,scriptText="",narrationText="",beatsDoc={},sourcesDoc={},title="",deferMeasuredWpm=true,deferPackaging=false,transcript=null}={}) {
  const spokenWords=transcript?transcriptWords(transcript):[];
  const beats=Array.isArray(beatsDoc)?beatsDoc:beatsDoc.beats||[],meta=metadata(beatsDoc),hook=meta.hook||beatsDoc.hook||{};
  const hookBeats=beats.filter(row=>/hook|cold.open/i.test(String(row.section||row.sectionName||row.role||""))),opening=hookBeats.length?hookBeats:beats.slice(0,3);
  const hookText=opening.map(row=>row.narration||"").join(" "),spoken=narrationText||beats.map(row=>row.narration||"").join(" ");
  const sentenceSizes=String(spoken).replace(/(?:\r?\n)+/g," ").split(/(?<=[.!?])\s+/).map(row=>words(row).length).filter(Boolean);
  const sectionSizes=[];let section=[];
  for(const beat of beats){if(marker(beat)&&section.length){sectionSizes.push(section.length);section=[];}section.push(...words(beat.narration));}if(section.length)sectionSizes.push(section.length);
  const factual=beats.filter(row=>row.factual===true||row.claimType==="factual"||Array.isArray(row.factualClaims)||Array.isArray(row.sourceIds));
  const sourceIds=new Set((sourcesDoc.sources||[]).map(row=>row.id)),covered=factual.filter(row=>row.sourceIds?.length&&row.sourceIds.every(id=>sourceIds.has(id)));
  const loops=meta.openLoops||beatsDoc.openLoops||[],index=new Map(beats.map((row,i)=>[String(row.id),i]));
  const closed=loops.filter(row=>{const from=index.get(String(row.openBeatId||row.openedAtBeatId)),to=index.get(String(row.payoffBeatId||row.closedAtBeatId));return Number.isInteger(from)&&Number.isInteger(to)&&to>from;});
  const beatStart=row=>index.has(String(row.beatId))?beats.slice(0,index.get(String(row.beatId))).reduce((sum,item)=>sum+Number(item.approxDurationSec||0),0):null;
  // Spoken time of the anchor when the S05 transcript is supplied (beat-start timing overstated gaps); else beat start.
  // Anchors resolve in beat order, each searched from the previous anchor's spoken time (author duration estimates can
  // overrun the recording, so a beat-start window missed them; Video 1, 2026-09-27).
  const rehookRows=(meta.rehooks||beats.filter(row=>row.rehook).map(row=>({beatId:row.id}))).slice().sort((a,b)=>(index.get(String(a.beatId))??0)-(index.get(String(b.beatId))??0));
  let spokenCursor=0;const spokenRehook=new Map();
  if(spokenWords.length)for(const row of rehookRows){if(!row.anchor)continue;const at=spokenAtSec(spokenWords,row.anchor,{fromSec:spokenCursor});if(at!=null){spokenRehook.set(row,at);spokenCursor=at;}}
  const times=rehookRows.map(row=>Number.isFinite(Number(row.timeSec))?Number(row.timeSec):spokenRehook.has(row)?spokenRehook.get(row):index.has(String(row.beatId))?beats.slice(0,index.get(String(row.beatId))).reduce((sum,item)=>sum+Number(item.approxDurationSec||0),0):null).filter(Number.isFinite).sort((a,b)=>a-b); // declaration order must not change the measured gap
  const gap=times.length>1?Math.max(...times.slice(1).map((value,i)=>value-times[i])):null;
  const payoffId=meta.firstMechanismPayoffBeatId||beatsDoc.firstMechanismPayoffBeatId,payoffIndex=index.get(String(payoffId||""));
  // Payoff time is where its anchor is spoken when the S05 transcript is supplied (beat starts vary by authoring run).
  const payoffAnchor=meta.firstMechanismPayoffAnchor||beatsDoc.firstMechanismPayoffAnchor,spokenPayoff=spokenWords.length&&payoffAnchor?spokenAtSec(spokenWords,payoffAnchor):null;
  const payoff=spokenPayoff!=null?spokenPayoff:Number.isInteger(payoffIndex)?beats.slice(0,payoffIndex).reduce((sum,row)=>sum+Number(row.approxDurationSec||0),0):Number(beatsDoc.firstMechanismPayoffSec);
  const contradiction=phrasePosition(hookText,hook.physicalContradictionPhrase||hook.contradictionPhrase),stake=phrasePosition(hookText,hook.stakePhrase),maxStake=standards.metrics["script.hook.firstStakeWords"].hardGate.ceiling;
  const anatomy=contradiction!=null&&stake!=null&&contradiction<=maxStake&&stake<=maxStake,promise=hook.promisePhrase||meta.promisePhrase||"";
  const fullRead=Number(meta.voiceMeasurement?.fullReadWpm||beatsDoc.voiceMeasurement?.fullReadWpm||NaN),sectionCount=Math.max(roles(beats).length,sectionSizes.length);
  const observed={
    "script.hook.firstStakeWords":stake,"script.hook.numberCount":hookNumberMentions(hookText),
    "script.hook.anatomyPass":anatomy?1:0,"script.hook.titlePromiseOverlap":overlap(promise,title),
    "script.firstMechanismPayoffSec":Number.isFinite(payoff)?payoff:null,"script.rehookMaxGapSec":gap,
    "script.openLoopCount":loops.length,"script.openLoopClosureRate":loops.length?closed.length/loops.length:0,
    "script.sectionCount":sectionCount,"script.sectionMedianWords":percentile(sectionSizes,.5),
    "script.sentenceLengthMedianWords":percentile(sentenceSizes,.5),"script.sentenceLengthMaxWords":sentenceSizes.length?Math.max(...sentenceSizes):null,
    "script.spokenWpm":Number.isFinite(fullRead)?fullRead:null,"script.numbersAsNumerals":(spoken.match(/\b\d+(?:[.,]\d+)?\b/g)||[]).length,
    "script.verifiedClaimCoverage":factual.length?covered.length/factual.length:0,
    "script.endingTeasePresent":meta.ending?.nextEpisodeTeaseBeatId||meta.ending?.teaseBeatId||beats.at(-1)?.nextEpisodeTease||NEXT_EPISODE_CUE.test(String(beats.at(-1)?.narration||""))?1:0,
    "packaging.titleLengthChars":title?String(title).length:null,
    "packaging.titleFormulaConformance":titleFormulaMatch(title)?1:0,
    "packaging.thumbnailConceptCoverage":Number(meta.packaging?.thumbnailConceptCoverage??NaN),
    "packaging.chaptersCoverage":Number(meta.packaging?.chaptersCoverage??NaN),
  };
  const errors=[],warnings=[],metrics={};
  for(const [name,value] of Object.entries(observed)){const standard=standards.metrics[name];if(!standard)continue;const deferred=deferMeasuredWpm&&name==="script.spokenWpm"||deferPackaging&&["packaging.thumbnailConceptCoverage","packaging.chaptersCoverage"].includes(name);const row=result(name,value,standard,deferred);metrics[name]=row;if(["hard-fail","variation-fail"].includes(row.status)||(row.status==="missing"&&standard.hardness==="hard"))errors.push(name+": "+(value??"missing")+" outside channel hard/variation band");else if(["soft-warn","deferred","missing"].includes(row.status))warnings.push(name+": "+row.status);}
  if(!promise)errors.push("hook metadata must declare promisePhrase");
  if(!anatomy)errors.push("hook needs a physical contradiction and stake phrase in the first "+maxStake+" words");
  return{ok:!errors.length,errors,warnings,observed,metrics,structureFingerprint:roles(beats).map(slug).join(">"),counts:{beats:beats.length,sources:sourcesDoc.sources?.length||0,factualBeats:factual.length,supportedFactualBeats:covered.length,openLoops:loops.length,closedLoops:closed.length,sections:sectionCount},variation:{hookDevice:String(meta.hookDevice||hook.device||opening[0]?.hookDevice||""),sectionOrderVariant:String(meta.sectionOrderVariant||roles(beats).join(">")),visualOpener:""}};
}

function titleFormulaMatch(title) {
  const text=String(title||"").toLowerCase();
  return (/\bhow\b/.test(text)&&/\b(built|made|created|engineered|buried)\b/.test(text)&&/\b(across|inside|under|through|desert|mountain|river|sea|dam|wall|plant)\b/.test(text))
    || (/\b(how|built|engineers?)\b/.test(text)&&/\b(broke|lost|failed|collapse|minutes|months|years|days)\b/.test(text))
    || (/\b(what happened|nobody knows|can't|cannot|neither|wrong)\b/.test(text)&&/\b(but|and|either|result|water|fix|tear|unreal)\b/.test(text));
}

export function evaluatePackagingStandards({standards,titleVariants=[],thumbnailManifest={},chapterManifest=[],youtubeText=""}={}) {
  const titles=titleVariants.map(value=>String(value||"")).filter(Boolean),thumbnailRows=Array.isArray(thumbnailManifest.thumbnails)?thumbnailManifest.thumbnails:[];
  const chapterLines=String(youtubeText).split(/\r?\n/).filter(line=>/^(?:\d+:)?\d+:\d{2}\s+\S/.test(line));
  const coverage=chapterManifest.length?Math.min(1,chapterLines.length/chapterManifest.length):0;
  const observed={
    "packaging.titleLengthChars":titles.length?titles[0].length:null,
    "packaging.titleFormulaConformance":titles.length&&titles.every(titleFormulaMatch)?1:0,
    "packaging.thumbnailConceptCoverage":thumbnailRows.length?new Set(thumbnailRows.map(row=>row.concept)).size/3:0,
    "packaging.chaptersCoverage":coverage,
  },metrics={},errors=[],warnings=[];
  for(const [name,value] of Object.entries(observed)){
    const standard=standards.metrics[name],row=result(name,value,standard);
    metrics[name]=row;
    if(["hard-fail","variation-fail"].includes(row.status)||(row.status==="missing"&&standard.hardness==="hard"))errors.push(name+": missing/outside hard or variation band");
    else if(["soft-warn","missing"].includes(row.status))warnings.push(name+": "+row.status);
  }
  const thumbnailFiles=thumbnailRows.map(row=>row.path).filter(Boolean);
  if(thumbnailFiles.length!==3||new Set(thumbnailFiles).size!==3)errors.push("thumbnail concept package must bind three distinct variant files");
  return{ok:!errors.length,errors,warnings,observed,metrics,thumbnailConcepts:thumbnailRows.map(row=>row.concept),chapterCount:chapterManifest.length};
}

function shingles(text,n) { const stop=new Set(["the","and","that","with","from","this","they","their","was","were","have","what","when","where","into","about","over","under","then","than","your","you","for","are","but","not","one"]),row=words(text).filter(value=>!stop.has(value)),out=new Set();for(let i=0;i<=row.length-n;i++)out.add(row.slice(i,i+n).join(" "));return out; }
function jaccard(a,b) { if(!a.size&&!b.size)return 1;let same=0;for(const value of a)if(b.has(value))same++;return same/Math.max(1,a.size+b.size-same); }
function sequenceSimilarity(a,b) { const x=String(a||"").split(">"),y=String(b||"").split(">"),row=Array.from({length:y.length+1},(_,i)=>i);for(let i=1;i<=x.length;i++){let prev=row[0];row[0]=i;for(let j=1;j<=y.length;j++){const old=row[j];row[j]=Math.min(row[j]+1,row[j-1]+1,prev+(x[i-1]===y[j-1]?0:1));prev=old;}}return 1-row[y.length]/Math.max(x.length,y.length,1); }
function pastScripts(root,episode) { const dir=path.join(root,"scripts");if(!fs.existsSync(dir))return[];const current=Number(String(episode).slice(2));return fs.readdirSync(dir,{withFileTypes:true}).filter(row=>row.isDirectory()&&/^EP\d{3}$/i.test(row.name)&&Number(row.name.slice(2))<current).sort((a,b)=>Number(a.name.slice(2))-Number(b.name.slice(2))).map(row=>{try{const text=fs.readFileSync(path.join(dir,row.name,"script.md"),"utf8"),doc=readJson(path.join(dir,row.name,"beats.json"));return{episode:row.name,text,fingerprint:roles(doc.beats||[]).map(slug).join(">")};}catch{return null;}}).filter(Boolean);}

export function auditScriptSimilarity({root=process.cwd(),episode,scriptText,structureFingerprint,standards}={}) {
  const count=Number(standards.antiTemplate.shingleWords||5),current=shingles(scriptText,count),prior=pastScripts(root,episode).slice(-standards.antiTemplate.windowEpisodes);
  const comparisons=prior.map(row=>({episode:row.episode,ngramJaccard:round(jaccard(current,shingles(row.text,count))),structureSimilarity:round(sequenceSimilarity(structureFingerprint,row.fingerprint))}));
  const errors=[];for(const row of comparisons){if(row.ngramJaccard>standards.antiTemplate.maxNgramJaccard)errors.push(row.episode+": n-gram overlap exceeds channel maximum");if(row.structureSimilarity>standards.antiTemplate.maxStructureSimilarity)errors.push(row.episode+": structure similarity exceeds channel maximum");}
  return{ok:!errors.length,errors,comparisons};
}

function family(row) { const text=(String(row.treatmentId||"")+" "+String(row.treatment||"")+" "+String(row.family||"")+" "+String(row.productionClass||"")+" "+String(row.assetClass||"")).toLowerCase();return/map|locator|route/.test(text)?"map":/chart|plot|graph/.test(text)?"chart":/tracked.annotation/.test(text)?"tracked-annotation":/diagram|schematic/.test(text)?"diagram":/3d|cutaway|cross.section/.test(text)?"3d":/stock/.test(text)?"stock-video":/still|archival/.test(text)?"archival-still":/text.card/.test(text)?"text-card":String(row.treatmentId||row.family||"unknown"); }
function className(row) { const text=(String(row.tier||"")+" "+String(row.productionClass||"")+" "+String(row.treatmentClass||"")).toLowerCase();return/archiv|historical/.test(text)?"archival":/stock/.test(text)?"stock":/generated|ai.image/.test(text)?"generated":/designed|motion.graphic|map|chart|diagram|object.3d/.test(text)?"designed":/evidence.card/.test(text)?"evidence":/sot|interview/.test(text)?"sot":""; }
export function sectionName(time,duration) { return time<30?"hook_0_30s":time<120?"build_30_120s":time>=duration-60?"final_60s":"body"; }

export function evaluateVisualStandards({standards,plan={},storyboard={},reviewPass=null,phase="storyboard",beatsDoc={}}={}) {
  const duration=Number(storyboard.durationSec||plan.durationSec||0),planned=phase==="plan",locked=phase==="lock";
  const lockedRows=(storyboard.beats||[]).flatMap(beat=>{
    const rows=Array.isArray(beat.segments)&&beat.segments.length?beat.segments.map(segment=>({...segment.media,beatId:beat.id,beat,segment})): [{...(beat.media||{}),beatId:beat.id,beat}];
    return rows.filter(row=>row&&row.mediaType!="audio").map(row=>({lane:"visual-primary",outcome:"selected",...row,timelineStartSec:Number(row.timelineStartSec??row.segment?.timelineStartSec??row.beat?.timelineStartSec),timelineEndSec:Number(row.timelineEndSec??row.segment?.timelineEndSec??row.beat?.timelineEndSec)}));
  }).sort((a,b)=>Number(a.timelineStartSec)-Number(b.timelineStartSec));
  const candidates=locked?lockedRows:(plan.items||[]).filter(row=>row.lane==="visual-primary"&&(planned||["selected","generated-selected","designed-selected","owned-selected"].includes(row.outcome))),seenAllocations=new Set(),primary=candidates.filter(row=>{if(locked||!planned)return true;const key=String(row.allocationId||row.beatId||`${row.timelineStartSec}:${row.timelineEndSec}`);if(seenAllocations.has(key))return false;seenAllocations.add(key);return true;}).sort((a,b)=>Number(a.timelineStartSec)-Number(b.timelineStartSec));
  const errors=[],warnings=[],metrics={},storyboardErrors=[];
  const observed={},keys=["hook_0_30s","build_30_120s","body","final_60s"];
  for(const key of keys){const start=key==="hook_0_30s"?0:key==="build_30_120s"?30:key==="final_60s"?Math.max(0,duration-60):120,end=key==="hook_0_30s"?Math.min(30,duration):key==="build_30_120s"?Math.min(120,duration):key==="final_60s"?duration:Math.max(120,duration-60),rows=primary.filter(row=>Number(row.timelineStartSec)>=start&&Number(row.timelineStartSec)<end);observed["visual.cutsPerMinute."+key]=rows.filter(row=>Number(row.timelineStartSec)>start+.05).length*60/Math.max(1,end-start);observed["visual.shotLengthSec."+key]=percentile(rows.map(row=>Number(row.timelineEndSec)-Number(row.timelineStartSec)),.5);}
  const classes=planned?[]:primary.map(className).filter(Boolean),counts=Object.fromEntries([...new Set(classes)].map(name=>[name,classes.filter(value=>value===name).length]));
  observed["visual.stockShare"]=classes.length?(counts.stock||0)/classes.length:null;
  const treatmentFamilies=planned?[]:primary.map(family),familyDenominator=Math.max(1,primary.length);
  for(const name of Object.keys(standards.metrics).filter(key=>key.startsWith("visual.sourceClassShare."))){
    const type=name.split(".").at(-1);observed[name]=classes.length?(counts[type]||0)/classes.length:null;
  }
  for(const name of Object.keys(standards.metrics).filter(key=>key.startsWith("visual.familyShare."))){
    const type=name.slice("visual.familyShare.".length);observed[name]=planned?null:treatmentFamilies.filter(value=>value===type).length/familyDenominator;
  }
  const beats=storyboard.beats||[],sceneRows=[...beats,...(storyboard.editorialScenes||[])],all=sceneRows.flatMap(scene=>{
    const rows=Array.isArray(scene.segments)&&scene.segments.length?scene.segments.map(segment=>({...segment.media,segment})): [{...(scene.media||{})}];
    return rows.filter(row=>row&&row.mediaType!=="audio").map(row=>({...scene,...row,id:scene.id,media:row,timelineStartSec:Number(row.timelineStartSec??row.segment?.timelineStartSec??scene.timelineStartSec),timelineEndSec:Number(row.timelineEndSec??row.segment?.timelineEndSec??scene.timelineEndSec)}));
  }),media=all.map(row=>row.media),families=media.map(family);
  const reviewedBeats=new Map((reviewPass?.verdicts||[]).map(row=>[String(row.beat),row.verdict]));
  let factual=0,covered=0,recon=0,labelled=0,charts=0,chartCited=0,maps=0,routeClaims=0,routeSupported=0,trackedClaims=0,trackedSupported=0,text=0,transitions=sceneRows.filter(scene=>scene.transition&&!/cut/i.test(String(scene.transition.kind||scene.transition))).length,maxChartGap=0;
  for(let i=0;i<media.length;i++){
    const row=media[i],scene=all[i],sources=row.sourceIds||row.evidenceSources||scene.sourceIds||scene.evidenceSources||[],kind=families[i];
    if(row.text||row.onScreenText||row.titleCard)text++;
    if(scene.factual===true||scene.claimType==="factual"||scene.evidenceBearing){factual++;if(sources.length)covered++;}
    if(kind==="3d"){recon++;if(/illustrative reconstruction/i.test(String(row.label||row.reconstructionLabel||row.onScreenText||"")))labelled++;}
    if(kind==="chart"){
      charts++;
      const chartContext=row.chartContext||scene.chartContext||{};
      if((row.source||chartContext.source)&&(row.date||chartContext.date)&&(row.units||row.unit||chartContext.units)&&(row.definition||row.metricDefinition||chartContext.definition))chartCited++;
      const changes=row.evidenceChanges||row.valueReveals||row.treatmentParams?.evidenceChanges||scene.evidenceChanges||[];
      const sorted=[...changes].map(Number).sort((a,b)=>a-b),span=Number.isFinite(Number(row.timelineStartSec))&&Number.isFinite(Number(row.timelineEndSec))?Number(row.timelineEndSec)-Number(row.timelineStartSec):Number(scene.durationSec||row.durationSec||0);
      if(changes.some(value=>!Number.isFinite(Number(value))||Number(value)<0||Number(value)>span))storyboardErrors.push(`${scene.id||row.beatId}: chart evidence changes must be finite offsets inside the locked hold`);
      if(span>6){if(sorted.length){let previous=0;for(const at of sorted)maxChartGap=Math.max(maxChartGap,at-previous);maxChartGap=Math.max(maxChartGap,span-sorted.at(-1));}else maxChartGap=Math.max(maxChartGap,span);}
    }
    const route=kind==="map"&&(scene.routeClaim===true||row.routeClaim===true||/route|distance|from .* to /i.test(String(scene.claim||row.claim||"")));
    if(route){
      routeClaims++;
      const params=row.treatmentParams||row.params||scene.treatmentParams||scene.params||{};
      const origin=row.origin||scene.origin||row.routeEndpoints?.origin||scene.routeEndpoints?.origin;
      const destination=row.destination||scene.destination||row.routeEndpoints?.destination||scene.routeEndpoints?.destination;
      const boundRoute=row.treatmentId==="map-route"&&Array.isArray(params.coordinates)&&params.coordinates.length>=2&&
        String(params.startLabel||"").trim().toLowerCase()===String(origin||"").trim().toLowerCase()&&
        String(params.endLabel||"").trim().toLowerCase()===String(destination||"").trim().toLowerCase()&&
        String(params.attribution||"").trim().length>0;
      if(boundRoute||(origin&&destination&&row.direction&&row.labelsBound===true)||(origin&&destination&&scene.direction&&scene.labelsBound===true))routeSupported++;
      else storyboardErrors.push(`${scene.id||row.beatId}: route claim must bind ordered origin and destination labels to a source-attributed map-route treatment`);
    }
    const tracked=kind==="tracked-annotation"||scene.trackedClaim===true||row.trackedClaim===true;
    if(tracked){
      trackedClaims++;
      const annotation=row.trackedAnnotation||scene.trackedAnnotation||{},params=row.treatmentParams||row.params||scene.treatmentParams||scene.params||{};
      const keyframes=Array.isArray(params.keyframes)?params.keyframes:[];
      const keyframePoints=keyframes.filter(frame=>Number.isFinite(Number(frame.x))&&Number.isFinite(Number(frame.y)));
      const label=String(params.label||row.label||scene.label||""),style=String(params.style||"");
      const target=annotation.targetId||row.annotationTargetId||scene.annotationTargetId||"";
      const beatId=String(scene.id||row.beatId||"");
      if(target&&label&&["ring","bracket","label-follow","spotlight"].includes(style)&&keyframePoints.length>=2&&reviewedBeats.get(beatId)==="PASS")trackedSupported++;
    }
    if(kind==="map")maps++;
  }
  observed["visual.factualEventSourceCoverage"]=factual?covered/factual:null;
  observed["visual.reconstructionLabelCoverage"]=recon?labelled/recon:1;
  observed["visual.numericCalloutSourceContext"]=charts?chartCited/charts:1;
  observed["visual.chartEvidenceChangeMaxGapSec"]=maxChartGap;
  observed["visual.routeSupportCoverage"]=routeClaims?routeSupported/routeClaims:1;
  observed["visual.trackedAnnotationCoverage"]=trackedClaims?trackedSupported/trackedClaims:1;
  observed["visual.textCardsPerMinute"]=duration?text*60/duration:null;
  observed["visual.transitionsPerMinute"]=duration?transitions*60/duration:null;
  observed["visual.musicChangesPerMinute"]=duration?(storyboard.audioAllocations||[]).filter(row=>row.kind==="music-change"||row.eventType==="music-change").length*60/duration:0;
  observed["visual.sfxPerMinute"]=duration?(storyboard.audioAllocations||[]).filter(row=>row.kind==="sfx"||row.eventType==="sfx").length*60/duration:0;
  const namedPlaces=all.map((beat,index)=>({beat,index,media:beat.media||{},at:Number(beat.timelineStartSec||0)})).filter(row=>Boolean(String(row.beat.namedPlace||row.media.namedPlace||row.beat.placeClaim||row.media.placeClaim||"").trim()));
  const locatorTimes=all.filter(row=>row.treatmentId==="map-locator"||row.catalogTreatmentId==="map-locator").map(row=>Number(row.timelineStartSec||0)).sort((a,b)=>a-b);
  observed["visual.firstPlaceLocatorSec"]=namedPlaces.length?(locatorTimes.length?Math.max(0,locatorTimes[0]-namedPlaces[0].at):null):null;
  for(const beat of beats){
    const mediaRows=[beat.media,...(beat.segments||[]).map(segment=>segment.media)].filter(Boolean);
    for(const row of mediaRows){
      const start=Number(row.timelineStartSec??beat.timelineStartSec),end=Number(row.timelineEndSec??beat.timelineEndSec),span=end-start;
      if((row.evidenceBearing===true||beat.evidenceBearing===true)&&row.mediaType==="image"&&span>6){
        const changes=row.evidenceChanges||beat.evidenceChanges||[];
        const sorted=[...changes].map(Number).sort((a,b)=>a-b);
        let maxGap=sorted.length?Math.max(sorted[0],...sorted.slice(1).map((at,index)=>at-sorted[index]),span-sorted.at(-1)):span;
        if(sorted.some(at=>!Number.isFinite(at)||at<0||at>span)||maxGap>6)storyboardErrors.push(`${beat.id}: static evidence must refresh at least every 6 seconds within its locked hold`);
      }
    }
  }
  if(locked)for(const row of primary){
    const span=Number(row.timelineEndSec)-Number(row.timelineStartSec),key=sectionName(Number(row.timelineStartSec),duration),band=standards.metrics[`visual.shotLengthSec.${key}`]?.hardGate;
    if(band&&(!Number.isFinite(span)||span<Number(band.floor)||span>Number(band.ceiling)))storyboardErrors.push(`${row.beatId||row.id}: locked shot length ${Number.isFinite(span)?span.toFixed(2):"invalid"}s is outside the ${key} hard band ${band.floor}-${band.ceiling}s`);
  }
  const audioRows=storyboard.audioAllocations||[], audioById=new Map(audioRows.map(row=>[String(row.allocationId||row.id||""),row]).filter(([id])=>id));
  const audioKind=row=>String(row?.kind||row?.eventType||row?.mediaType||row?.type||"").toLowerCase();
  const audioAtSeam=(id,seamSec)=>{const row=audioById.get(String(id||""));if(!row||!/(?:sfx|accent|transition)/.test(audioKind(row)))return false;const start=Number(row.timelineStartSec??row.startSec),end=Number(row.timelineEndSec??row.endSec);return Number.isFinite(start)&&Number.isFinite(end)&&end>=seamSec-1.5&&start<=seamSec+1.5;};
  const referencedAccents=new Set();
  const canonicalBeats=Array.isArray(beatsDoc)?beatsDoc:(beatsDoc.beats||[]),canonicalMeta=metadata(beatsDoc),canonicalPayoffIds=new Set();
  const addPayoffId=value=>{if(value!=null&&String(value).trim())canonicalPayoffIds.add(String(value));};
  addPayoffId(canonicalMeta.firstMechanismPayoffBeatId||beatsDoc.firstMechanismPayoffBeatId);
  for(const loop of canonicalMeta.openLoops||beatsDoc.openLoops||[])addPayoffId(loop.payoffBeatId||loop.closedAtBeatId);
  for(const sourceBeat of canonicalBeats)if(sourceBeat.payoff===true||sourceBeat.payoffBeat===true||/^(?:payoff|mechanism-payoff|turn-payoff)$/i.test(String(sourceBeat.narrativeRole||sourceBeat.role||"")))addPayoffId(sourceBeat.id);
  const canonicalPayoffsByStoryboardId=new Set();
  for(const beat of beats){
    if(!beat.scriptBeatId||!canonicalPayoffIds.has(String(beat.scriptBeatId)))continue;
    canonicalPayoffsByStoryboardId.add(String(beat.id));
    if(beat.payoffBeat!==true)storyboardErrors.push(`${beat.id}: canonical script payoff ${beat.scriptBeatId} must be explicitly marked payoffBeat:true`);
  }
  for(const id of canonicalPayoffIds)if(!beats.some(beat=>String(beat.scriptBeatId||"")===id))storyboardErrors.push(`canonical script payoff ${id} has no bound storyboard beat`);
  for(let index=0;index<beats.length;index++){
    const beat=beats[index],moment=beat.heroMoment&&typeof beat.heroMoment==="object"?beat.heroMoment:null,beatTime=Number(beat.timelineStartSec||0);
    if(canonicalPayoffsByStoryboardId.has(String(beat.id))||beat.payoff===true||beat.payoffBeat===true||/^(?:payoff|mechanism-payoff|turn-payoff)$/i.test(String(beat.narrativeRole||beat.role||""))){
      if(!moment||!String(moment.rationale||"").trim()||!String(moment.type||"").trim())storyboardErrors.push(`${beat.id}: each payoff beat needs an earned hero treatment and rationale`);
      const accentId=moment?.audioAccentAllocationId;
      if(!accentId||!audioAtSeam(accentId,beatTime))storyboardErrors.push(`${beat.id}: payoff hero needs a bound audio accent at its locked timeline`);
      if(accentId)referencedAccents.add(String(accentId));
    }
    const transition=beat.transition;
    const transitionId=typeof transition==="string"?transition:String(transition?.treatmentId||transition?.kind||beat.transitionTreatmentId||"");
    if(transitionId&&!/^(?:hard-cut|cut|none)$/i.test(transitionId)){
      const next=beats[index+1],seamSec=Number(beat.timelineEndSec);
      const reason=String(transition?.reason||beat.transitionReason||beat.creativeIntent?.transitionReason||"");
      if(reason.trim().length<20)storyboardErrors.push(`${beat.id}: authored transition needs a substantive reason for its exact seam`);
      const supportId=transition?.audioSupportAllocationId||beat.audioSupportAllocationId;
      if(!next||!Number.isFinite(seamSec)||Math.abs(seamSec-Number(next.timelineStartSec))>.05)storyboardErrors.push(`${beat.id}: transition must bind to an adjacent, gap-free outgoing beat`);
      if(!supportId||!audioAtSeam(supportId,seamSec))storyboardErrors.push(`${beat.id}: authored transition needs a bound SFX/audio accent within 1.5 seconds of the seam`);
      if(supportId)referencedAccents.add(String(supportId));
    }
  }
  const opening=beats.filter(beat=>Number(beat.timelineStartSec)<30),hasColdHero=opening.some(beat=>beat.heroMoment&&typeof beat.heroMoment==="object"),hasColdMotion=opening.some(beat=>[beat.media,...(beat.segments||[]).map(row=>row.media)].filter(Boolean).some(row=>Boolean(row.motionTreatment&&!/^(?:hold|static|none)$/i.test(row.motionTreatment))||["map-locator","map-route","chart","object-3d","globe-corridor"].includes(row.treatmentId))),hasColdStakes=opening.some(beat=>{const reveal=beat.stakesReveal,ids=beat.media?.sourceIds||beat.media?.evidenceSources||beat.sourceIds||[];return reveal&&typeof reveal==="object"&&String(reveal.rationale||reveal.claim||"").trim().length>=12&&ids.includes(reveal.sourceId);});
  if(phase==="lock"||phase==="storyboard"){
    if(!hasColdHero)storyboardErrors.push("first 30 seconds need a hero visual with a documented type and rationale");
    if(!hasColdMotion)storyboardErrors.push("first 30 seconds need at least one moving visual treatment");
    if(!hasColdStakes)storyboardErrors.push("first 30 seconds need a sourced stakes reveal bound to the beat's source id");
  }
  for(const row of audioRows)if(/sfx/.test(audioKind(row))&&!referencedAccents.has(String(row.allocationId||row.id||"")))storyboardErrors.push(`${row.allocationId||row.id||"SFX cue"}: SFX must support an authored seam or payoff beat`);
  if(namedPlaces.length&&locatorTimes.length&&locatorTimes[0]-namedPlaces[0].at>30)storyboardErrors.push("first named place locator must occur within 30 seconds of the first named place beat");
  errors.push(...storyboardErrors);
  for(const [name,value] of Object.entries(observed)){const standard=standards.metrics[name];if(!standard)continue;if(phase==="plan"&&!/^visual\.(cutsPerMinute|shotLengthSec)\./.test(name))continue;if(phase==="lock"&&name==="visual.trackedAnnotationCoverage")continue;if(name==="visual.firstPlaceLocatorSec"&&value===null&&!namedPlaces.length)continue;const row=result(name,value,standard);metrics[name]=row;if(["hard-fail","variation-fail"].includes(row.status)||(row.status==="missing"&&standard.hardness==="hard"))errors.push(name+": missing/outside hard or variation band");else if(["soft-warn","missing"].includes(row.status))warnings.push(name+": "+row.status);}
  const sectionRows=Object.fromEntries(keys.map(key=>[key,{cutsPerMinute:observed["visual.cutsPerMinute."+key],medianShotSec:observed["visual.shotLengthSec."+key],treatmentCounts:Object.fromEntries([...new Set(families)].map(value=>[value,families.filter((row,i)=>row===value&&sectionName(Number(all[i].timelineStartSec||0),duration)===key).length]))}]));
  return{ok:!errors.length,errors,warnings,observed,metrics,sections:sectionRows,sourceClassMix:Object.fromEntries(Object.entries(counts).map(([name,value])=>[name,round(value/Math.max(1,classes.length))])),qualityBars:{factual,covered,recon,labelled,charts,chartCited,maps},variation:{visualOpener:families[0]||""},coldOpen:{hero:hasColdHero,movingTreatment:hasColdMotion,stakesReveal:hasColdStakes}};
}

function pastAudits(root,standards,episode,count) {
  const dir=path.join(root,"videos");if(!fs.existsSync(dir))return[];const current=Number(String(episode).slice(2));
  return fs.readdirSync(dir,{withFileTypes:true}).filter(row=>row.isDirectory()&&/^EP\d{3}$/i.test(row.name)&&Number(row.name.slice(2))<current).sort((a,b)=>Number(a.name.slice(2))-Number(b.name.slice(2))).map(row=>{try{return readJson(path.join(dir,row.name,"standards_audit.json"));}catch{return null;}}).filter(row=>row?.status==="PASS"&&row.channel?.slug===standards.channel.slug).slice(-count);
}

export function auditEpisodeStandards({root=process.cwd(),episode,standards,scriptText="",narrationText="",beatsDoc={},sourcesDoc={},title="",plan={},storyboard={},reviewPass=null,inputHashes={}}={}) {
  validateChannelStandards(standards);
  const script=evaluateScriptStandards({standards,scriptText,narrationText,beatsDoc,sourcesDoc,title,deferMeasuredWpm:false}),visual=evaluateVisualStandards({standards,plan,storyboard,reviewPass,beatsDoc});
  const similarity=auditScriptSimilarity({root,episode,scriptText,structureFingerprint:script.structureFingerprint,standards}),prior=pastAudits(root,standards,episode,standards.variation.windowEpisodes-1);
  const variationNow={...script.variation,...visual.variation},variationErrors=[],variationRows={};
  for(const feature of standards.variation.features){const value=variationNow[feature]||"",limit=Number(standards.variationRequirements?.[feature]?.windowEpisodes||standards.variation.windowEpisodes),minimum=Number(standards.variationRequirements?.[feature]?.distinctWithinWindow||standards.variation.minimumDistinct),history=prior.slice(-Math.max(0,limit-1)).map(row=>row.variation?.[feature]).filter(Boolean),distinct=new Set([...history,value].filter(Boolean));if(!value)variationErrors.push(feature+": missing descriptor");if(value&&history.length>=minimum-1&&distinct.size<minimum)variationErrors.push(feature+": insufficient variation across rolling window");variationRows[feature]={value:value||null,previous:history,distinctCount:distinct.size,status:history.length?"checked":"warmup"};}
  const observed={...script.observed,...visual.observed},driftErrors=[],driftRows={};
  for(const name of standards.drift.metrics){const values=[...prior.map(row=>row.observedMetrics?.[name]).filter(Number.isFinite),observed[name]].filter(Number.isFinite),standard=standards.metrics[name];if(!values.length||!standard)continue;const mean=values.reduce((a,b)=>a+b,0)/values.length,ok=inBand(mean,standard.variationBand.floor,standard.variationBand.ceiling);driftRows[name]={rollingMean:round(mean),values,band:standard.variationBand,status:ok?"PASS":"FAIL"};if(!ok)driftErrors.push(name+": rolling mean outside variation band");}
  const verdicts=new Map((reviewPass?.verdicts||[]).map(row=>[String(row.beat),row.verdict]));
  const sections=Object.entries(visual.sections).map(([name,row])=>{
    const members=(storyboard.beats||[]).filter(beat=>sectionName(Number(beat.timelineStartSec||0),Number(storyboard.durationSec||plan.durationSec||0))===name);
    if(!members.length)return{section:name,...row,semanticQaCoverage:null,semanticQaBeats:0,rubricScore:null,rubricStatus:"NOT_APPLICABLE"};
    const coverage=members.filter(beat=>verdicts.get(String(beat.id))==="PASS").length/members.length;
    const checks=Object.entries(visual.metrics).filter(([key])=>key.endsWith("."+name));
    const hardChecks=checks.filter(([key,value])=>standards.metrics[key]?.hardness==="hard"||["hard-fail","variation-fail"].includes(value.status));
    const passCount=hardChecks.filter(([,value])=>value.status==="pass").length,softCount=hardChecks.filter(([,value])=>value.status==="soft-warn").length,score=Math.round(100*(passCount+softCount*.5+(coverage===1?1:0))/Math.max(1,hardChecks.length+1));
    return{section:name,...row,semanticQaCoverage:round(coverage),semanticQaBeats:members.length,rubricScore:score,softWarnings:checks.filter(([,value])=>value.status==="soft-warn").length,rubricStatus:coverage===1&&hardChecks.every(([,value])=>["pass","soft-warn"].includes(value.status))?"PASS":"FAIL"};
  });
  const errors=[...script.errors,...visual.errors,...similarity.errors,...variationErrors,...driftErrors,...sections.filter(row=>row.rubricStatus==="FAIL").map(row=>row.section+": S27 rubric did not pass")];
  return{schemaVersion:1,kind:"channel-standards-episode-audit",episode:String(episode||"").toUpperCase(),channel:{id:standards.channel.channelId,slug:standards.channel.slug,name:standards.channel.name},standards:{file:standards.__file||null,version:standards.version,sha256:standards.__sha256||null},status:errors.length?"FAIL":"PASS",generatedAt:new Date().toISOString(),inputHashes,observedMetrics:observed,metricResults:Object.assign({},script.metrics,visual.metrics),script:{counts:script.counts,structureFingerprint:script.structureFingerprint,similarity},visual:{sections,sourceClassMix:visual.sourceClassMix,qualityBars:visual.qualityBars},variation:variationRows,drift:driftRows,s27Rubric:sections.map(row=>({section:row.section,score:row.rubricScore,status:row.rubricStatus,semanticQaCoverage:row.semanticQaCoverage})),warnings:[...script.warnings,...visual.warnings],errors};
}

export function learningProposal({channel,source,sampleCounts,changes,evidence=[],generatedAt=new Date().toISOString()}={}) {
  const id=slug(channel);if(!id||!["retention-learn","comments-learn","competitor-snapshot"].includes(source)||!changes?.length||!sampleCounts||!Array.isArray(evidence)||!evidence.length)throw new Error("learning proposal requires a channel, supported source, sample counts, evidence, and changes");
  for(const row of changes)if(!row.metricPath||!Number.isFinite(Number(row.proposedTarget))||!row.rationale||!Array.isArray(row.provenance)||!row.provenance.length)throw new Error("learning proposal changes require a target, rationale, and hash-bound provenance");
  for(const row of evidence)if(!row.path||!/^[a-f0-9]{64}$/i.test(row.sha256||"")||!row.claim)throw new Error("learning proposal evidence is not hash-bound");
  return{schemaVersion:1,kind:"channel-standards-update-proposal",channel:id,source,sampleCounts,changes,evidence,generatedAt,status:"proposal-only"};
}

export function validateCompetitorSnapshot(snapshot,{channel=null}={}) {
  if(snapshot?.schemaVersion!==1||snapshot?.kind!=="competitor-snapshot")throw new Error("competitor snapshot schema/kind is invalid");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(snapshot.snapshotDate||""))||!Number.isFinite(Date.parse(snapshot.capturedAt||"")))throw new Error("competitor snapshot must include a dated capture");
  if(channel&&slug(snapshot.channel)!==slug(channel))throw new Error("competitor snapshot belongs to another channel");
  const providers=Array.isArray(snapshot.providers)?snapshot.providers:[];
  if(!providers.length||providers.some(value=>!["vidIQ","NexLev"].includes(value)))throw new Error("competitor snapshot providers must be vidIQ and/or NexLev");
  if(!Array.isArray(snapshot.samples)||Number(snapshot.sampleCount)!==snapshot.samples.length)throw new Error("competitor snapshot sampleCount must match samples[]");
  const ids=new Set();
  for(const row of snapshot.samples){
    const id=String(row.videoId||"").trim();if(!id||ids.has(id))throw new Error("competitor snapshot video IDs must be present and unique");ids.add(id);
    if(!row.metrics||typeof row.metrics!=="object"||Array.isArray(row.metrics))throw new Error("competitor snapshot sample metrics must be an object");
    for(const [metric,value]of Object.entries(row.metrics))if(!metric||!Number.isFinite(Number(value)))throw new Error("competitor snapshot metric observation is invalid");
  }
  return{...snapshot,sampleCount:ids.size,providers:[...new Set(providers)].sort()};
}

function median(values){const sorted=values.map(Number).sort((a,b)=>a-b);const middle=Math.floor(sorted.length/2);return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;}

export function competitorSnapshotLearningProposal({root=process.cwd(),channel,snapshotPath,standards}={}) {
  if(!snapshotPath||path.isAbsolute(snapshotPath)||snapshotPath.split(/[\\/]/).includes(".."))throw new Error("competitor snapshot path must be a safe project-relative path");
  const file=path.resolve(root,snapshotPath);if(!file.startsWith(path.resolve(root)+path.sep)||!fs.existsSync(file))throw new Error("competitor snapshot file is missing or outside project");
  const snapshot=validateCompetitorSnapshot(readJson(file),{channel});
  if(snapshot.sampleCount<5)throw new Error("competitor snapshot proposal requires at least five distinct videos");
  validateChannelStandards(standards);
  const metricValues=new Map();
  for(const sample of snapshot.samples)for(const [metricPath,value]of Object.entries(sample.metrics)){
    if(!(Object.hasOwn(standards.metrics,metricPath)||metricPath==="antiTemplate.maxNgramJaccard"))throw new Error("competitor snapshot names a metric outside current channel standards: "+metricPath);
    const rows=metricValues.get(metricPath)||[];rows.push(Number(value));metricValues.set(metricPath,rows);
  }
  const evidence=[{path:snapshotPath,sha256:hash(fs.readFileSync(file)),claim:`${snapshot.sampleCount} distinct competitor videos captured ${snapshot.snapshotDate} from ${snapshot.providers.join(" and ")}`}];
  const changes=[...metricValues.entries()].map(([metricPath,values])=>({metricPath,proposedTarget:median(values),sampleCounts:{videos:snapshot.sampleCount,competitorObservations:values.length},rationale:`Dated competitor snapshot ${snapshot.snapshotDate}; median of ${values.length} observations across distinct videos. Proposal only; requires director review.`,provenance:evidence}));
  if(!changes.length)throw new Error("competitor snapshot has no standards metric observations");
  return learningProposal({channel,source:"competitor-snapshot",sampleCounts:{videos:snapshot.sampleCount,competitorObservations:[...metricValues.values()].reduce((sum,rows)=>sum+rows.length,0)},changes,evidence});
}

export function verifyLearningProposalEvidence(root,proposal) {
  const rows=[...(proposal.evidence||[]),...(proposal.changes||[]).flatMap(row=>row.provenance||[])],seen=new Set();
  for(const row of rows){
    if(typeof row.path!=="string"||path.isAbsolute(row.path)||row.path.split(/[\\/]/).includes(".."))throw new Error("learning evidence path is unsafe");
    const file=path.resolve(root,row.path);
    if(!file.startsWith(path.resolve(root)+path.sep)||!fs.existsSync(file))throw new Error("learning evidence file missing or outside project: "+row.path);
    if(seen.has(row.path))continue;seen.add(row.path);
    if(hash(fs.readFileSync(file))!==String(row.sha256||"").toLowerCase())throw new Error("learning evidence hash changed: "+row.path);
  }
  return true;
}

export function applyStandardsUpdate(standards,proposal,{directorApproval=null,proposalSha256=null}={}) {
  validateChannelStandards(standards);
  if(proposal?.kind!=="channel-standards-update-proposal"||proposal.channel!==standards.channel.slug)throw new Error("update proposal is invalid or belongs to another channel");
  const gates=standards.evolution.minimumSamples,eligible=proposal.changes.every(change=>{const sample=change.sampleCounts||proposal.sampleCounts||{};return proposal.source==="retention-learn"?Number(sample.videos||0)>=gates.retentionVideos&&Number(sample.events||0)>=gates.retentionEvents:Number(sample.videos||0)>=gates.commentVideos&&Number(sample.comments||0)>=gates.comments;});
  if((!eligible||proposal.source==="competitor-snapshot")&&(!directorApproval||directorApproval.channel!==proposal.channel||directorApproval.fromVersion!==standards.version||directorApproval.proposalSha256!==proposalSha256||!directorApproval.decisionId||!["astra","opus-fallback"].includes(directorApproval.authorityMode)))throw new Error(proposal.source==="competitor-snapshot"?"competitor snapshot is proposal-only until exact-hash Astra/Opus director approval": "sample gate not met; exact-hash Astra/Opus director approval is required");
  const before=structuredClone(standards),after=structuredClone(standards),changes=[];
  for(const row of proposal.changes){
    const value=Number(row.proposedTarget),metricRow=after.metrics[row.metricPath];
    if(metricRow){
      if(!Number.isFinite(value)||value<metricRow.hardGate.floor||value>metricRow.hardGate.ceiling)throw new Error(row.metricPath+" update exceeds hard gate");
      changes.push({metricPath:row.metricPath,before:metricRow.target,after:value,rationale:row.rationale||"",sampleCounts:row.sampleCounts||proposal.sampleCounts,provenance:row.provenance||proposal.evidence});metricRow.target=value;
      continue;
    }
    if(row.metricPath==="antiTemplate.maxNgramJaccard"){
      if(!Number.isFinite(value)||value<0||value>.6)throw new Error(row.metricPath+" update must stay within [0,0.6]");
      changes.push({metricPath:row.metricPath,before:after.antiTemplate.maxNgramJaccard,after:value,rationale:row.rationale||"",sampleCounts:row.sampleCounts||proposal.sampleCounts,provenance:row.provenance||proposal.evidence});after.antiTemplate.maxNgramJaccard=value;
      continue;
    }
    throw new Error("proposal names unknown metric/policy "+row.metricPath);
  }
  after.version=before.version+1;after.generatedAt=new Date().toISOString();after.updateHistory=[...(before.updateHistory||[]),{fromVersion:before.version,toVersion:after.version,source:proposal.source,proposalSha256:proposalSha256||null,appliedAt:after.generatedAt,sampleCounts:proposal.sampleCounts,changes,directorDecisionId:directorApproval?.decisionId||null,provenance:proposal.evidence||[],beforeSha256:hash(Buffer.from(JSON.stringify(before)))}];
  validateChannelStandards(after);return{before,after,changes};
}
