import { readSotPolicy, resolveSotChannelPolicy, resolveYoutubeChannelPolicy } from "./sot_plan.mjs";

const SOURCE_TIER_ORDER = Object.freeze(["nara", "internet-archive", "nasa", "loc-labs", "federal-release", "credited-youtube"]);
const PUBLIC_DOMAIN_TIERS = new Set(SOURCE_TIER_ORDER.slice(0, -1));

export function sourceTierFor(source = {}) {
  const provider = String(source.provider || source.sourceProvider || "").toLowerCase();
  const rights = String(source.rightsBasis || source.license || "").toLowerCase();
  if (/nara|national archives/.test(provider)) return "nara";
  if (/internet.?archive|archive\\.org/.test(provider)) return "internet-archive";
  if (/nasa/.test(provider)) return "nasa";
  if (/loc|library of congress/.test(provider)) return "loc-labs";
  if (/federal|court|agency/.test(provider)) return "federal-release";
  if (/youtube/.test(provider) || /transformative|credited/.test(rights)) return "credited-youtube";
  return "unknown";
}

export function orderSotSourceTiers(sot, channel) {
  const allowed = new Set(channel?.allowedSourceTiers || []);
  const preferred = Array.isArray(sot?.sourcePreference) ? sot.sourcePreference : [];
  const preferenceTiers = preferred.flatMap(value => value === "public-domain-first"
    ? SOURCE_TIER_ORDER.filter(tier => PUBLIC_DOMAIN_TIERS.has(tier))
    : value === "credited-youtube" ? ["credited-youtube"]
      : value === "archive-audio" ? ["nara", "internet-archive", "nasa", "loc-labs", "federal-release"] : []);
  return [...new Set([...preferenceTiers, ...SOURCE_TIER_ORDER])].filter(tier => allowed.has(tier));
}

export function evaluateSotSafety(sot, source, episode = {}, options = {}) {
  const policy = options.policy || readSotPolicy(options.root);
  const channel = options.channelPolicy || resolveSotChannelPolicy(options);
  const reasons = [];
  const flags = [];
  const tier = sourceTierFor(source);
  const seconds = Number(source?.selectedDurationSec ?? source?.durationSec ?? sot?.maxSeconds ?? 0);
  const maxSeconds = Number(sot?.maxSeconds || 0);
  const runtime = Number(episode.runtimeSeconds);
  const priorSot = Number(episode.sotSecondsAlreadyPlanned ?? 0);
  const totalSot = priorSot + seconds;
  const share = runtime > 0 ? totalSot / runtime : 0;
  if (!source?.sourceUrl && !source?.recordUrl) reasons.push("source-url-missing");

  if (!channel.enabled) reasons.push("channel-sot-disabled");
  if (!channel.allowedSpeakerRoles.includes(sot?.speakerRole)) reasons.push("speaker-role-not-allowed");
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > maxSeconds || seconds > Number(channel.maxSecondsPerSot || 0)) reasons.push("clip-length-over-channel-cap");
  if (!Number.isFinite(runtime) || runtime <= 0) reasons.push("episode-runtime-missing");
  if (!Number.isFinite(priorSot) || priorSot < 0) reasons.push("prior-sot-runtime-accounting-invalid");
  else if (share > channel.maxSotShareOfRuntime) reasons.push("cumulative-sot-share-over-cap");
  if (tier === "unknown" || !channel.allowedSourceTiers.includes(tier)) reasons.push("source-tier-not-allowed");

  const youtube = tier === "credited-youtube";
  const commentary = Boolean(source.commentaryText || source.commentaryPurpose || sot?.commentaryText);
  const creditText = String(source.creditText || source.credit || "").trim();
  if (youtube) {
    if (!creditText) reasons.push("youtube-credit-missing");
    if (policy.rights.youtubeRequiresCommentary && !commentary) reasons.push("transformative-commentary-missing");
    const youtubePolicy = options.youtubePolicy || resolveYoutubeChannelPolicy(options);
    const priorYoutube = Number(episode.youtubeSecondsAlreadyPlanned);
    if (!Number.isFinite(priorYoutube) || priorYoutube < 0) reasons.push("prior-youtube-runtime-accounting-invalid");
    else if (runtime > 0 && (priorYoutube + seconds) / runtime > Number(youtubePolicy.maximumEpisodeRuntimeShare)) reasons.push("cumulative-youtube-share-over-cap");
    if (seconds > Number(youtubePolicy.maximumClipSeconds)) reasons.push("youtube-excerpt-over-channel-clip-cap");
  } else if (PUBLIC_DOMAIN_TIERS.has(tier)) {
    const rightsEvidence = source.rightsEvidence || source.publicDomainEvidence || source.rightsMetadata?.evidence;
    const hasStatement = typeof rightsEvidence === "string" ? Boolean(rightsEvidence.trim())
      : Boolean(rightsEvidence && typeof rightsEvidence === "object" && (rightsEvidence.statement || rightsEvidence.text));
    if (!hasStatement) reasons.push("public-domain-rights-evidence-missing");
  }

  if (source.networkNewsLogo === true) {
    flags.push("network-news-logo");
    if (seconds > policy.rights.maxNetworkNewsRiskSeconds) reasons.push("network-news-logo-risk-window-too-long");
  }
  if (source.musicAfterSeparation === true) {
    flags.push("music-remains-after-separation");
    if (policy.rights.contentIdMusicResidualReject) reasons.push("content-id-music-residual");
  }
  if (source.musicDetected === true) flags.push("music-detected-before-separation");
  if (source.contentIdRisk === true) flags.push("content-id-risk-signalled");
  const sensitivity = new Set(sot?.sensitivityFlags || []);
  const trueCrime = sensitivity.has("true-crime") || sensitivity.has("caller") || sensitivity.has("victim") || sot?.speakerRole === "caller" || sot?.speakerRole === "victim";
  if (trueCrime) {
    const release = String(source.recordingStatus || "").toLowerCase();
    if (!policy.trueCrime.allowedRecordingStatus.includes(release)) reasons.push("true-crime-recording-not-officially-released-or-public");
    if (source.identifiableMinor === true || sensitivity.has("minor")) reasons.push("identifiable-minor-audio-or-identity");
    const familyPrivate = source.privateVictimFamilyAudio === true || sensitivity.has("private-victim-family");
    if (familyPrivate && source.publiclyReleasedByFamily !== true) reasons.push("private-victim-family-audio-not-publicly-released");
    if ((source.graphic === true || sensitivity.has("graphic")) && source.withinPlatformGraphicPolicy !== true) reasons.push("graphic-content-exceeds-platform-policy");
    if (source.ongoingCase === true || sensitivity.has("ongoing-case")) flags.push("ongoing-case-review");
  }

  return {
    schemaVersion: 1,
    decision: reasons.length ? "reject" : "allow",
    typedStatus: reasons.length ? "SOT_REJECTED" : youtube ? "SOT_ALLOW_CREDITED_YOUTUBE_REVIEW" : "SOT_ALLOW_PUBLIC_DOMAIN",
    reasons,
    riskFlags: flags,
    sourceTier: tier,
    sourceTierPriority: SOURCE_TIER_ORDER.indexOf(tier),
    creditText: creditText || null,
    runtimeShare: Number(share.toFixed(4)),
    channelPolicy: { strategyId: channel.strategyId, maxSecondsPerSot: channel.maxSecondsPerSot, maxSotShareOfRuntime: channel.maxSotShareOfRuntime },
    rightsNotice: "This is an editorial source-policy decision, not a legal determination or fair-use opinion.",
  };
}

