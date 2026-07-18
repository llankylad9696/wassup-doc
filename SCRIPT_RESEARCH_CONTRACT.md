# Script and research contract

The active production agent owns the final validated script package. It must make
the Grocery Verdict episode sourceable before storyboarding begins, identically in
Claude and Codex.

For each narration beat, provide:

- `beat_id`, chapter, approximate spoken duration, and narration text.
- Claim type: verified fact, attributed interpretation, quotation, reconstruction, or transition.
- Claim sources: primary URLs/records where possible, publication/title, access date, and confidence.
- Concrete visual anchors: people, organizations, dates, locations, objects, documents, vehicles, architecture, actions, and consequences.
- Query families rather than one brittle query: exact entity/event, broader context, object/action, location/date, archival synonyms, and language variants when useful.
- Desired media function: evidence, action b-roll, geography/map, atmosphere, explanation, identity, scale, comparison, or emotional consequence.
- Rights expectation: public domain/open archive first for historical evidence; stock for generic contemporary actions; generation last.
- Pronunciations for names, places, acronyms, foreign phrases, and archival quotations.
- Editorial risk: disputed fact, graphic imagery, reenactment risk, anachronism risk, or missing primary evidence.

The script must not:

- Use vague filler that cannot be visualized or verified.
- Present generated imagery or synthetic dialogue as authentic archival evidence.
- Invent quotations, dates, ranks, locations, or causal claims.
- Force the storyboard to use the same visual repeatedly because the prose lacks distinct anchors.

The minimum deliverables per episode are:

- `scripts/EPxxx/script.md`
- `scripts/EPxxx/beats.json`
- `scripts/EPxxx/sources.json`
- `scripts/EPxxx/pronunciations.json`
- `metadata/EPxxx/youtube.md`

Storyboarding is blocked until these files agree on beat IDs and all factual narration has source coverage.
