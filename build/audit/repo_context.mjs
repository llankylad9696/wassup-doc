// PER-FILE REPO CONTEXT FOR THE SWEEPS (2026-08-06).
//
// THE PROBLEM: both sweeps sent exactly one file's text and a house-rules brief. A reviewer with no
// view of the rest of the tree cannot tell a real defect from a guarantee that lives one import
// away, so it guesses -- and the measured false-positive rate sat near 50%. The batch triaged on
// 2026-08-05 makes the cause concrete: of six false positives, four were pure cross-file ignorance.
// The reviewer claimed llm_review_frames.mjs's producer/reviewer independence check was bypassable
// (the control is in audit_semantic_frames.mjs:84-87) and that its "image/png" was a hardcoded
// assumption (the producer writes .png by construction at audit_semantic_frames.mjs:222). Neither
// file was visible to it.
//
// WHY NOT JUST SEND THE WHOLE REPO: 21,351 LOC across 100 tools and 27 libs does not fit, and
// padding the prompt makes the live failure mode worse -- deepseek_sweep.mjs already loses files to
// `finish_reason=length` today. Relevance beats volume, so this assembles a small targeted pack
// (roughly 1-3KB) of exactly the facts that were being guessed at:
//
//   1. gate tier + judge status      -- so "this should require reapproval" stops being reported
//   2. what it imports, and the exported symbol names of each local module it imports
//                                    -- kills the "undefined helper" and "duplicated constant"
//                                       classes, which cannot be judged from one file
//   3. who imports IT, and the npm script/stage that runs it
//                                    -- so a guarantee enforced by a caller is visible
//   4. settled adjudications          -- findings already ruled FALSE POSITIVE by a human triage
//                                       pass, quoted back, so the sweep stops re-litigating them
//
// (4) is the piece the sweeps had no equivalent of at all: they have per-file hashes but no memory
// of what was already decided about a file, so every pass was free to raise a settled point again.
import fs from "node:fs";
import path from "node:path";

// Bump when the pack's SHAPE changes. Folded into the sweep cache key alongside the brief, so a
// context change re-opens every file exactly as a brief change does -- otherwise the improvement
// would only ever reach files that happen to be edited later.
export const CONTEXT_VERSION = 1;

const TOOLS_REL = "build/tools";
const TRIAGE_REPORTS = ["triage_chunk1_report.md", "triage_chunk2_report.md", "triage_chunk3_report.md"];

const readSafe = (file) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

function listToolFiles(root) {
  const base = path.join(root, TOOLS_REL);
  const out = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".mjs")) out.push(full);
    }
  };
  walk(base);
  return out;
}

const rel = (root, abs) => path.relative(root, abs).replaceAll("\\", "/");

