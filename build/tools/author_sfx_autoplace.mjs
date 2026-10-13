#!/usr/bin/env node
/** Composition-time SFX authoring.  This is intentionally downstream of the
 * S22 lock and upstream of assembly: reveal timing is final, while acquisition
 * and generation remain closed. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {flagValue, readJson, renameWithRetry} from "./lib/files.mjs";
import { autoPlaceSfx } from "./lib/sfx_autoplace.mjs";
import { loadNarrationTimingSource, validateNarrationAlignment } from "./lib/narration_alignment.mjs";
import { resolveLookProfile } from "./lib/creative_director.mjs";
import { download } from "./lib/http.mjs";

const ROOT = process.cwd();
const text = value => String(value ?? "").trim();
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const read = (file, label) => { try { return readJson(file); } catch (error) { throw new Error(`${label} is unreadable: ${error.message}`); } };
const rel = file => path.relative(ROOT, file).replaceAll("\\", "/");
const inside = file => { const target = path.resolve(ROOT, file); if (target !== ROOT && !target.startsWith(`${ROOT}${path.sep}`)) throw new Error(`SFX library path escapes project: ${file}`); return target; };

/** Discover HyperFrames' optional installed Pixabay kit without copying it into
 * the project. Missing dependency/manifest is a normal, typed source miss. */
export function installedDependencySfxLibrary(root = ROOT) {
  const base = path.join(root, "node_modules", "hyperframes", "dist", "skills", "media-use", "audio", "assets", "sfx");
  const manifestFile = path.join(root, ".agents", "skills", "media-use", "audio", "assets", "sfx", "manifest.json");
  if (!fs.existsSync(base) || !fs.existsSync(manifestFile)) return { source: "installed-dependency", status: "absent", cues: [] };
  let manifest; try { manifest = read(manifestFile, "installed SFX manifest"); } catch { // W541-declared: DECISIONS row Audio/P09; optional installed kit miss names invalid-manifest.
    return { source: "installed-dependency", status: "invalid-manifest", cues: [] };
  }
  const cues = [];
  for (const [name, row] of Object.entries(manifest || {})) {
    const file = path.join(base, String(row.file || ""));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    const digest = sha256(file);
    cues.push({ name, file: path.relative(root, file).replaceAll("\\", "/"), fileSha256: digest, sha256: digest, bytes: fs.statSync(file).size, durationSec: Number(row.duration) || null, roles: /riser|whoosh|glitch/i.test(name) ? ["transition"] : /impact/i.test(name) ? ["impact"] : /click|pop|ping|chime/i.test(name) ? ["reveal-stamp"] : ["transition"], provider: "hyperframes-installed", providerId: name, license: "pixabay-content-license", rights: { basis: "Pixabay Content License", attribution: "Pixabay" }, source: "installed-dependency", status: "approved" });
  }
  return { source: "installed-dependency", status: cues.length ? "ready" : "empty", cues, review: { reviewedCueNames: cues.map(row => row.name), reviewedBy: "hyperframes-installed-manifest", license: "pixabay-content-license" } };
}

function hashMatches(file, expected) {
  const value = text(expected).toLowerCase();
  const actual = sha256(file);
  return /^[a-f0-9]{32,64}$/.test(value) && (value.length === 64 ? value === actual : actual.startsWith(value));
}

export function verifiedApprovedLibrary(root, library) {
  const reviewed = new Set((library?.review?.reviewedCueNames || []).map(text));
  const cues = [];
  const installed = installedDependencySfxLibrary(root);
  const rows = [...(library?.cues || []), ...(installed.cues || [])];
  for (const row of rows) {
    const installedRow = row.source === "installed-dependency";
    if (!row || row.status !== "approved" || (!reviewed.has(text(row.name)) && !installedRow)) continue;
    const base = path.resolve(root); const file = path.resolve(base, String(row.file).replaceAll("\\", "/"));
    if (file !== base && !file.startsWith(`${base}${path.sep}`)) continue;
    if (!text(row.file)) {
      if (text(row.sourceUrl || row.provenance?.sourceUrl) && /^[a-f0-9]{32,64}$/i.test(text(row.reviewedSha256 || row.fileSha256 || row.sha256))) cues.push({ ...row, file: null, fileSha256: String(row.reviewedSha256 || row.fileSha256 || row.sha256).toLowerCase(), sha256: String(row.reviewedSha256 || row.fileSha256 || row.sha256).toLowerCase() });
      continue;
    }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    if (!hashMatches(file, row.fileSha256 || row.sha256)) continue;
    cues.push({ ...row, file: path.relative(root, file).replaceAll("\\", "/"), fileSha256: sha256(file), sha256: sha256(file) });
  }
  return { ...library, cues, review: { ...(library?.review || {}), reviewedCueNames: [...new Set([...(library?.review?.reviewedCueNames || []), ...(installed.cues || []).map(row => row.name)]),].sort() } };
}

