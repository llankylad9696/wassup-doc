# Visual identity brief — Titanic Works (working name)

## Brand idea

An **engineering atlas**: dark blueprint space, pale technical paper, a single amber signal and precise map/section geometry. It should feel like entering a control room with the source documents already open. Keep the imagery grounded in real structures and records; diagrams may simplify, but they must never pretend to be historical evidence.

## Palette

These values match `lookProfile` in the registered `engineering-megaprojects` domain strategy.

| Role | Hex | Use |
|---|---|---|
| Deep ink | `#071A2B` | Main background, map field, title-card base |
| Paper | `#E7F2F5` | Primary text, data panels, archival-frame borders |
| Signal amber | `#F2A900` | One focal outline, route, key figure or active component |
| Muted blue-grey | `#6B8794` | Secondary labels, inactive grid and map features |
| Failure red | `#C64B3C` | Specific failure/constraint markers only; never generic alarm color |
| Safe green | `#4E9B79` | Verified operational flow, stable component or resolved path |

Keep white/paper text on ink and ink text on paper. Amber and red are accents, not small body text. Maintain the domain strategy’s contrast floor and its 42 px minimum at 1080p for on-screen text; keep thumbnail copy even shorter.

## Typography

- **Titles and section heads:** Barlow Condensed SemiBold, all caps only for short labels.
- **Body and explanatory labels:** Inter Regular/Medium.
- **Numbers, dates and source identifiers:** IBM Plex Mono.
- **Fallback pairing:** IBM Plex Sans + IBM Plex Mono across all roles; this preserves the technical voice when the other fonts are unavailable.

### Cached web-font files

Google Fonts are approved and encouraged for this channel when they improve the finished visual. The catalog-adoption set is cached locally under `fonts/` and is loaded from those files at render time, with no font-network dependency:

| Family | Build | Local file | Use |
|---|---|---|---|
| Barlow Condensed | v13, 600 | `fonts/BarlowCondensed-SemiBold-v13-latin.woff2` | Titles and section heads |
| Inter | v20, 400–600 | `fonts/Inter-Variable-400-600-v20-latin.woff2` | Body copy and labels |
| IBM Plex Sans | v23, 400–600 | `fonts/IBMPlexSans-Variable-400-600-v23-latin.woff2` | Sans fallback |
| IBM Plex Mono | v20, 400 and 600 | `fonts/IBMPlexMono-Regular-v20-latin.woff2`, `fonts/IBMPlexMono-SemiBold-v20-latin.woff2` | Numbers, dates and source IDs |

The cached files are distributed under the SIL Open Font License 1.1. Exact download URLs, byte sizes and SHA-256 hashes are recorded in `fonts/catalog-adopted-fonts.json`; reusable local `@font-face` rules are in `fonts/catalog-adopted.css`.

