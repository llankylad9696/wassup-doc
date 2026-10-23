# W709 - FootageFlow (xcslys99/FootageFlow) factual report

Source: `gh api repos/xcslys99/FootageFlow/contents/<path>` at default branch, read-only.
Line refs marked exact (`L`) come from grep -n; `~L` are estimated from sed chunk position. Nothing committed.

Files read: Utilities/SearchRelevanceEngine.swift (520 lines), Utilities/MultilingualQueryEngine.swift (511), Services/YTDLPService.swift (506), Services/DownloadManager.swift (531), Services/ProjectWorkflow.swift (L1093-1243 plus grep -n for fingerprint|duplicate|dedupe|hash).

## 1. Candidate scoring against a query

Path: `Utilities/SearchRelevanceEngine.swift`.

- Normalisation (L431-440, `normalize`): fold case and diacritics, replace each run of non-letter/non-digit with a space, collapse spaces.
- Tokenisation (L441, `tokens`): split normalised text on spaces.
- Phrase match (L449-459, `contains`): CJK needles (U+3000-U+9FFF) use substring match; all other needles match only as whole space-padded tokens.
- Stemming: none. The only morphology is `literalAliases` (L424-430), which adds or drops a trailing "s" for literal tokens longer than 3 chars. Concept aliases are not stemmed.
- Synonyms: hand-written alias lists per concept in `private static let rules` (L42-~141), e.g. `place.taiwan` aliases "台湾", "taiwan", "taipei" (~L43-47). Concept IDs include place.*, topic.*, event.apollo11.
- Concept extraction (`intent`, L153-203): every rule whose alias occurs in the normalised original query becomes a required concept group. If none match, one `literal.query` group is created from the query tokens plus supporting-query tokens (~L166-176). Otherwise literal leftover fragments add groups up to a total of 4 (~L185-192, via `QueryIntentPreserver.residuals`, not in the read files).
- Translated/expanded queries (`supportingQueries`) can only add aliases to existing groups. The code comment states they "must never add a new mandatory concept group" (~L158-160).
- Field weights (`assess`, L204; field array ~L218-235): title 1.0 (0 if `syntheticTitle`), tags 0.86, categories 0.74, description 0.56, creator 0.18 (no coverage), matchedQuery 0.06 (0.54 only for trusted Pexels fallback).
- Per-group score = max weight of any field containing an alias. Base = mean of group scores.
- Final score (~L262-268): `min(1.4, mean + providerSignal + titleBonus + metadataBonus + phraseBonus)`. providerSignal = clamp(provider relevanceScore, 0-1) x 0.07. titleBonus = titleCovered/groups x 0.13. metadataBonus = metadataCovered/groups x 0.07. phraseBonus = 0.12 if the normalised original query is in the title.
- Provider strictness (L149-151): `stricterProviders` = peertube, libraryOfCongress, internetArchive, youtube. They get a +0.04 threshold adjustment (L271) and tighter coherence window (24 tokens vs 36, ~L274).
- Required-concept eligibility (L318-332, `switch mode`):
  - precise: all groups covered, each group score >= 0.74, coherent, context-compatible, score >= 0.82 + strict.
  - balanced: all groups covered, coherent, context-compatible, score >= 0.52 + strict.
  - broad: >= 1 group covered and score >= 0.18 + strict/2.
- Coherence (~L300-310 `coherentCoverage`; `minimumConceptWindow` L461-515): smallest token window that contains an alias from every group must be <= coherenceWindow.
- Context rejection (`contextCompatible`, ~L300-310): (a) a conflicting place alias is in strong metadata; (b) a distractor word is present while a non-place topic is uncovered (`distractorSignals` L144-148: news, politics, election, military, song, music, concert, ...); (c) >180 description tokens on a stricter provider with no strong concept hit; (d) >12 metadata tokens on a stricter provider with a topic not in title/description.
- `rank` (L336-377): only eligible items survive. Language bonus is added after eligibility: 0.035 / 0.025 / 0.015 for language priority 0 / 1 / 2 (~L355-370). Sort: relevanceScore desc, then provider score desc, then stableID.
- Multilingual concept table is separate from this one. `MultilingualQueryEngine.concepts` (L20-~265) is a second, partly different alias/term table.