// Local relative imports only -- node: builtins and npm packages tell the reviewer nothing it does
// not already know, and every byte here competes with the file under review for prompt budget.
function localImports(source) {
  const specs = [];
  for (const match of source.matchAll(/^\s*import\s+(?:[^'"]*?\sfrom\s+)?["'](\.[^"']+)["']/gm)) specs.push(match[1]);
  return [...new Set(specs)];
}

function exportedSymbols(source) {
  const names = new Set();
  for (const m of source.matchAll(/^\s*export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)/gm)) names.add(m[1]);
  for (const m of source.matchAll(/^\s*export\s+(?:const|let|class)\s+([A-Za-z0-9_$]+)/gm)) names.add(m[1]);
  for (const m of source.matchAll(/^\s*export\s*\{([^}]*)\}/gm)) {
    for (const piece of m[1].split(",")) {
      const name = piece.trim().split(/\s+as\s+/).pop().trim();
      if (name) names.add(name);
    }
  }
  return [...names];
}

function gateTiers(root) {
  const src = readSafe(path.join(root, TOOLS_REL, "lib", "gate_file_tiers.mjs"));
  const grab = (name) => {
    const i = src.indexOf(name);
    if (i < 0) return new Set();
    const s = src.indexOf("[", i);
    const e = src.indexOf("];", s);
    if (s < 0 || e < 0) return new Set();
    return new Set((src.slice(s, e).match(/"[^"]+"/g) || []).map((x) => x.slice(1, -1)));
  };
  return { hardcoded: grab("GATE_FILES_HARDCODED"), auto: grab("GATE_FILES_AUTO") };
}

function npmScriptsFor(root) {
  let scripts = {};
  try {
    scripts = JSON.parse(readSafe(path.join(root, "package.json"))).scripts || {};
  } catch {
    return new Map();
  }
  const byTool = new Map();
  for (const [name, body] of Object.entries(scripts)) {
    for (const m of String(body).matchAll(/build\/tools\/([A-Za-z0-9_/.]+\.mjs)/g)) {
      const key = `build/tools/${m[1]}`;
      if (!byTool.has(key)) byTool.set(key, []);
      if (!byTool.get(key).includes(name)) byTool.get(key).push(name);
    }
  }
  return byTool;
}

// Human triage reports record verdicts as prose under a "### <path>" (or "## <path>") heading. Pull
// only the FALSE POSITIVE lines: a settled "this is not a bug, because X" is the single most useful
// thing to hand a reviewer that is about to raise it for the fourth time.
function settledFalsePositives(root) {
  const byFile = new Map();
  for (const name of TRIAGE_REPORTS) {
    const text = readSafe(path.join(root, "build", "audit", name));
    if (!text) continue;
    let currentFile = "";
    for (const line of text.split("\n")) {
      const heading = line.match(/^#{2,4}\s+.*?(build\/[A-Za-z0-9_/.]+\.mjs)/);
      if (heading) {
        currentFile = heading[1];
        continue;
      }
      if (!currentFile || !/FALSE POSITIVE/i.test(line)) continue;
      const cleaned = line.replace(/^[\s\-*>|]+/, "").replace(/\*\*/g, "").trim();
      if (cleaned.length < 25) continue;
      if (!byFile.has(currentFile)) byFile.set(currentFile, []);
      const list = byFile.get(currentFile);
      if (list.length < 6 && !list.includes(cleaned)) list.push(cleaned.slice(0, 400));
    }
  }
  return byFile;
}

const JUDGE_RE = /^(audit|verify|validate|stage|test)_|^(reset_episode|run_episode|final_acceptance)\.mjs$/;

/**
 * Builds the index once; call contextFor() per file. Cheap (a few dozen ms over ~130 files) but
 * still worth hoisting out of a per-file loop that runs with concurrency 25.
 */
export function buildIndex(root) {
  const files = listToolFiles(root);
  const tiers = gateTiers(root);
  const scripts = npmScriptsFor(root);
  const fps = settledFalsePositives(root);

  const sources = new Map();
  const exportsByFile = new Map();
  for (const abs of files) {
    const relPath = rel(root, abs);
    const src = readSafe(abs);
    sources.set(relPath, src);
    exportsByFile.set(relPath, exportedSymbols(src));
  }

  // importers: who imports X. Resolve each relative specifier against the importer's directory.
  const importsByFile = new Map();
  const importersByFile = new Map();
  for (const [relPath, src] of sources) {
    const resolved = [];
    for (const spec of localImports(src)) {
      const abs = path.resolve(root, path.dirname(relPath), spec);
      const target = rel(root, abs);
      if (!sources.has(target)) continue;
      resolved.push(target);
      if (!importersByFile.has(target)) importersByFile.set(target, []);
      importersByFile.get(target).push(relPath);
    }
    importsByFile.set(relPath, resolved);
  }

  return { root, tiers, scripts, fps, exportsByFile, importsByFile, importersByFile };
}

export function contextFor(index, relPath) {
  const lines = [];
  const tier = index.tiers.hardcoded.has(relPath)
    ? "HARDCODED (pinned to a user-approved baseline; any edit requires human reapproval)"
    : index.tiers.auto.has(relPath)
      ? "AUTO (self-repins after the HARDCODED block is clean)"
      : "not gate-registered";
  lines.push(`Gate tier: ${tier}`);

  const base = relPath.split("/").pop();
  if (JUDGE_RE.test(base)) {
    lines.push(
      "Role: this is a JUDGE/orchestrator. It is an INDEPENDENT REVIEWER of another tool's output -- it is supposed to be strict, and it is supposed to refuse when it cannot evaluate its input."
    );
  }

  const scripts = index.scripts.get(relPath);
  lines.push(
    scripts?.length
      ? `Invoked by npm script(s): ${scripts.join(", ")} (each wrapped by stage_runner.mjs, which issues the stage capability)`
      : "Not invoked by any npm script directly -- it is either a library, or run by another tool."
  );

  const imports = index.importsByFile.get(relPath) || [];
  if (imports.length) {
    lines.push("Imports from this repo (exported symbols listed -- treat these as AVAILABLE, not missing/duplicated):");
    for (const target of imports) {
      const symbols = index.exportsByFile.get(target) || [];
      lines.push(`  - ${target}: ${symbols.length ? symbols.join(", ") : "(no named exports found)"}`);
    }
  }

  const importers = index.importersByFile.get(relPath) || [];
  if (importers.length) {
    lines.push(
      `Imported by: ${importers.slice(0, 12).join(", ")}${importers.length > 12 ? ` (+${importers.length - 12} more)` : ""}`
    );
    lines.push(
      "  A guarantee enforced by one of these callers is NOT a defect in this file. If you believe a check here is missing or bypassable, consider that the caller may already enforce it."
    );
  }

  const settled = index.fps.get(relPath);
  if (settled?.length) {
    lines.push("ALREADY ADJUDICATED as false positives by a human review of this exact file -- do not report these again:");
    for (const entry of settled) lines.push(`  - ${entry}`);
  }

  return lines.join("\n");
}