The domain strategy already names IBM Plex Sans, Inter, IBM Plex Mono and Barlow Condensed. IBM says IBM Plex is open source, distributed through Google Fonts, and includes Sans and Mono subfamilies. [IBM Plex typeface and license notes](https://www.ibm.com/design/language/typography/typeface/) · [Google Fonts: Inter](https://fonts.google.com/specimen/Inter) · [Google Fonts: Barlow Condensed](https://fonts.google.com/specimen/Barlow+Condensed)

## Avatar concept

A crisp circular emblem: an amber survey/locator point anchored to a simplified dam cross-section, with two pale contour lines opening outward like an atlas mark. Use ink as the field, paper as linework, amber as the single focal point. No tiny words, country flags, stock-photo crops or intricate text labels. It must remain recognizable at small avatar size.

### Ready-to-use gpt-image-2.5 prompt — avatar

> Create a square 1:1 vector-style channel avatar for a serious engineering documentary brand called “Titanic Works.” Build a bold, simple emblem from a topographic contour arc, a technically plausible concrete dam cross-section, and one small amber survey point. Use only deep navy #071A2B, pale blue-white #E7F2F5 and signal amber #F2A900. Strong silhouette, generous negative space, clean geometry, flat vector finish, centered and legible at tiny circular profile size. No letters, no words, no flags, no photorealism, no gradients, no decorative bolts or unreadable labels. Deliver as a clean centered square mark.

## Banner concept

A wide panorama built from three real-feeling layers: a dark global contour map, pale blueprint/cross-section lines, and a low-contrast documentary image strip of workers/structure silhouettes along the lower edge. A single amber route joins the visual zones. Leave the center safe area quiet for the channel name and tagline added later as real typography. Do not generate labels, numbers or fake archival markings.

### Ready-to-use gpt-image-2.5 prompt — banner

> Create a wide 16:9 YouTube channel banner background for “Titanic Works,” an evidence-led engineering and megaproject documentary channel. Compose a restrained panoramic atlas of infrastructure: subtle real-world river-basin contours, a technically plausible dam and bridge silhouette at different depths, blueprint section lines, and a faint archival-film grain. Palette: deep navy #071A2B, paper blue-white #E7F2F5, muted blue-grey #6B8794, one signal amber route #F2A900. Keep the central horizontal safe area low-detail and mostly empty for a separately typeset logo and tagline. Distinct map, construction and mechanism cues; sophisticated, precise, documentary, not sci-fi. No text, no fake seals or documents, no flags, no dramatic disasters, no impossible structures, no glowing neon, no photorealistic synthetic people.

## Thumbnail system: three distinct W35 concepts

W35’s package contract is three separate concepts—object hero, contrast/versus and text-led curiosity—with variant IDs and a **168×94** legibility check. See [W35 report](../../../../plan/orders/W35/W35-GROWTH.report.md). Keep the shared palette and a single amber cue, but let the image composition change enough that the test measures real creative alternatives.

1. **Object hero:** one unmistakable, correctly identified structure dominates the frame. Use an authentic photo/film still or a technically accurate render. Little or no text; use the amber outline only to direct attention to one real component.
2. **Contrast / versus:** two truthful states, scales or constraints—construction vs present day, reservoir high vs low, design drawing vs real structure. Label the sides in 1–3 words. Use only comparable dates, angles or data; never imply a fake before/after.
3. **Text-led curiosity:** one short claim/question (2–4 words) plus a simple real map, diagram or structure detail. No more than one large number, and only when the source and units fit the actual story.

### Shared rules

- One subject, one question, one high-contrast focal point. At mobile size, the subject must still read before the copy.
- Use short text, large type and safe margins; verify every variant at 168×94 before selection.
- Match the pictured place and structure to the narration. Do not substitute generic dams, unrelated skylines or synthetic historical scenes for named facts.
- No composite “engineer” host, invented quote, fake paper/map, false collapse, misleading waterline or unsupported countdown.
- Distinguish source media from explanatory 3D. If a realistic generated scene depicts a real place/event that did not occur, apply the required YouTube altered-content disclosure and label the reconstruction in context.
- Preserve a cool documentary grade. Reserve red for an evidenced failure state; do not use it as routine clickbait punctuation.

## Motion and information design

Let geography orient the viewer, then choose a single visual mode for the mechanism: route map, sectional diagram, object 3D, comparison or data chart. Avoid chaining multiple map types as if each were a new visual. Use a tracked amber line for a route or flow, not as decorative animation. The current domain profile prefers map routes/locations, diagrams, globe corridors, 3D objects and charts, and caps heavy treatment stacking; the upcoming W37 adaptive contract can personalize pace, density and reading time from audience evidence.

## Sound identity

Use a quiet industrial pulse under narration: restrained machinery ambience, soft low-frequency bed and occasional mechanical accents. Original audio is a source moment, not background texture. Keep voice clear above music and sound effects; no repeated riser/hit formula. Follow the engineering domain’s current voice and SFX baselines, then adjust them through the W37 audience contract.

## Source and rights cues in visual language

When archival footage appears, show an unobtrusive lower-corner source label with agency/archive and item identifier. When a 3D view is explanatory, tag it “diagram” or “illustrative reconstruction” as relevant. Cite the source at the asset/shot level in production notes and in the YouTube credits block. Example source records for the first episode: [NARA ARC 37058](https://archive.org/details/gov.archives.arc.37058), [LoC HAER NV-27-K](https://www.loc.gov/item/nv0335/), [USBR Hoover Dam FAQ](https://www.usbr.gov/lc/hooverdam/faqs/damfaqs.html), and [NASA/USGS Landsat case study](https://assets.science.nasa.gov/content/dam/science/missions/landsat/2019/02/Case_Studies_Book2018_Landsat_Final_12x9web.pdf).
