# QMESjWQcM98 0s-180s (HTTP 200)

### Visual Editing Techniques Inventory

---

### 1. Footage / Asset Types
* **Stock Video:** Supermarket aisles, food prep, toast spreading, dairy factories, pouring oil, glass of water, shoppers.  
* **Archival Footage:** 1980s TV commercial ads (01:41–01:46).  
* **Historical/Period Re-enactment:** Traditional butter churner, grocer carving butter (01:12, 01:24, 01:31).  
* **Web/Document Screenshots:** Blog taste-test collage (00:48), press release document (00:58).  
* **Product Packshots:** Close-ups of butter tubs and blocks (00:31, 00:47, 00:53, 02:02).  
* **3D/CGI Renderings:** Digestive tract, liver highlight, virus shield model, abstract butter clouds (00:12–00:16, 00:27, 00:42).

---

### 2. Maps and Geography
* None present in this clip.

---

### 3. 3D Models / 3D Animation
* **Medical CGI (00:12–00:16):** 3D transparent torso highlighting gut, glowing red liver, and virus particles bouncing off an immune shield.  
* **Abstract CGI (00:27, 00:42):** Rendered butter clouds fly-through and creamy butter swirl fluid motion.

---

### 4. Annotations on Images / Documents / Labels
* **Text Highlighting (00:58):** Semi-transparent blue rectangular highlight box applied over specific paragraph text in press release.  
* **Background Dimming:** Background footage blurs/darkens behind graphics (00:17, 02:39).

---

### 5. On-Screen Text & UI
* **Title Card (00:00–00:03):** Large bold white text with black drop shadow ("7 Butter Brands The UK Should be WARNING About").  
* **Auto-Captions (00:00–03:00):** Centered dynamic lower-third subtitles synced to voiceover.  
* **UI Graphics & Animations:**  
  * Animated "Like" button with clicking cursor (02:49).  
  * Mobile YouTube screen recording with highlighted "Hype" button (02:52–03:00).

---

### 6. Layouts
* **Grid Collage (00:48):** Multi-image layout displaying 13 butter products from a taste test.  
* **Multi-Strip Banner (00:17, 02:39):** Horizontal multi-row gallery showing product packaging strips.

---

### 7. Motion
* **Ken Burns Effect:** Slow zoom/pan on historical photo (01:12), ceramic dish (01:16), and document screenshot (00:58).  
* **UI Cursor Motion:** Interpolated movement of mouse cursor clicking interactive elements (02:50, 02:54).

---

### 8. Transitions, Color Grade, Overlays
* **Glitch / Slice Wipe (00:17, 02:39):** Fast multi-line horizontal slice transition with chromatic blur.  
* **Color Grading:** High-contrast saturated modern video alternating with vintage black-and-white archive clips (01:12).

---

### 9. Sound Design Cues
* **Glitch / Whoosh SFX:** Syncs with slice transitions (00:17, 02:39).  
* **UI Clicks:** Mouse click sound effect synced to button animation (02:50).  
* **Background Music:** Continuous, tension-building dramatic background instrumental track.

---

### 10. Pacing
* **Average Shot Length (ASL):** ~1.5 to 2 seconds. Rapid, modern retention-focused editing rhythm.

---

### Top 5 Differentiating Techniques & Programmatic Automation

1. **Document Text Highlighter (00:58)**
   * *Code Automation:* Render PDF/HTML image in FFmpeg or HTML canvas. Overlay animated SVG/div with `background-color: rgba(blue, opacity)` driven by GSAP text bounding coordinates.

2. **Custom Multi-Strip Glitch Transition (00:17, 02:39)**
   * *Code Automation:* Slice frame into $N$ horizontal strip buffers using GLSL shader or FFmpeg `gltrans`. Animate offset positions and apply direction-based motion blur procedurally.

3. **Interactive UI Mockups & Cursor Interpolation (02:49–03:00)**
   * *Code Automation:* Render DOM structure using Puppeteer/HTML. Animate SVG cursor position via GSAP bezier curves and fire CSS `:active` classes at keyframes, exported via Remotion.

4. **Dynamic Image Grid Builder (00:48)**
   * *Code Automation:* Accept array of product images via JSON. Render CSS Grid layout inside Headless Chrome, apply subtle scale animation, and render frame sequence via FFmpeg.

5. **3D Anatomical Callout Overlays (00:12–00:16)**
   * *Code Automation:* Load GLTF 3D anatomical model in Three.js. Trigger camera position keyframes and material color shifts (`emissive: red`) synced to timestamp JSON markers.

usage: {"promptTokenCount":16761,"candidatesTokenCount":1239,"totalTokenCount":19239,"promptTokensDetails":[{"modality":"VIDEO","tokenCount":16381},{"modality":"TEXT","tokenCount":380}],"thoughtsTokenCount":1239,"serviceTier":"standard"}
