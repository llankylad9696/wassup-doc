# W709: Metachlorian implementation facts (JeremySNR/Metachlorian)

Source: `gh api repos/JeremySNR/Metachlorian/contents/<path>` for four files under `core/metachlorian/`:
`media/ffmpeg.py` (505 lines), `analysers/fusion.py` (460), `search/engine.py` (779), `llm.py` (454).
Line numbers refer to those files on the default branch. Facts only, no recommendations.

Scope limit: shot segmentation, embedding indexing, OCR, quality metrics, face and VLM producers, `VectorStore`
(`search/vectors.py`) and `analysers/base.py` are imported by these files but are NOT in the four files read.

## 1. Shot boundary detection

- Not found in the four files. No scene score, PySceneDetect, TransNet, histogram comparison, fade or dissolve code.
- `ffmpeg.py:300-301` (`make_proxy`) forces a fixed GOP and disables x264 scene-cut keyframes:
  `"-g", str(gop), "-keyint_min", str(gop), "-sc_threshold", "0"`. This is encoding, not boundary detection.
- Shot data consumed by fusion, `fusion.py:111-113`:
  `seg = ctx.output_of("shots")`, `change = seg.get("visual_change", [])`, `blank = set(seg.get("blank_shots", []))`.
  The producer of the `shots` output is not in the files read.
- Shot usability uses duration and blankness: `fusion.py:245` `usable = not is_blank and dur >= 1.0 and not severe`.

## 2. Per-shot analysers and fusion

- Required analysers, `fusion.py:96`:
  `requires = ("shots", "keyframes", "motion", "quality", "audio", "speech", "people", "ocr", "visual_tags", "caption", "embed")`
- Signals fusion reads (`fusion.py:105-109`): camera.movement, camera.shot_size_measured, people.count, people.faces,
  people.centred_face, audio.speech_ratio, audio.transcript, pacing.motion_energy, pacing.audio_energy, quality.sharpness,
  quality.stability, quality.flags_measured, graphics.title, graphics.text_area, content.ocr_text,
  content.objects_detected, composition.saliency_centre, people.boxes, vlm.record, zs.* (setting, time_of_day, weather,
  season, shot_size, camera_angle, concepts), pacing.visual_variety.
- Model/engine producing each signal: VLM record (`vlm.record`, `fusion.py:135`) and zero-shot `zs.*` (`fusion.py:136`) are
  consumed here; the models are not named in these files. OCR engine name: not found. CLIP/SigLIP indexing: not found
  (SigLIP is used only at query time, see section 3). Laplacian variance: not found; fusion consumes `quality.sharpness`
  and normalises it, `fusion.py:246`:
  `score = float(np.clip(0.45 * min(1.0, sharp / 0.45) + 0.25 * (stab if stab is not None else 0.7) + 0.3 * (0 if severe else 1), 0, 1))`
  Face detector: not named (`people.faces` consumed). Captioning: VLM `caption` (`fusion.py:199-200`) or template fallback
  (`fusion.py:330-331`, `template_caption` at `fusion.py:425-460`).
- Keyframe-level code: not found. Fusion works per shot. `ffmpeg.py` provides sampling primitives only:
  `make_sprites` `ffmpeg.py:429` `vf = f"fps=1/{interval},scale=...,tile={cols}x{rows}"` (default interval 1.0, `ffmpeg.py:415`);
  `frame_at` accurate seek `ffmpeg.py:370-381`; `iter_frames` `ffmpeg.py:338-367`.
- Combination pipeline: `FusionAnalyser.run` (`fusion.py:103-130`): `_rules` per shot (`fusion.py:133`) into `records[s.id]`,
  then `_context_roles` (`fusion.py:284-333`), then optional `_llm_refine` (`fusion.py:336-419`), then each field written
  with `ctx.shot_signal(s, field, val, conf)` (`fusion.py:122-129`).
- Source weights, `fusion.py:24`: `W_VLM, W_MEASURED, W_ZS = 0.75, 1.0, 0.55`.
- Single-value pick (`pick_single`, `fusion.py:32-47`): sums confidence per term across sources;
  `conf = min(0.97, score[best] / max(total, 1e-9) * (0.55 + 0.15 * agree))`.
- Multi-value merge (`merge_multi`, `fusion.py:50-69`): best confidence per source, noisy-OR across sources,
  drop below `keep` (default 0.3), cap at `limit` (default 6).
- Pace (`pace_label`, `fusion.py:72-90`):
  `score = 0.35 * m + 0.25 * c + 0.15 * a + 0.25 * length`, with `c = min(1, change * 6)`, `length = clip(1 - (duration - 1) / 12)`,
  and `a` defaulting to 0.3. Labels: score < 0.12 still, < 0.3 slow, < 0.5 moderate, < 0.7 fast, else frenetic.
