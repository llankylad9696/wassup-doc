// CHANNEL FRAMING (2026-08-06). One source for the editorial tone and audience descriptors that
// review prompts and media-plan authoring need, read from the channel's own weighted profile rather
// than written into shared tool code.
//
// WHY: the deepseek sweep found llm_review_media.mjs scoring "tone" against a hardcoded
// "consumer-investigation documentary" and "audienceFit" against a "general adult grocery-shopping
// audience". Those strings are this channel's identity baked into a tool every channel shares, so a
// true-crime or tech-breakdown episode on the same pipeline would have its media judged against
// grocery-shopper suitability. The verdicts would look perfectly well-formed and be quietly wrong,
// which is the worst failure mode for a review gate.
//
// build/intelligence/channel_profile.json already models exactly this per channel (storyboard.mjs
// hard-requires it with confidence >= 0.6 and substantive evidence[]), so there is no new artifact
// and no new authoring burden -- only a read of something the pipeline already demands.
//
// FAIL CLOSED: a missing or malformed profile throws. Reviewing media against the WRONG niche's
// tone and audience produces confident, well-formed, wrong verdicts -- strictly worse than stopping.
// Briefing (S07) authors the profile before both media-plan (S09) and media-review (S14), so a
// correctly-ordered run always has it; only an out-of-order or skipped briefing trips this.
import fs from "node:fs";
import path from "node:path";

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

/** The dominant component of the channel's weighted profile_mix -- the single answer to "which
 *  format is this channel", used to pick pacing, shot ranges and motion grammar.
 *
 *  CONSOLIDATED HERE 2026-08-06. There were FOUR copies of this decision: author_storyboard_draft.mjs
 *  computed it properly from the mix, while author_grocery_media_plan.mjs wrote the literal
 *  "listicle_senior" into every plan and plan_structure.mjs fell back to the same literal. storyboard.mjs
 *  then hard-fails when styleProfile is not the dominant mix component -- so a documentary-dominant
 *  channel would have had its plan declare listicle_senior and be refused at the storyboard gate, or
 *  worse, be built with the wrong pacing. "Two copies of a check drifting apart is this repo's single
 *  most repeated failure" (build/tools/CLAUDE.md); this one had four.
 *
 *  FAIL CLOSED: never silently assume a default profile. Guessing the format is how a channel ends up
 *  declaring one identity and being built with another. */
export function dominantStyleProfile(root = process.cwd()) {
  const profile = loadProfile(root);
  const entries = Object.entries(profile.profile_mix || {}).filter(([, weight]) => Number.isFinite(weight));
  if (!entries.length) {
    throw new Error(`channel_framing: ${CHANNEL_PROFILE_REL} has no usable profile_mix, so the style profile cannot be resolved. Author the weighted mix rather than defaulting to any one format.`);
  }
  return entries.sort((a, b) => b[1] - a[1])[0][0];
}

/** Editorial framing for this channel: what register the material should sit in, and who it is for.
 *  Both descriptors are prose fragments meant to be interpolated into a reviewer prompt. */
export function channelFraming(root = process.cwd()) {
  const profile = loadProfile(root);
  const format = profile.format;
  const niche = profile.primary_niche;
  const audience = profile.audience || {};

  if (!nonEmpty(format) && !nonEmpty(niche)) {
    throw new Error(`channel_framing: ${CHANNEL_PROFILE_REL} has neither "format" nor "primary_niche", so there is no tone to judge material against.`);
  }
  // Comma-joined clauses rather than prepositions: profile values are bare nouns ("United States",
  // not "the United States"), so "in ${region}" reads as "in United States". Region goes in
  // parentheses instead, which is grammatical for every value without guessing at articles.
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
    // e.g. "an evidence-led senior listicle explainer". Article picked from the leading sound so the
    // prompt reads as English for any channel's format string, not just ones starting a consonant.
    toneDescriptor: `${/^[aeiou]/i.test(tone) ? "an" : "a"} ${tone}`,
    // e.g. "a viewer aged 30-65, general consumer with moderate label literacy (United States)"
    audienceDescriptor: `a viewer ${audienceParts.join(", ")}${region}`,
    primaryNiche: nonEmpty(niche) ? niche.trim() : null,
    sensationalism: nonEmpty(profile.editorial?.sensationalism) ? profile.editorial.sensationalism.trim() : null,
  };
}

export const NICHE_SEMANTICS_REL = "build/config/niche_media_semantics.json";

/** The domain vocabulary the media plan uses to phrase what a beat must show.
 *
 *  OWNERSHIP (2026-08-07). This is NICHE-owned, not channel-owned. The niche literals
 *  ("Bread/grocery-category", "truthful bread category context") were removed from
 *  author_grocery_media_plan.mjs earlier the same day and briefly landed in channel_profile.json,
 *  which would have baked in "niche == channel" -- two channels can share a niche and express it
 *  differently, and one channel can later run several subdomains or formats. So the channel only
 *  DECLARES its niche (channel_profile.niche_id) and the vocabulary lives in the niche config.
 *
 *  TEMPORARY SHAPE, NOT TEMPORARY OWNERSHIP. The ownership above is final; only the resolution
 *  path here is interim. Phase 3 replaces this function with resolvedContext.mediaSemantics, where
 *  platform -> channel -> audience -> niche -> format -> episode -> beat each get a chance to
 *  contribute and every field records the layer that supplied it. The return shape already carries
 *  ownerLayer/resolvedFrom so that swap changes the planner's import, not its semantics.
 *
 *  FAIL CLOSED, for the same reason channelFraming() does: a media plan phrased against the wrong
 *  niche produces well-formed mustShow entries that the reviewer then enforces as a literal
 *  checklist, so every candidate on that channel is judged against another domain's vocabulary. */
export function resolveMediaSemantics(root = process.cwd()) {
  const profile = loadProfile(root);
  const nicheId = nonEmpty(profile.niche_id) ? profile.niche_id.trim() : null;
  if (!nicheId) {
    throw new Error(`channel_framing: ${CHANNEL_PROFILE_REL} has no "niche_id", so the media plan cannot resolve which domain's vocabulary to phrase beats in. Declare the channel's niche rather than letting shared code guess one.`);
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
    throw new Error(`channel_framing: niche "${nicheId}" in ${NICHE_SEMANTICS_REL} is missing categoryLabel and/or categoryContextPhrase, which the media plan needs to phrase what a beat must show.`);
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
