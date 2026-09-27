# Niche presets

These presets are engine-shared domain strategies. They select evidence vocabulary, source order,
treatment preference, look, sound and pacing; they do not replace episode research or rights review.

## Engineering & megaprojects

For faceless explainers about infrastructure, construction, logistics and national-scale engineering.
The research notes' proven pattern is “How South Korea Built a $20 Billion Wall Across the Sea”
(1.45M views on a 10.8k-sub channel), with maps, satellite context, 3D cutaways, archival imagery
and cost/scale data.

- Start: `node build/tools/channel_init.mjs --channel engineering-megaprojects --name "Engineering Megaprojects" --domain engineering-megaprojects`
- Source ladder: NARA → Library of Congress → Internet Archive → Wikimedia → Pexels → Pixabay.
- Treatments: map routes/locators, globe corridors, diagrams, 3D objects, charts, stats and archival stills.
- Look: cool industrial blueprint palette, technical typography, grid texture and technical wipes.
- Sound: `driving-industrial`; focused low pulse and construction/factory ambience.
- Pacing: 3–14 second source windows, max 3 heavy treatments/minute.

## Earth & ocean science

For deep-sea, geology, prehistoric-Earth and climate documentaries. The notes cite “The Deep Ocean:
The Last Unknown World on Earth” (2.82M, 3 hours) and two validated formats: 15–50 minute
investigations or 2–3.5 hour ambient 4K documentaries.

- Start: `node build/tools/channel_init.mjs --channel earth-ocean-science --name "Earth Ocean Science" --domain earth-ocean-science`
- Source ladder: NOAA Photo → USGS → NASA → Wikimedia → Pexels → Pixabay.
- Treatments: globe/choropleth maps, route maps, scientific diagrams, 3D objects, charts and evidence cards.
- Look: deep teal/abyss grade, water-column particles and quiet science captions.
- Sound: `deep-aqueous-spatial`; suspended spatial beds and deep-sea ambience.
- Pacing: 4–18 second source windows, max 3 heavy treatments/minute.

## Lost & local history

For vanished towns, changed neighborhoods, regional history and place-based investigations using
then-and-now comparisons. The research notes identify Hallways Of Time, Lost British Cities and
Forgotten Towns as strong recent examples.

- Start: `node build/tools/channel_init.mjs --channel lost-local-history --name "Lost Local History" --domain lost-local-history`
- Source ladder: Library of Congress/Chronicling America → NARA → DPLA → Internet Archive → Wikimedia.
- Treatments: map locators/routes, then-and-now comparisons, archival evidence cards, diagrams and still motion.
- Look: sepia archival place grade, film grain, paper wipes and source strips.
- Sound: `warm-analog-room`; warm room tone, analog pad and sparse archival cues.
- Pacing: 4–16 second source windows, max 3 heavy treatments/minute.

## Military engineering history

For WWII, naval engineering, logistics, fortifications and the history of military systems. The
notes cite The Blueprint Vault, Black Frigate and related engineering-history outliers.

- Start: `node build/tools/channel_init.mjs --channel military-engineering-history --name "Military Engineering History" --domain military-engineering-history`
- Source ladder: NARA → Internet Archive → Library of Congress → Wikimedia.
- Treatments: route maps, technical diagrams, 3D objects where available, comparisons, charts and archival film.
- Look: dark low/tense steel-and-archival grade with military source strips.
- Sound: `dark-low-tense`; restrained low strings, muted bass and sparse impact texture.
- Pacing: 3–14 second source windows, max 3 heavy treatments/minute.

## Ambient long-form overlay

Apply the reusable format overlay to any registered strategy with `--format ambient-longform`:

- Engineering: `node build/tools/channel_init.mjs --channel engineering-ambient --name "Engineering Ambient" --domain engineering-megaprojects --format ambient-longform`
- Earth/ocean: `node build/tools/channel_init.mjs --channel earth-ambient --name "Earth Ambient" --domain earth-ocean-science --format ambient-longform`
- Local history: `node build/tools/channel_init.mjs --channel history-ambient --name "History Ambient" --domain lost-local-history --format ambient-longform`
- Military history: `node build/tools/channel_init.mjs --channel military-ambient --name "Military Ambient" --domain military-engineering-history --format ambient-longform`

The overlay targets 60–180 minutes, an 8–12 second ASL band, 8–30 second source windows,
one heavy treatment per minute, low SFX density, continuous ambience, calm narration density and
chapter cards. It is a config merge, so the selected niche's source ladder, evidence rules, look
identity and sonic identity remain intact.
