import path from "node:path";

const text = value => String(value ?? "").trim();

export function externalPublicationViolation(command, args = []) {
  const executable = path.basename(text(command)).replace(/\.(?:exe|cmd|bat)$/i, "").toLowerCase();
  const argv = Array.isArray(args) ? args.map(text) : [];
  if (executable === "git" && argv.some(value => value.toLowerCase() === "push")) return "git push is not authorized";

  const target = [executable, ...argv].join(" ").toLowerCase();
  if (/\b(?:youtube|tiktok|instagram|facebook|vimeo)\b.{0,120}\b(?:upload|publish|post)\b/.test(target) ||
      /\b(?:upload|publish|post)\b.{0,120}\b(?:youtube|tiktok|instagram|facebook|vimeo)\b/.test(target) ||
      /\bgit(?:\.exe)?\b(?:\s+[-\w./:=]+)*\s+push\b/.test(target) ||
      /\bvideos\.insert\b/.test(target) ||
      /\/(?:upload\/)?(?:youtube|tiktok|instagram|facebook|vimeo)\/[^\s]*(?:upload|publish|post)/.test(target) ||
      /\/upload\/(?:youtube|tiktok|instagram|facebook|vimeo)\//.test(target)) {
    return "platform upload or publication is not authorized";
  }
  return null;
}

export function assertNoExternalPublication(command, args = []) {
  const violation = externalPublicationViolation(command, args);
  if (violation) throw new Error(`external action refused: ${violation}`);
  return true;
}