export function buildSotEvidenceManifest({ sot, source, match, isolation, safety, captions, creditText } = {}) {
  if (!safety?.typedStatus) throw new Error("SOT evidence requires a typed safety decision");
  return {
    schemaVersion: 1,
    sotId: String(sot?.id || ""),
    beat: {
      purpose: sot?.purpose || null,
      quoteText: sot?.quoteText || null,
      speakerRole: sot?.speakerRole || null,
      speakerName: sot?.speakerName || null,
      maxSeconds: sot?.maxSeconds ?? null,
      captionStyle: sot?.captionStyle || null,
      sensitivityFlags: [...(sot?.sensitivityFlags || [])],
    },
    source: {
      provider: source?.provider || null,
      sourceTier: safety.sourceTier,
      sourceUrl: source?.sourceUrl || source?.recordUrl || null,
      title: source?.title || null,
      speaker: sot?.speakerRole || null,
      sourceSha256: source?.sha256 || source?.fileSha256 || null,
      startSec: source?.startSec ?? match?.startSec ?? null,
      endSec: source?.endSec ?? match?.endSec ?? null,
      rightsEvidence: source?.rightsEvidence || source?.publicDomainEvidence || source?.rightsMetadata?.evidence || null,
      rightsEvidenceUrl: source?.rightsEvidenceUrl || source?.rightsMetadata?.url || null,
      creditText: creditText || safety.creditText,
    },
    transcriptMatch: match ? { status: match.status, score: match.score, startSec: match.startSec, endSec: match.endSec, timingQuality: match.timingQuality } : null,
    isolation: isolation ? {
      modelId: isolation.modelId, modelSha256: isolation.modelSha256, modelLicense: isolation.modelLicense,
      outputSha256: isolation.outputSha256, measuredLufs: isolation.measuredLufs,
      musicReductionDb: isolation.musicReductionDb ?? null, speechBandRetentionDb: isolation.speechBandRetentionDb ?? null,
      style: isolation.style, mixDirective: isolation.mixDirective || null,
    } : null,
    captions: captions ? { style: captions.style, wordCount: captions.words?.length || 0, track: captions } : null,
    safety,
  };
}
