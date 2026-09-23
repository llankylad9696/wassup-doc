import { EvidenceError } from "../evidence_context.mjs";

const PIPELINE_STATE = "PIPELINE_STATE.md";
const STAGE_STATUS = "build/STAGE_STATUS.md";
const CURSOR = "build/episode_cursor.json";
const CONTROL_PACKET = ".codex/control-packet.json";

function requireText(ctx, relative) {
  const text = ctx.readText(relative);
  if (!text.trim()) throw new EvidenceError("evidence_malformed", [`${relative} must not be empty`]);
  return text;
}

export function mapInput(ctx) {
  requireText(ctx, PIPELINE_STATE);
  requireText(ctx, STAGE_STATUS);
  const cursor = ctx.readJson(CURSOR);
  ctx.requireEpisode(cursor.episode, CURSOR);
  if (typeof cursor.stage?.id !== "string" || typeof cursor.nextAction !== "string") {
    throw new EvidenceError("evidence_malformed", [`${CURSOR} must include stage.id and nextAction`]);
  }

  const controlPacket = ctx.readJson(CONTROL_PACKET);
  if (typeof controlPacket.current_revision_sha !== "string" || !/^[a-f0-9]{40}$/i.test(controlPacket.current_revision_sha)) {
    throw new EvidenceError("evidence_malformed", [`${CONTROL_PACKET} current_revision_sha must be a 40-character commit SHA`]);
  }

  return { controlPacket };
}
