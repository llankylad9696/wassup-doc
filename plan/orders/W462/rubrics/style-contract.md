# Universal craft and channel style contract

## Ownership and two layers

**Universal engine layer (proposed):** `build/config/craft/rubrics.v1.json`, `build/config/craft/sources.v1.json`, `build/config/craft/prompt-projections.v1.json`, and schemas under `build/schemas/`. Compile the fifty-four rows in this pack to data; engine code must never import from `plan/`. Each rule keeps `id`, `version`, `family`, `rule`, `why`, `check {kind, instruction, evidenceKinds}`, `stageIds`, `citationIds`, `constraintClass`, `defaultWeight`, `status` and `overrideable`. `kind` is `machine`, `reviewer`, or `both`; `status` is `active`, `candidate`, or `retired`. Stable IDs survive retirement. Checks described as reviewer questions must not be relabelled machine checks merely because an LLM returns a number.

**Channel layer (proposed):** relative to the channel checkout, `production/profile/craft_style.v1.json`; externally this is `channels/<slug>/production/profile/craft_style.v1.json` (the engine's documented sibling channel root is `../channels/<slug>`). The approved `ChannelProfileV2` gains optional `craftStyleRef {path, sha256}`. The selected profile already has approval/hash validation; it binds the complete style-file bytes. No fabricated approval statement, parallel authority record, or automatic profile approval is introduced. The existing canonical profile promotion route owns adoption.

The attached `ChannelCraftStyleV1.schema.json` is a proposed closed JSON schema, not a modification to the current engine. It allows only channel/profile identity, pack identity, enumerated preferences, bounded weights and evidence references. There is no freeform system prompt, model/provider selection, capability grant, safety override, voice selector, or episode-specific ID in the style file. Freeform rationale is evidence text and never executable instruction.

## Resolution and refusal

1. Existing factual/rights/input/route/spend/review/render gates always apply. Reject an override that conflicts with them; do not silently clamp or reinterpret it.
2. The approved profile, its standards and measured packaging patterns define channel constraints. The craft file cannot widen their bounds. For example, a requested reading-rate range must fit inside the profile's approved range.
3. Universal rule intent and checks are immutable through the channel layer. Overrides may change review emphasis from 0.5 to 2.0 only for allowed advisory rules; zero/disable is forbidden. Applicability is decided per item with a reason and evidence, not by a channel-wide disable switch.
4. Enumerated preferences influence selection among eligible treatments; they do not mandate an unavailable technique. `motionIntensity=restrained` can favour a subtle reveal; it cannot waive readable holds or make required motion evidence disappear.
5. Resolve IDs and hashes, check unique override IDs, ensure channel/profile identity matches the selected approved profile, and reject unknown rule versions, retired rules, unknown fields, unsafe paths and duplicate JSON keys. The schema alone does not prove these semantic conditions.

Non-overrideable IDs in v1: `SCR-04`, `SHOT-06`, `EDIT-05`, `SND-03`, `VO-01`, `VO-05`, `VO-07`, `PKG-02`. These combine craft with existing factual/input boundaries; the entire rule remains fixed. No new subjective hard gate is inferred from that classification. Other rule weights affect advisory prioritisation only.

## Freeze, reuse and files

At P00, resolve and validate the style and universal registry, snapshot canonical resolved data into `PipelinePolicyV1.craft`, and include exact registry/style/projection hashes in the freeze identity. Store `packVersion`, `packHash`, `styleHash`, `projectionHash`, `resolvedRules` and `preferences` there. A later stage reads the frozen policy, not a mutable current file. `buildP00FreezeIdentity`, `buildPipelinePolicy` and `loadBoundP00Context` must agree on the same bytes.

Opt-in migration: profiles without `craftStyleRef` retain their existing execution semantics. Once the reference is declared, a missing, malformed or mismatched pack/style fails closed; there is no fallback to an empty rubric. Enable a default-valued style for new channels through approved profile creation after validation. Do not retrofit EP001 or reinterpret old receipts as craft-reviewed. Mid-run changes use the existing supervisor input/release adoption path; never edit the frozen policy or receipts.

Engine sync must preserve `production/profile/craft_style.v1.json` as channel-owned. Confirm that classification in `channel_projects.mjs`/`channel_runtime_state.mjs` with a sync fixture. Retain small review and analytics JSON under the channel; never retain a book/media library or use this change to enlarge media retention.

## Example resolution (illustrative, not approved configuration)

A technical tutorial can choose `informationDensity=measured`, `motionIntensity=restrained`, `musicDensity=sparse`, and `narrationTone=conversational`, with `SHOT-02` weight 1.5. A sports explainer can use energetic motion and varied music while preserving the same shot-purpose, evidence, clarity and audio-intelligibility rules. Neither setting invents pacing targets; any numeric preferred hold/rate comes from an explicit approved channel interval.

Per-episode variation is expressed by the current requirements and beat rationale inside those preferences. It cannot modify the style file, weights or source policy midway through a run. An episode needing a different standing style requires a reviewed input/profile revision before the next freeze.