export async function materializeSfxAutoplace({ root = ROOT, episode, planFile, libraryFile = "production/OWNED_SFX_LIBRARY.json", fetchAsset = (url, destination) => download(url, destination, { expectedKind: "audio", maxBytes: 80_000_000 }) } = {}) {
  const planPath = inside(planFile), library = read(inside(libraryFile), "owned SFX library"), plan = read(planPath, "SFX autoplace plan");
  const transientRoot = path.join(root, "videos", String(episode).toUpperCase(), "build", ".sfx-transient");
  fs.mkdirSync(transientRoot, { recursive: true });
  const materialized = [];
  try {
    for (const cue of plan.cues || []) {
      if (cue.file) continue;
      const row = (library.cues || []).find(item => item?.name === cue.libraryCueName);
      const url = row?.sourceUrl || row?.provenance?.sourceUrl;
      const expected = String(row?.reviewedSha256 || row?.fileSha256 || row?.sha256 || cue.fileSha256 || "").toLowerCase();
      if (!url || !/^[a-f0-9]{32,64}$/.test(expected)) throw new Error(`${cue.name}: remote SFX manifest lacks sourceUrl/reviewedSha256`);
      const ext = path.extname(new URL(url).pathname) || ".mp3", file = path.join(transientRoot, `${cue.libraryCueName}-${cue.name}${ext}`);
      await fetchAsset(url, file);
      if (sha256(file) !== expected) throw new Error(`${cue.name}: JIT SFX hash mismatch`);
      cue.file = path.relative(root, file).replaceAll("\\", "/"); cue.fileSha256 = expected; materialized.push(file);
    }
    const temp = `${planPath}.${process.pid}.tmp`; fs.writeFileSync(temp, `${JSON.stringify(plan, null, 2)}\n`, { flag: "wx" }); renameWithRetry(temp, planPath, {removeSourceOnFailure: true});
    return { plan, files: materialized };
  } catch (error) { for (const file of materialized) fs.rmSync(file, { force: true }); throw error; }
}

// A render input may expose final beats directly, or carry the locked storyboard
// payload under storyboard/sceneGraph. The adapter never invents timing.
function beatsFrom(input) {
  for (const value of [input?.beats, input?.storyboard?.beats, input?.sceneGraph?.beats, input?.items]) if (Array.isArray(value)) return value;
  return [];
}

function transcriptFrom(root, input, explicit, episode) {
  if (input && typeof input === "object") {
    const validation = validateNarrationAlignment(input, {episodeId: episode});
    if (!validation.valid) throw new Error("NarrationAlignmentV1 is required for SFX timing: " + validation.errors.join("; "));
    return input;
  }
  if (explicit) {
    const explicitPath = path.resolve(root, explicit);
    if (!fs.existsSync(explicitPath)) throw new Error("explicit SFX timing path is missing: " + explicit);
  }
  return loadNarrationTimingSource({root, episodeId: episode});
}

function optionalJson(file) { // W541-declared: DECISIONS row Audio/P09; absent optional context is a recorded input event.
  if (!fs.existsSync(file)) return null;
  try { return read(file, path.basename(file)); }
  catch (cause) { const error = new Error(`optional SFX context is malformed: ${file}: ${cause?.message || cause}`); error.code = "SFX_OPTIONAL_CONTEXT_INVALID"; throw error; }
}

