# Competitor reference-video drop

Place the original downloaded MP4 files in this directory without recompressing them.
Keep audio enabled. Highest available source quality is preferred; 1080p is sufficient.

## Requested files

1. `01-consumer-exposed-bread.mp4`  
   https://www.youtube.com/watch?v=AyvuLwy8m78

2. `02-protect-our-plates-yogurt.mp4`  
   https://www.youtube.com/watch?v=Lxq6Ve72cWs

3. `03-dishclosure-coffee.mp4`  
   https://www.youtube.com/watch?v=7xHBxotcKk4

4. `04-hidden-elder-honey.mp4`  
   https://www.youtube.com/watch?v=_3rJENyV3w8

5. `05-in-plain-bite-fast-food.mp4`  
   https://www.youtube.com/watch?v=TV-Adg3E9nE

## Optional useful sidecars

- original uploader subtitles or auto-captions as `.srt` or `.vtt`;
- video description as `.txt`;
- thumbnail as `.jpg` or `.webp`.

Do not trim, normalize, denoise, change frame rate, or transcode the references. Exact
audio levels, encoded frames, and transition durations are part of the analysis.

## Completed analysis

- shot-boundary and average-shot-length measurements by section;
- exact transition families, durations, overlays, light leaks, blur/dip behavior;
- native caption and emphasis timing;
- music bed changes, ducking, loudness, silence, and section resets;
- transient/SFX timing and likely cue family;
- product-still motion, cutout, collage, foreground/background, and source-credit use;
- reusable Grocery Verdict presets plus regression thresholds.

Outputs are in `analysis/`; the synthesis is `REFERENCE_VIDEO_FORENSICS.md`.
The original MP4 files remain local and git-ignored.
