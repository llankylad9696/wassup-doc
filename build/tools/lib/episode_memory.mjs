import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MEMORY_SCHEMA = "EpisodeMemoryV1";

function channelDirectory(root, channelSlug) {
  const slug = String(channelSlug ?? "");
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(slug)) throw new TypeError("channelSlug must be a safe channel slug");
  return path.join(path.resolve(root), "research", "channels", slug);
}

function emptyMemory(channelSlug) {
  return {schemaVersion: MEMORY_SCHEMA, channelSlug: String(channelSlug), episodes: []};
}

function validateMemory(value, channelSlug) {
  if (!value || typeof value !== "object" || Array.isArray(value)
      || value.schemaVersion !== MEMORY_SCHEMA || !Array.isArray(value.episodes)) {
    throw new TypeError("episode memory must be EpisodeMemoryV1 with episodes[]");
  }
  if (value.channelSlug && channelSlug && String(value.channelSlug) !== String(channelSlug)) {
    throw new TypeError("episode memory channelSlug does not match its channel directory");
  }
  for (const [index, episode] of value.episodes.entries()) {
    if (!episode || typeof episode !== "object" || !/^EP\d{3}$/u.test(String(episode.episode ?? ""))
        || typeof episode.title !== "string" || typeof episode.angle !== "string"
        || typeof episode.coldOpen !== "string" || typeof episode.narration !== "string"
        || !Array.isArray(episode.chapterTitles) || !Array.isArray(episode.claims)) {
      throw new TypeError(`episode memory row ${index} must have an episode ID`);
    }
    if (episode.chapterTitles.some(title => typeof title !== "string")
        || episode.claims.some(claim => !claim || typeof claim.id !== "string" || !claim.id.trim()
          || typeof claim.text !== "string" || !claim.text.trim())) {
      throw new TypeError(`episode memory row ${index} has malformed chapter titles or claims`);
    }
  }
  return {
    ...value,
    channelSlug: String(value.channelSlug || channelSlug),
    episodes: value.episodes,
  };
}

export function readEpisodeMemory(root, channelSlug) {
  const file = path.join(channelDirectory(root, channelSlug), "episode_memory.json");
  if (!fs.existsSync(file)) return emptyMemory(channelSlug);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`episode memory is invalid JSON: ${error.message}`);
  }
  return validateMemory(parsed, channelSlug);
}

export function priorEpisodes(memory, episode) {
  if (memory == null) return [];
  const rows = validateMemory(memory, memory?.channelSlug).episodes;
  const current = String(episode ?? "").toUpperCase();
  return rows.filter(row => String(row?.episode ?? "").toUpperCase() !== current);
}

export function recordEpisode({
  root = process.cwd(), channelSlug, episode, title, angle, coldOpen, chapterTitles = [], claims = [], narration,
} = {}) {
  const normalizedEpisode = String(episode ?? "").toUpperCase();
  if (!/^EP\d{3}$/u.test(normalizedEpisode)) throw new TypeError("recordEpisode requires an episode ID EP###");
  if (typeof title !== "string" || !title.trim()) throw new TypeError("recordEpisode requires a title");
  if (!Array.isArray(chapterTitles) || !Array.isArray(claims) || typeof narration !== "string") {
    throw new TypeError("recordEpisode requires chapterTitles[], claims[], and narration");
  }
  const memory = readEpisodeMemory(root, channelSlug);
  const row = {
    episode: normalizedEpisode,
    title: title.trim(),
    angle: String(angle ?? "").trim(),
    coldOpen: String(coldOpen ?? "").trim(),
    chapterTitles: chapterTitles.map(value => String(value ?? "").trim()).filter(Boolean),
    claims: claims.map((claim, index) => {
      const id = String(claim?.id ?? claim?.claimId ?? "").trim();
      const text = String(claim?.text ?? claim?.claim ?? "").trim();
      if (!id || !text) throw new TypeError(`recordEpisode claim ${index} requires id and text`);
      return {id, text};
    }),
    narration,
  };
  const episodes = memory.episodes.filter(existing => String(existing.episode).toUpperCase() !== normalizedEpisode);
  const existingIndex = memory.episodes.findIndex(existing => String(existing.episode).toUpperCase() === normalizedEpisode);
  if (existingIndex < 0) episodes.push(row);
  else episodes.splice(Math.min(existingIndex, episodes.length), 0, row);
  const next = {...memory, schemaVersion: MEMORY_SCHEMA, channelSlug: String(channelSlug), episodes};
  const directory = channelDirectory(root, channelSlug);
  const file = path.join(directory, "episode_memory.json");
  fs.mkdirSync(directory, {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, {flag: "wx"});
    fs.renameSync(temporary, file);
  } catch (error) {
    try { fs.rmSync(temporary, {force: true}); } catch {}
    throw error;
  }
  return next;
}
