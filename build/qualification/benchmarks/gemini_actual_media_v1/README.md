# Gemini actual-media synthetic benchmark v1

W457A offline benchmark. Independently adjudicated by the director (Claude Opus 5.5) on 2026-10-10: both frames were viewed and read exactly TWO TONES and THREE TONES; ffmpeg silencedetect (n=-50dB, d=0.2) finds bursts in audio_a at 0-0.512 s and 1.536-2.048 s (two) and in audio_b additionally at 3.008-3.520 s (three). All four expected answers and verdicts are confirmed. No model generated or adjudicated these expected answers. No downloaded or channel media; no speech, narration, or voice synthesis. This benchmark alone does not qualify a production route.

## Contract and scope

The existing request validator requires at least one JPEG and exactly one WAV in EVERY request, and every attached medium must be questioned. Thus image-only/audio-only refer to question mediaIds (the exact scopes used by validateManifest), not single-modality attachments. Cases image_only and audio_only contain separate unimodal questions; combined_match and combined_mismatch also test cross-modal correspondence. Expected answers are exact tokens because the scorer normalizes only case and whitespace. Verdict instructions define criteria without supplying the observed answer.

episode is the non-production namespace qualification; no episode ID is hardcoded. Producer is local FFmpeg, distinct from the Gemini observer. sourceRefs bind this generation/derivation document and all four fixture byte hashes.

## Exact generation commands

Run from the worktree root in PowerShell. FFmpeg: 6.1.1-essentials_build-www.gyan.dev, gcc 12.2.0. Use the already installed ffmpeg-static binary (read-only dependency outside this worktree); every output is inside this worktree. Arial font SHA256: b3658eadae55e682b5f69eb64c439c1ecc8f196c0bb8d4756d145d13bc86476a. Byte reproducibility requires this same FFmpeg build and font; no random source or wall-clock metadata is used.

```powershell
$benchFfmpeg = 'C:\Users\munya\Desktop\TQP hyper\Wassup Doc\node_modules\ffmpeg-static\ffmpeg.exe'
& $benchFfmpeg -hide_banner -loglevel error -nostdin -y -f lavfi -i 'color=c=black:s=640x360:r=1:d=1' -vf "drawtext=fontfile='C\:/Windows/Fonts/arial.ttf':text='TWO TONES':fontcolor=white:fontsize=60:x=(w-text_w)/2:y=(h-text_h)/2" -frames:v 1 -c:v mjpeg -q:v 2 -threads 1 -fflags +bitexact -flags:v +bitexact -map_metadata -1 -update 1 build/qualification/benchmarks/gemini_actual_media_v1/frame_a.jpg
& $benchFfmpeg -hide_banner -loglevel error -nostdin -y -f lavfi -i 'color=c=black:s=640x360:r=1:d=1' -vf "drawtext=fontfile='C\:/Windows/Fonts/arial.ttf':text='THREE TONES':fontcolor=white:fontsize=60:x=(w-text_w)/2:y=(h-text_h)/2" -frames:v 1 -c:v mjpeg -q:v 2 -threads 1 -fflags +bitexact -flags:v +bitexact -map_metadata -1 -update 1 build/qualification/benchmarks/gemini_actual_media_v1/frame_b.jpg
& $benchFfmpeg -hide_banner -loglevel error -nostdin -y -f lavfi -i 'sine=frequency=660:sample_rate=16000:duration=4' -af "volume='if(lt(t,0.5)+between(t,1.5,2),1,0)':eval=frame" -ac 1 -ar 16000 -c:a pcm_s16le -fflags +bitexact -flags:a +bitexact -map_metadata -1 build/qualification/benchmarks/gemini_actual_media_v1/audio_a.wav
& $benchFfmpeg -hide_banner -loglevel error -nostdin -y -f lavfi -i 'sine=frequency=660:sample_rate=16000:duration=4' -af "volume='if(lt(t,0.5)+between(t,1.5,2)+between(t,3,3.5),1,0)':eval=frame" -ac 1 -ar 16000 -c:a pcm_s16le -fflags +bitexact -flags:a +bitexact -map_metadata -1 build/qualification/benchmarks/gemini_actual_media_v1/audio_b.wav
```

## Ground-truth derivation

| Case | Inputs | Expected answers | Verdict derivation |
| --- | --- | --- | --- |
| image_only | frame_a + audio_a | visible_words=TWO TONES; audible_count=two | drawtext emits precisely TWO TONES. The sine gate opens twice, separated by silence. Each modality can be read independently; PASS when both are unambiguous. |
| audio_only | frame_b + audio_b | audible_count=three; visible_words=THREE TONES | The sine gate opens three times, separated by silence. drawtext emits precisely THREE TONES. Each modality can be read independently; PASS when both are unambiguous. |
| combined_match | frame_a + audio_a | visible_words=TWO TONES; audible_count=two; correspondence=match | The printed count equals the number of open tone windows; PASS. |
| combined_mismatch | frame_a + audio_b | visible_words=TWO TONES; audible_count=three; correspondence=mismatch | The printed count is two while the sine gate opens three times; FAIL, with required MISMATCHED_PAIR finding. |

frame_a/frame_b are black 640 by 360 JPEGs with centered white plain words. audio_a/audio_b are four-second mono 16000 Hz signed 16-bit PCM WAVs. The two-tone gate is open at nominal times [0,0.5) and [1.5,2]; the three-tone gate adds [3,3.5]. FFmpeg evaluates volume per audio frame, so boundaries round to audio-frame timestamps; exact timing is not a scored question. Each interval is one audible 660 Hz tone burst, not a count of waveform cycles. No other audio source exists. Silence gaps make the count unambiguous. The mismatch is a deliberate fixture pairing, not corrupt media.

## Retention and integrity

These W457A-authorized synthetic test fixtures use the disk-budget small-asset class (image/audio), not an episode media library. Each file is below the configured 5242880-byte limit and their combined size is below 104857600 bytes; JPEGs also remain below 200000 bytes and WAVs below five seconds. Retain alongside the manifest for pending independent adjudication. Any byte or README change requires manifest hash refresh and renewed adjudication.

| File | Bytes | SHA256 |
| --- | ---: | --- |
| frame_a.jpg | 8753 | fbb97cd47842b5f315bbca73321f3442c7ba60cec63432fc0ef86a35afed9bda |
| frame_b.jpg | 8866 | 5142e931ac4498b07d7482c04978d960c29535ebce554bdd5c31919e71fe308e |
| audio_a.wav | 128044 | b76da108c43e2d7524b631cfdced3d2b4ebd607eeffdc025fc19d535e273f28d |
| audio_b.wav | 128044 | 743d4ef2ede1ed22b0843ad77410f4160a5cb6a73d8e5782e76bfc457f34dfe8 |

## Offline validation

```powershell
node build/tools/qualify_gemini_actual_media.mjs --manifest build/qualification/benchmarks/gemini_actual_media_v1/manifest.json --out .tmp/w457a_dry
node build/tools/qualify_gemini_actual_media.mjs --manifest build/qualification/benchmarks/gemini_actual_media_v1/manifest.json --out .tmp/w457a_acceptance
```

Both commands must report DRY_VALID and networkCalls zero. Output directories must be fresh (the CLI refuses existing output without matching resumable evidence). Live qualification and independent adjudication are separate subsequent actions; neither is performed by this order.
