// W535: turn live probe results (plan/tools/provider_query_probe.mjs) into per-provider query profiles.
// Usage: node plan/tools/provider_query_profile_select.mjs <probe.json>... [--max-shapes 3] [--out build/config/provider_query_profiles.json]
// Each provider keeps only the shapes that its own probes found on-subject results for, best first; the era becomes a
// date filter only where that provider's probes showed the filter keeps on-subject results.
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const flag = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
const maxShapes = Number(flag("--max-shapes", 3));
const out = flag("--out", "build/config/provider_query_profiles.json");
const inputs = argv.filter((value, index) => value.endsWith(".json") && !["--out"].includes(argv[index - 1]));
const existing = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf8")) : {providers: {}};
const providers = {...existing.providers};

for (const file of inputs) {
  const probe = JSON.parse(fs.readFileSync(file, "utf8"));
  const byProvider = Map.groupBy(probe.table, row => row.providerId);
  for (const [providerId, rows] of byProvider) {
    const plain = rows.filter(row => !row.shape.endsWith("+date") && row.errors < row.probes);
    if (!plain.length) continue;
    // Score on probes that answered: a throttled probe says nothing about the query shape.
    const rate = row => row.withOnSubject / Math.max(1, row.probes - row.errors);
    const ranked = plain.filter(row => row.withOnSubject > 0).sort((a, b) => rate(b) - rate(a) || b.onSubject - a.onSubject);
    // Broad anchors ("Hoover Dam") hit most often but return the same pool for every beat, so the provider's best
    // shot-specific phrase (a shot-plan query or its first words) leads whenever it finds on-subject results for at
    // least a quarter of beats; the broad shapes follow as fallbacks.
    const specific = ranked.find(row => (row.shape.startsWith("plan.") || ["literal.2words", "location.2words"].includes(row.shape)) && rate(row) >= 0.25);
    const strong = ranked.filter(row => rate(row) >= 0.5 && row !== specific);
    const broad = strong.length ? strong : ranked.filter(row => row !== specific).slice(0, 2);
    const shapes = [...(specific ? [specific] : []), ...broad].slice(0, maxShapes);
    if (!shapes.length) continue;
    const dated = rows.filter(row => row.shape.endsWith("+date"));
    // The date filter is on only when, over the shapes this profile selects, it keeps at least as many on-subject beats.
    const pairs = shapes.map(row => [row, dated.find(candidate => candidate.shape === `${row.shape}+date`)]).filter(([, date]) => date);
    // A probe whose +date rows match the plain rows exactly ran with the date filter already off (profile-aware formatting),
    // so it carries no date evidence; the provider keeps the date decision from the probe that did apply dates.
    const dateApplied = dated.some(row => { const base = plain.find(candidate => `${candidate.shape}+date` === row.shape); return base && (base.usable !== row.usable || base.withOnSubject !== row.withOnSubject); });
    const dateHelps = !dateApplied ? Boolean(providers[providerId]?.dateFilter) : pairs.length > 0 && pairs.reduce((sum, [, date]) => sum + date.withOnSubject, 0) >= pairs.reduce((sum, [row]) => sum + row.withOnSubject, 0);
    providers[providerId] = {
      shapes: shapes.map(row => row.shape),
      dateFilter: dateHelps,
      evidence: {
        source: path.relative(process.cwd(), file).replaceAll("\\", "/"), probedAt: probe.probedAt, sampledRequirements: probe.sampledRequirements,
        onSubjectHits: Object.fromEntries(rows.map(row => [row.shape, `${row.withOnSubject}/${row.probes}`])),
      },
    };
  }
}
const ordered = Object.fromEntries(Object.entries(providers).sort(([a], [b]) => a.localeCompare(b)));
fs.writeFileSync(out, JSON.stringify({schemaVersion: "ProviderQueryProfilesV1",
  rule: "W535: each provider's query shapes and date-filter use come from its own live probes with real episode beats; no global query rule.",
  providers: ordered}, null, 2) + "\n");
for (const [providerId, profile] of Object.entries(ordered)) console.log(`${providerId}\t${profile.shapes.join(", ")}\tdateFilter=${profile.dateFilter}`);