## 2. Query translation / expansion into other languages

Path: `Utilities/MultilingualQueryEngine.swift`.

- Model-based: not in this file. Only input is `translatedSupplement: String?` (`plan` parameter, L266-267), used only when no concept matched (~L305-311). Its source is outside the read files.
- Rule-based: a hand-written lexicon. `concepts` (L20-~265): each `Concept` has `aliases` and `terms: [AppLanguage: String]`. Language list = keys of `AppLanguage` (not in read files); the terms cover the 10 values seen in code: english, simplifiedChinese, traditionalChinese, spanish, brazilianPortuguese, japanese, korean, german, french, russian.
- Language detection `detectLanguage` (L325-355): Japanese kana (U+3040-30FF), Hangul (U+AC00-D7AF), Cyrillic (U+0400-04FF), specific CJK strings, then traditional-character regex, then Simplified (U+3400-9FFF), then word-marker counts for es/pt/de/fr/en (~L340-355). Fallback = caller language.
- Order of languages (`languageOrder` L356-359): input language, interface language, english, then all `AppLanguage.allCases`. `languagePriority` (L360-365) = index in that order.
- Localised string (`localizedQuery` L366-399, `compoundQuery` L400): place + food ordering by language: CJK/ja no space, es/pt/fr "X de Y", de hyphen, ru "X Y", default "X Y". Literal residuals are prepended.
- Visual expansions (`visualExpansions` L407-453): hard-coded extra query strings only for specific concept pairs, e.g. Guangzhou+food in all 10 languages, Taiwan+food English only, city+night English, Apollo 11 English, burger English. Max 2 per language (`prefix(2)`, in `plan`).
- Output: `plan` (L266-323) builds one keyword per language plus visual expansions. Deduplicated by language+normalised text (`deduplicated` L494-~505), capped at 14 keywords (`prefix(14)`).
- Which provider receives which language: not found in these files. The file has no provider identifiers.

## 3. Partial-video download, format and resolution

Path: `Services/YTDLPService.swift`; orchestration in `Services/DownloadManager.swift`.

- Analysis (`analyze`, ~L26-50): `--no-playlist --skip-download --dump-single-json --socket-timeout 15` (L38). Formats map to `LinkMediaFormat` (~L300-310). Formats with `has_drm` are dropped.
- Search (`search`, ~L55-70): `--flat-playlist --dump-single-json --playlist-end N` with `ytsearch<N>:<query>` (L59-60). N clamped to 1...60.
- Download (`download`, ~L77-110). Base args (L81-88): `--no-playlist --no-overwrites --socket-timeout 15 --retries 1 --fragment-retries 1 --newline`, progress template `download:FFPROGRESS:...` (L83-84), `--format <options.effectiveFormatSelector>` (L84-85), `--paths`, `--output`, `--print after_move:FFFILE:...` (L87). Timeout 60 x 60 seconds.
- Format selection: `--format` takes `options.effectiveFormatSelector`. The selector string is built in `YTDLPDownloadOptions`, which is NOT in the read files. Resolution selection: not found in the read files.
- Partial download (clip): if `options.clipRange` is set (L92-94):

  ```
  if let clipRange = options.clipRange {
    arguments += ["--download-sections", clipRange.sectionArgument, "--force-keyframes-at-cuts"]
  ```

  `clipRange.sectionArgument` is defined outside the read files. No ffmpeg `-ss` seek and no HTTP byte-range code is present in these files. Clipping is delegated to yt-dlp `--download-sections`.
