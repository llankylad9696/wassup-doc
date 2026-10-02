import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {readJsonStreamSync} from "../../build/tools/lib/streaming_json.mjs";

/** Raised by a mapper when required producer evidence is absent or not bound to this episode. */
export class EvidenceError extends Error {
  constructor(reason, errors = [], extra = {}) {
    super(`${reason}: ${errors.join("; ")}`);
    this.name = "EvidenceError";
    this.reason = reason;
    this.errors = [...errors];
    this.extra = extra;
  }
}

/**
 * Read-only view of producer evidence for one episode. Every file a mapper reads
 * is hashed and recorded so the stage result is bound to exact evidence bytes.
 */
export function createEvidenceContext({ root, episode, head, identity, prior = {} }) {
  const reads = new Map();
  const resolve = (relative) => path.join(root, relative.replaceAll("EP###", episode));
  const record = (relative, bytes) => {
    const rel = relative.replaceAll("EP###", episode);
    reads.set(rel, createHash("sha256").update(bytes).digest("hex"));
    return rel;
  };
  const recordDigest = (relative, digest) => {
    const rel = relative.replaceAll("EP###", episode);
    reads.set(rel, digest);
    return rel;
  };
  const ctx = {
    root,
    episode,
    head,
    identity,
    prior,
    exists(relative) {
      return fs.existsSync(resolve(relative));
    },
    readText(relative) {
      const file = resolve(relative);
      if (!fs.existsSync(file)) throw new EvidenceError("evidence_missing", [`${relative.replaceAll("EP###", episode)} does not exist`]);
      const bytes = fs.readFileSync(file);
      record(relative, bytes);
      return bytes.toString("utf8");
    },
    readJson(relative) {
      const file = resolve(relative);
      if (!fs.existsSync(file)) throw new EvidenceError("evidence_missing", [`${relative.replaceAll("EP###", episode)} does not exist`]);
      try {
        const digest = createHash("sha256");
        const fd = fs.openSync(file, "r"), buffer = Buffer.alloc(8 * 1024 * 1024);
        try { let count; while ((count = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) digest.update(buffer.subarray(0, count)); }
        finally { fs.closeSync(fd); }
        recordDigest(relative, digest.digest("hex"));
        return readJsonStreamSync(file);
      } catch (error) {
        throw new EvidenceError("evidence_malformed", [`${relative.replaceAll("EP###", episode)}: ${error.message}`]);
      }
    },
    /** Optional read: returns null instead of throwing when absent. */
    tryReadJson(relative) {
      return ctx.exists(relative) ? ctx.readJson(relative) : null;
    },
    requireEpisode(value, relative) {
      if (value !== episode) throw new EvidenceError("evidence_episode_mismatch", [`${relative} is bound to ${value ?? "no episode"}, expected ${episode}`]);
    },
    evidence() {
      return [...reads.entries()].map(([file, sha256]) => ({ path: file, sha256 })).sort((a, b) => a.path.localeCompare(b.path));
    }
  };
  return ctx;
}

export function baseStageInput(stageId, ctx) {
  return {
    stageId,
    runIdentity: ctx.identity.runIdentity,
    projectIdentity: ctx.identity.projectIdentity,
    episodeIdentity: ctx.identity.episodeIdentity,
    expectedHead: ctx.head,
    actualHead: ctx.head
  };
}

export const secToMs = (sec) => Math.round(Number(sec) * 1000);