export function authorSfxAutoplace({ root = ROOT, episode = "", renderInput, storyboard = null, transcript = null, look = null, library = null, outFile = path.join(root, "build", "sfx_autoplace_plan.json"), sfxEnabled = undefined, options = {} } = {}) {
  const input = typeof renderInput === "string" ? read(inside(renderInput), "render input") : (renderInput && typeof renderInput === "object" ? renderInput : (storyboard && typeof storyboard === "object" ? storyboard : {}));
  const lockedStoryboard = typeof storyboard === "string" ? read(inside(storyboard), "locked storyboard") : (storyboard || null);
  const resolvedEpisode = text(episode || input.episode).toUpperCase();
  if (!/^EP\d{3}$/.test(resolvedEpisode)) throw new Error("SFX autoplace requires a resolved EP### episode");
  const profileFile = path.join(root, "build", "intelligence", "channel_profile.json");
  // W541 and DECISIONS Audio/P09: an unreadable or missing profile cannot silently disable cues.
  if (!look && !fs.existsSync(profileFile)) { const error = new Error(`SFX channel profile is missing: ${profileFile}`); error.code = "SFX_CHANNEL_PROFILE_MISSING"; throw error; }
  let profile = null;
  if (!look) { try { profile = read(profileFile, "channel profile"); } catch (cause) { const error = new Error(`SFX channel profile cannot be read: ${cause?.message || cause}`); error.code = "SFX_CHANNEL_PROFILE_INVALID"; throw error; } }
  let resolvedLook;
  try { resolvedLook = look || resolveLookProfile(root, profile); }
  catch (cause) { const error = new Error(`SFX look profile cannot be resolved: ${cause?.message || cause}`); error.code = "SFX_LOOK_PROFILE_INVALID"; throw error; }
  const sfxDisabled = sfxEnabled === false || resolvedLook.sfxEnabled === false || (Array.isArray(resolvedLook.sfxPalette) && resolvedLook.sfxPalette.length === 0);
  const libraryDoc = library || (sfxDisabled ? { cues: [], review: { reviewedCueNames: [] } } : read(path.join(root, "production", "OWNED_SFX_LIBRARY.json"), "owned SFX library"));
  const verifiedLibrary = verifiedApprovedLibrary(root, libraryDoc);
  const beatSource = beatsFrom(input).length ? input : lockedStoryboard || input;
  const musicPlan = optionalJson(path.join(root, "build", "music_plan.json"));
  const sectionEmotionPlan = beatSource.sectionEmotionPlan || input.sectionEmotionPlan || input.musicPlan?.sectionEmotionPlan || musicPlan?.sectionEmotionPlan || null;
  const sectionSoundPolicy = optionalJson(path.join(root, "build", "config", "section_sound_policy.json"));
  const audioEventPolicy = optionalJson(path.join(root, "build", "config", "audio_event_policy.json"));
  const plan = autoPlaceSfx({
    episode: resolvedEpisode,
    beats: beatsFrom(beatSource),
    transcript: sfxDisabled ? null : transcriptFrom(root, transcript, input.transcriptFile || input.transcript, resolvedEpisode),
    renderOutputs: beatSource.renderOutputs || beatSource.treatmentRenders || input.renderOutputs || input.treatmentRenders || null,
    sectionEmotionPlan,
    sectionSoundPolicy,
    audioEventPolicy,
    look: { ...resolvedLook, ...(sfxEnabled === undefined ? {} : { sfxEnabled }) },
    library: verifiedLibrary,
    root,
    approvedOwnedOnly: true,
    allowProviderCandidates: false,
    ...options,
  });
  plan.schemaVersion = 1;
  plan.source = { renderInput: input.renderInputFile || null, storyboardLock: input.storyboardLockFile || null, library: "production/OWNED_SFX_LIBRARY.json", sectionSoundPolicy: "build/config/section_sound_policy.json", audioEventPolicy: "build/config/audio_event_policy.json", sotMixDirective: "beat.mixDirective.narrationGap (leadInMs/leadOutMs)" };
  plan.optionalInputEvents = ["build/music_plan.json", "build/config/section_sound_policy.json", "build/config/audio_event_policy.json"].filter(relative => !fs.existsSync(path.join(root, relative))).map(relative => ({event:"optional-audio-context-absent", path:relative, reason:"file-not-present"})); // W541-declared: DECISIONS row Audio/P09.
  plan.libraryBindings = plan.cues.map(cue => ({ name: cue.name, libraryCueName: cue.libraryCueName, file: cue.file, fileSha256: cue.fileSha256 }));
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const temp = `${outFile}.${process.pid}.tmp`; fs.writeFileSync(temp, `${JSON.stringify(plan, null, 2)}\n`, { flag: "wx" }); renameWithRetry(temp, outFile, {removeSourceOnFailure: true});
  return plan;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2); const value = flag => flagValue(args, flag);
  const plan = authorSfxAutoplace({ root: ROOT, episode: value("--episode"), renderInput: value("--render-input") || "build/render_input.json", storyboard: value("--storyboard") || null, transcript: value("--transcript"), outFile: path.resolve(ROOT, value("--out") || "build/sfx_autoplace_plan.json"), sfxEnabled: args.includes("--disable-sfx") ? false : undefined });
  console.log(`SFX AUTOPLACE PASS: ${plan.cues.length} approved owned cue(s), ${plan.dropped?.length || 0} dropped -> ${rel(path.resolve(ROOT, value("--out") || "build/sfx_autoplace_plan.json"))}`);
}