- Camera movement: measured motion plus aerial evidence (`fusion.py:139-157`); "aerial" added when combined evidence >= 0.45.
- Shot size and angle: `pick_single` over measured size (0.6 * W_MEASURED), VLM (W_VLM), zero-shot (W_ZS) (`fusion.py:159-176`).
- Severe flags that make a shot unusable, `fusion.py:244`: `severe = {"out_of_focus", "underexposed", "overexposed"} & set(flags)`.
  Stability < 0.2 adds `camera_shake` (`fusion.py:240-241`).
- Vertical crop (`_vertical_crop`, `fusion.py:258-282`): window = `(9/16) / aspect`; x-centre = median of face centres
  (fallback: person boxes, then saliency), clipped to the window; `safe = spread < win * 0.8`.
- Editorial role rules (`fusion.py:294-316`): blank -> transition; title -> title_card; speech + face -> a_roll and
  interview / piece_to_camera; else b_roll, plus establishing, general_view, insert, cutaway by rule.
- Measured fields are not changed by the LLM (`fusion.py:8-12` docstring; `_llm_refine` writes only summary, role, pace,
  mood, topics, suggested_uses).

## 3. Footage search ranking (`search/engine.py`)

- Entry point: `SearchEngine.search` (`engine.py:206`).
- Text-to-shot vector: `_text_vector` uses the SigLIP text tower (`engine.py:130-136`); visual-space search, top `POOL = 600`
  (`engine.py:33`, `engine.py:288-290`).
- "text" space is NOT fused: `engine.py:45` `FUSE_TEXT_SPACE = False`; comment `engine.py:291-294` cites nDCG@10 0.58 -> 0.73 without it.
  Its weight `text: 0.8` (`engine.py:41`) is unused while the flag is False.
- Keyword (FTS5 BM25): `fts_query` OR of tokens, prefix match for tokens of length >= 4 (`engine.py:96-102`).
  Column weights, `engine.py:53`: `FTS_COLS_WEIGHTS = (1.0, 0.8, 0.9, 1.2, 1.6, 0.5)` for caption, transcript, ocr, tags, place, filename.
  Query `bm25(shot_fts, ...)` ordered by score, `LIMIT POOL*3`, first `POOL` kept (`engine.py:310-323`).
  Token pruning: tokens in more than `COMMON_DF = 0.08` of shots dropped when library >= 50,000 shots (`engine.py:34`, `engine.py:626-641`).
- Exact-words list: `fts_all_query` AND across transcript, ocr, place, filename (`engine.py:105-114`), kept only if matches
  <= `max(50, 0.02 * shot_count)` (`engine.py:42`, `engine.py:331`).
- Vocabulary preferences ("terms" list): per-shot sum of max confidence per vocab, top `POOL * 2` (`engine.py:335-363`).
- Query-by-example / similar-to: visual cosine, top `POOL` (`engine.py:276-286`).
- Fusion: weighted reciprocal rank fusion, `RRF_K = 60` (`engine.py:36`):
  `fused[sid] = fused.get(sid, 0.0) + wgt / (RRF_K + rank + 1)` (`engine.py:381-383`).
  Weights, `engine.py:41`:
  `{"vector": 1.0, "text": 0.8, "keyword": 0.9, "exact": 2.0, "terms": 0.3, "people": 0.5, "quality": 0.15, "example": 1.4}`.
- Post-fusion adjustments: pool cap `POOL_CAP = 4000` (`engine.py:33`, `engine.py:385`); soft people preference adds
  `WEIGHTS["people"] / (RRF_K + 1)` when count >= preferred (`engine.py:400-405`); quality prior
  `fused += WEIGHTS["quality"] * q / (RRF_K + 1)`, and `fused *= 0.85` when `usable == 0` (`engine.py:406-411`).
- Reranker (cross-encoder or LLM rerank): not found.
- Vector index internals (ANN library, parameters): not found in these files (`VectorStore` not read).
- Strength (absolute match, used for strong-first ordering), `engine.py:513-546`:
  SigLIP probability `p = 1 / (1 + exp(-(c * enc.scale + enc.bias)))` (`engine.py:539`); `st = clip((log10(p) + 4) / 4, 0, 1)` (`engine.py:540`).
  Exact match -> `max(st, 0.95)` (`engine.py:541-542`). Keyword evidence -> `max(st, 0.45 + 0.5 * evidence)` (`engine.py:543-544`).
  Evidence = share of query keywords found in transcript/OCR snippets (`engine.py:499-511`).
  Thresholds, `engine.py:50`: loose 0.25, balanced 0.4, strict 0.6 (default balanced, `engine.py:462`).
  Strong results placed first, order kept within each group (`engine.py:463-466`).
- Filter paths: selective filters with <= `SELECTIVE = 20000` candidates are scored exactly (`engine.py:32`, `engine.py:250-252`);
  broad filters applied to the pool in SQL after retrieval (`engine.py:387-395`).
- Rights gate applied to the ranked pool (`engine.py:413-450`); results carry `why` explanations (`engine.py:657-717`).

## 4. LLM use (`llm.py`, `fusion.py`)