- Merge: `--merge-output-format mp4` when clipRange is set or preset is editingCompatibleMP4 (L95-99). Audio-only preset: `--extract-audio --audio-format m4a --audio-quality 0` (L100-102).
- Subtitles: `--write-subs`, plus `--sub-langs` if set (L103-107).
- ffmpeg location: `--ffmpeg-location` from `FFmpegToolLocator` (L89-91).
- Editing-compatible post-pass (`transcodeEditingCompatible`, ~L139-185): `ffmpeg -i <in> -map 0:v:0 -map 0:a:0?`. If `isEditingCompatibleSource` (ffprobe: mp4, h264, yuv420p, audio aac) then `-c copy`. Else `-c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p -c:a aac -b:a 192k` (L161). `-movflags +faststart -progress pipe:1`. Output verified by `verifyEditingCompatible`. Ffmpeg progress from `out_time_ms=` (`ffmpegProgressSeconds` L279-285). Progress percentage: download 0-75%, transcode 75-99% (~L137, ~L173).
- Progress parsing: `progressUpdate` (L267-278) parses `FFPROGRESS:<percent>|<speed>`.
- Error mapping: `mapFailure` (L231-~265) maps message substrings to ProviderError (429, video unavailable, geo, sign-in, unsupported URL).
- Caller (`DownloadManager.swift`): `start` (L100) and `retry` (L152) route `asset.effectiveDownloadStrategy == .ytDLP` to `enqueueExternal` (L144, L178). Other assets use direct URLSession with `downloadTask(with:)`.
- External queue is serial: `externalActive` (L255, L325) allows one yt-dlp job at a time.
- Source URL: `ytDLPSourceURL` metadata, else `sourcePageURL` (`runExternal` L259-268).
- Direct URLSession path: max 3 concurrent (`enqueue` L204-221, `activeCount < 3`). `httpMaximumConnectionsPerHost = 3`, `timeoutIntervalForResource = 3600` (L92-93). Retry: up to 2 retries (L449, `retryCount < 2`).
- Output file names: `FileNameSanitizer` (not in read files).

## 4. Duplicate detection across providers

Path: `Services/ProjectWorkflow.swift`, L1093-1243 (plus grep -n results).

- Reasons (L1095-1102 `DuplicateReason`): sameProviderID, sameOriginalURL, sameDownloadURL, sameSHA256, possibleMetadata. `isExact` = sameProviderID, sameOriginalURL, sameSHA256.
- Canonical ID rule (`find`, L1155-1215):
  - sameProviderID (L1165-1168): key = `providerRaw|providerNativeID ?? stableID`.
  - sameOriginalURL (L1174): key = `URLCanonicalizer.canonical(sourcePageURL)`.
  - sameDownloadURL (L1183): key = `URLCanonicalizer.canonical(mediaURL)`.
  - sameSHA256 (L1190-1191): key = `hashes[stableID]`. The `hashes` map is passed in; its caller is not in the read files.
  - possibleMetadata (L1197-1205): key = folded title | folded creator | duration rounded to whole seconds | WxH. Keys starting `||` are skipped.
- URL canonicalisation (`URLCanonicalizer.canonical`, L1116-1143): requires http/https, lowercases scheme and host, drops user/password and fragment, removes one trailing slash, drops query params whose name is `utm_*`, `fbclid*`, or `gclid*` (`trackingPrefixes` L1119), sorts remaining query items by name.
- Thumbnail fingerprint: not found. `thumbnailURL` appears only as metadata (ProjectWorkflow.swift L15, L76, L115, L158, L779). No perceptual hash, no threshold.
- Hash: `FileHashService.sha256(of:)` (L1218-1229), streaming 1,048,576-byte chunks, custom `SHA256Hasher` (L1246). `cachedHash` (L1231-1241) reuses a cached value if path, size and mtime (within 1 s) match. Threshold: none; exact equality.
- Match rule: exact string equality on keys. No fuzzy threshold in any reason. Groups with >1 item are returned, sorted exact first, then by size (~L1207-1214).
- Download-time duplicate check (DownloadManager.swift L112): `DownloadPathSafety.matchesExistingDownload` against store downloads with the same stable asset ID, project and directory. A match marks the item completed with `download.duplicate`. File name collisions use `FileNameSanitizer.uniqueURL` (~L118, not in read files).
- YTDLPService canonical ID for yt-dlp items: `"\(source.lowercased()):\(value.id)"` (YTDLPService.swift ~L311).

## Not found or outside read files

- YTDLPDownloadOptions, EditingOutputPreset, clipRange.sectionArgument, effectiveFormatSelector: not in the four read utility/service files.
- QueryIntentPreserver, AppLanguage, SearchKeyword, DuplicateEvidenceNormalizer, DownloadPathSafety, FileNameSanitizer, SourceSidecar: not in read files.
- Callers that supply `translatedSupplement` and `hashes`: not in read files.
- Provider-to-language mapping: not found.
- Thumbnail or perceptual fingerprint: not found.
- Resolution choice logic: not found in read files.
