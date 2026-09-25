// CHANNEL FRAMING (2026-08-06). One source for the editorial tone and audience descriptors that
// review prompts and media-plan authoring need, read from the channel's own weighted profile rather
// than written into shared tool code.
//
// The creative director owns style-profile registry/alias/mix resolution. This module deliberately
// does not maintain a second implementation: an empty profile_mix with an exact registered format
// alias is valid, aliases are canonicalized once, and unknown explicit identities fail closed.
import fs from "node:fs";
import path from "node:path";
import { resolveCreativeContract } from "./creative_director.mjs";

export const CHANNEL_PROFILE_REL = "build/intelligence/channel_profile.json";

function loadProfile(root) {
  const file = path.join(root, "build", "intelligence", "channel_profile.json");
  if (!fs.existsSync(file)) {
    throw new Error(`channel_framing: ${CHANNEL_PROFILE_REL} is missing, so this tool cannot know what tone or audience to judge against. Run the briefing stage and complete the profile before sourcing or reviewing media.`);
  }
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`channel_framing: ${CHANNEL_PROFILE_REL} is unreadable (${error.message})`); }
  return doc;
}

const nonEmpty = (value) => typeof value === "string" && value.trim().length > 0;

/**
 * The dominant component of the resolved creative contract. Registry aliases, empty-mix format
 * inference, duplicate alias weights and fail-closed unknown identities are all owned by
 * creative_director.mjs; downstream tools must not reimplement those rules.
 */
export function dominantStyleProfile(root = process.cwd()) {
  return resolveCreativeContract(root).profiles.dominant;
}

/** Editorial framing for this channel: what register the material should sit in, and who it is for.
 *  Both descriptors are prose fragments meant to be interpolated into a reviewer prompt. */
export function channelFraming(root = process.cwd()) {
  const profile = loadProfile(root);
  const format = profile.format_id || profile.format;
  const niche = profile.primary_niche;
  const audience = profile.audience || {};

  if (!nonEmpty(format) && !nonEmpty(niche)) {
    throw new Error(`channel_framing: ${CHANNEL_PROFILE_REL} has neither "format_id"/"format" nor "primary_niche", so there is no tone to judge material against.`);
  }
  const audienceParts = [
    nonEmpty(audience.age_range) ? `aged ${audience.age_range.trim()}` : null,
    nonEmpty(audience.knowledge_level) ? audience.knowledge_level.trim() : null,
  ].filter(Boolean);
  const region = nonEmpty(audience.region) ? ` (${audience.region.trim()})` : "";
  if (!audienceParts.length) {
    throw new Error(`channel_framing: ${CHANNEL_PROFILE_REL} has no usable audience block (age_range / knowledge_level / region), so "audienceFit" cannot be scored against a real audience.`);
  }

  const tone = (nonEmpty(format) ? format : niche).trim();
  return {
    toneDescriptor: `${/^[aeiou]/i.test(tone) ? "an" : "a"} ${tone}`,
    audienceDescriptor: `a viewer ${audienceParts.join(", ")}${region}`,
    primaryNiche: nonEmpty(niche) ? niche.trim() : null,
    sensationalism: nonEmpty(profile.editorial?.sensationalism) ? profile.editorial.sensationalism.trim() : null,
  };
}

export const NICHE_SEMANTICS_REL = "build/config/niche_media_semantics.json";

/**
 * Domain vocabulary for specialized media-plan strategies. Generic media planning deliberately
 * does not require this registry; a specialized strategy must opt into a niche vocabulary and
 * unknown niche identities fail closed rather than inheriting another channel?s language.
 */
export function resolveMediaSemantics(root = process.cwd()) {
  const profile = loadProfile(root);
  const nicheId = nonEmpty(profile.niche_id) ? profile.niche_id.trim() : null;
  if (!nicheId) {
    throw new Error(`channel_framing: ${CHANNEL_PROFILE_REL} has no "niche_id", so a specialized media plan cannot resolve which domain's vocabulary to phrase beats in.`);
  }

  const file = path.join(root, "build", "config", "niche_media_semantics.json");
  if (!fs.existsSync(file)) {
    throw new Error(`channel_framing: ${NICHE_SEMANTICS_REL} is missing, so niche "${nicheId}" has no media vocabulary.`);
  }
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`channel_framing: ${NICHE_SEMANTICS_REL} is unreadable (${error.message})`); }

  const entry = doc.niches?.[nicheId];
  if (!entry) {
    const known = Object.keys(doc.niches || {}).join(", ") || "none";
    throw new Error(`channel_framing: niche "${nicheId}" is not defined in ${NICHE_SEMANTICS_REL} (defined: ${known}). Add the niche's own vocabulary there; do not fall back to another niche's wording.`);
  }
  if (!nonEmpty(entry.categoryLabel) || !nonEmpty(entry.categoryContextPhrase)) {
    throw new Error(`channel_framing: niche "${nicheId}" in ${NICHE_SEMANTICS_REL} is missing categoryLabel and/or categoryContextPhrase, which the specialized media plan needs.`);
  }

  return {
    categoryLabel: entry.categoryLabel.trim(),
    categoryContextPhrase: entry.categoryContextPhrase.trim(),
    genericCoverageExamples: (entry.genericCoverageExamples || []).filter(nonEmpty).map((v) => v.trim()),
    ownerLayer: "niche",
    nicheId,
    resolvedFrom: `${NICHE_SEMANTICS_REL}#niches.${nicheId}`,
  };
}