- Providers (`llm.py:3-7`): `custom` (OpenAI-compatible: llama.cpp, Ollama, LM Studio, vLLM; local by default);
  `openai` / `openrouter` (hosted, API key); `codex` (ChatGPT subscription via `codex exec`, no API key).
  Factory: `llm.py:395-396` `make_client`. Model id comes from settings (`ep.model`); default model name: not in these files.
- Hosted gate: `llm.py:176-177` and `llm.py:330-331` refuse hosted calls unless `allow_remote` is true.
- Request body (`llm.py:192-208`): hosted -> `max_completion_tokens` (openai) or `max_tokens` (others), at least 2000;
  local -> `temperature` from endpoint config and `max_tokens`.
- Structured output (`llm.py:200-202`):
  `body["response_format"] = {"type": "json_schema", "json_schema": {"name": "record", "strict": True, "schema": strict_schema(schema)}}`.
  On HTTP 400/422 with schema-related errors, falls back to `json_object`, then plain (`llm.py:234-238`);
  plain mode appends the schema as text (`llm.py:204-207`).
  `strict_schema` strips `minLength, maxLength, minItems, maxItems, minimum, maximum, pattern, format` (`llm.py:59`, `llm.py:102-117`).
  Local checks instead: `coerce` trims lists/strings to limits (`llm.py:120-130`); `jsonschema.validate` plus `extra_check` (`llm.py:154-158`).
- Retry: `structured()` one corrective retry carrying the validation error (`llm.py:139-167`), then `ValidationFailed`.
  HTTP `_post` (`llm.py:210-228`): 4 attempts; retries on 408, 429, >= 500 and transport errors; honours `retry-after` (<= 60 s);
  otherwise exponential backoff `1.5 * 2**attempt` with jitter.
- Codex client (`llm.py:326-392`): `codex exec --ignore-user-config --ephemeral --sandbox read-only --output-schema ... --json`,
  with `model_reasoning_effort="low"`, `web_search="disabled"`, shell tool and multi-agent disabled (`llm.py:376-380`).
  Images attached, max 10 (`llm.py:252`, `llm.py:357-371`). Timeout min(`timeout_s`, 300 s) (`llm.py:383`).
  Daily request cap via ledger file, UTC day (`llm.py:289-323`, `llm.py:353`).
- Fusion use (`fusion.py:336-419`):
  - Batch of 6 shots per call (`fusion.py:355`, `fusion.py:390`); parallel via `ThreadPoolExecutor(max_workers=effective_concurrency)` (`fusion.py:391-392`).
  - `retries=1`, `max_tokens=1600` (`fusion.py:384`).
  - System prompt: "You are a senior video editor finishing a footage log..." (`fusion.py:373-374`).
  - Per-shot evidence sent: caption, camera movement, shot size, setting, people count, speech[:200], OCR[:120], rule role, rule pace (`fusion.py:361-372`).
  - Schema (`fusion.py:339-353`): summary 10-300 chars; role enum from `shot_role` vocab (1-3 items); pace enum; mood enum (<= 2);
    topics (<= 4, <= 40 chars); suggested_uses (<= 3, <= 60 chars). Indexes must cover 0..n-1 (`fusion.py:380-381`).
  - Pace may move by one step only from the rule label (`fusion.py:407-410`).
  - Rejected batch -> `fusion.flag` on each shot (`fusion.py:394-397`); transport error -> `{"used": False, "error": ...}` (`fusion.py:399-400`).

## 5. Caching and incremental re-analysis

- Codex response cache (`llm.py:344-352`, `llm.py:390-391`): key = sha256 of `{"v": 1, "model", "m": messages, "s": schema}`;
  file `data_dir/cache/codex/<key>.json`. A changed model, prompt or schema changes the key. No expiry or explicit invalidation in the file.
  Cache hit returns `{"cached": 1}` and skips the ledger (`llm.py:351-353`).
- ChatClient (hosted/local): no response cache (`llm.py:210-245`).
- Analyser version/config: `FusionAnalyser.version = "1.3.0"` (`fusion.py:95`); `config()` returns LLM model, vocab summary, `rules: 1` (`fusion.py:100-101`).
  How a version or config change triggers re-analysis: in `analysers/base.py`, not read: not found in these files.
- Search-side caches: person names refreshed every 30 s (`engine.py:591-600`); shot count every 60 s (`engine.py:643-647`).
- Sprite rebuild: `make_sprites` deletes existing `sprite_*.jpg` before regenerating (`ffmpeg.py:427-428`).
- Proxy write: output goes to `.tmp.mp4` then is renamed (`ffmpeg.py:290`, `ffmpeg.py:308`); fallback chain on error (`ffmpeg.py:296-307`).
- No incremental re-analysis rule (input hash, per-shot dirty flag) found in these four files.

## Not found in the four files

Shot boundary detector; fade/dissolve handling; OCR engine name; CLIP/SigLIP indexing code; Laplacian variance; face detector name;
captioning model name; reranker; ANN parameters; default LLM model; base-level incremental re-analysis rule.
