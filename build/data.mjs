// build/data.mjs -- authored from scripts/EP001/script.md and build/storyboard_compiled.json
// (2026-07-19). Locked media/order is owned by the storyboard; this module supplies channel
// layout, copy, chapter timing, and cue anchors for build/gen.mjs. See PIPELINE_STATE.md "S22"
// for what is and isn't yet verified by a real render/snapshot.
// TIMING CORRECTED 2026-07-19: every ITEMS/CHAPTERS/hook-region-SPECIAL timestamp re-derived
// from the real narration transcript (see build/timing_correction_report.json and
// build/tools/lib/transcript_cue.mjs) after the segment-index-assumption drift bug. Do not
// hand-edit announce/end/start/end values without re-running the transcript verification --
// build/tools/verify_transcript_sync.mjs will refuse to let gen.mjs run on an unverified value.
export const DURATION = 878.419;
export const CHAPTERS = [
  { id: 'ch0_intro', start: 0, end: 48.92 },
  { id: 'ch1_items_10_9', start: 48.92, end: 195.06 },
  { id: 'ch2_items_8_7_6', start: 195.06, end: 360.25 },
  { id: 'ch3_items_5_4_3', start: 360.25, end: 529.61 },
  { id: 'ch4_item_2', start: 529.61, end: 605.05 },
  { id: 'ch5_item_1', start: 605.05, end: 687.68 },
  { id: 'ch6_safe_picks', start: 687.68, end: 834.34 },
  { id: 'ch7_outro', start: 834.34, end: 878.42 },
];
export const ITEMS = [
  { n: 10, cue: 'Number ten, Wonder Bread Classic White.', announce: 48.92, end: 122.64, name: 'Wonder Bread Classic White', sub: '5 additive categories in one loaf', img: 'history/item10_shot002_stock.jpg', stock: [], hold: 2.4, org: 'Flowers Foods', orgDetail: 'also owns Nature\'s Own and Dave\'s Killer Bread', store: ' HFCS, calcium propionate, DATEM, SSL, monoglycerides -- engineered to last, not to taste better.' },
  { n: 9, cue: 'Number nine, Nature\'s Own Honey Wheat.', announce: 122.64, end: 195.06, name: 'Nature\'s Own Honey Wheat', sub: '"No artificial preservatives" -- and calcium propionate', img: 'history/item09_shot003_stock.jpg', stock: [], hold: 2.4, org: 'Flowers Foods', orgDetail: '#1 bread brand by volume in the US', store: ' Front says no preservatives. Back lists calcium propionate, a preservative. Trust the back.' },
  { n: 8, cue: 'Number 8. Sara Lee Soft Smooth.', announce: 195.06, end: 256.86, name: 'Sara Lee Soft and Smooth', sub: 'Same DATEM/calcium propionate stack as Wonder Bread', img: 'history/item08_shot002_stock.jpg', stock: [], hold: 2.4, org: 'Bimbo Bakeries USA', orgDetail: 'division of Grupo Bimbo, Mexico City', store: ' Squeeze the loaf: it compresses and springs back with no resistance -- that\'s DATEM, not real bread.' },
  { n: 7, cue: 'Number seven, Arnold Country White.', announce: 256.86, end: 310.24, name: 'Arnold Country White', sub: 'Calcium propionate + DATEM, regardless of the marketing', img: 'history/item07_shot002_stock.jpg', stock: [], hold: 2.4, org: 'Bimbo Bakeries', orgDetail: 'marketed as "artisan" by region, formula never changes', store: ' Positioned as premium in some markets. The ingredient list stays industrial everywhere.' },
  { n: 6, cue: 'Thomas\'s Original English Muffins.', announce: 310.24, end: 360.25, name: 'Thomas\' Original English Muffins', sub: 'Calcium propionate, DATEM, and sorbic acid stacked', img: 'history/hook_shot001_stock.jpg', stock: [], hold: 2.4, org: 'Bimbo Bakeries', orgDetail: 'category-dominant for 50 years', store: ' A double-layer mold-prevention system on a product marketed as the healthier breakfast option.' },
  { n: 5, cue: 'Number five, the ownership structure.', announce: 360.25, end: 423.99, name: 'The Ownership Structure', sub: 'Two companies own almost everything you\'re looking at', img: 'history/item05_shot003_stock.jpg', stock: [], hold: 2.4, org: 'Bimbo Bakeries + Flowers Foods', orgDetail: 'own almost every brand in the bread aisle', store: ' The cheapest loaf and the premium organic option often share a parent, a factory, and a wheat supply chain.' },
  { n: 4, cue: 'Number four, Pepperidge Farm Farmhouse Soft White.', announce: 423.99, end: 477.97, name: 'Pepperidge Farm Farmhouse Soft White', sub: 'Shorter list -- still contains calcium propionate', img: 'history/item04_shot002_stock.jpg', stock: [], hold: 2.4, org: 'Campbell Soup Company', orgDetail: 'heritage-bakery imagery, shorter ingredient list', store: ' Heritage imagery isn\'t a regulated claim. Fewer additives doesn\'t mean cleaner grain sourcing.' },
  { n: 3, cue: 'Number 3. Arrow Wheat Whole Wheat.', announce: 477.97, end: 529.61, name: 'Oroweat Whole Wheat', sub: 'High-fructose corn syrup in the top 5 ingredients', img: 'history/item03_shot003_stock.jpg', stock: [], hold: 2.4, org: 'Bimbo Bakeries', orgDetail: 'the "better than Wonder Bread" switch', store: ' People buy Oroweat to eat better than budget brands. HFCS is not a better ingredient.' },
  { n: 2, cue: 'Number two, Dave\'s Killer Bread.', announce: 529.61, end: 605.05, name: 'Dave\'s Killer Bread', sub: 'Real story, real organic flour -- no finished-loaf glyphosate testing', img: 'history/item02_shot003_stock.jpg', stock: [], hold: 2.4, org: 'Flowers Foods', orgDetail: 'same parent as Wonder Bread and Nature\'s Own', store: ' Non-GMO Verified checks the seed, not pesticide drift from neighboring fields. No published residue testing.' },
  { n: 1, cue: '1. Martin\'s Potato Bread.', announce: 605.05, end: 687.68, name: 'Martin\'s Potato Bread', sub: 'The exact same additive profile as Wonder Bread', img: 'history/item01_shot003_stock.jpg', stock: [], hold: 2.4, org: 'Martin\'s Famous Pastry Shoppe', orgDetail: 'cult following, upscale burger-restaurant use', store: ' DATEM, SSL, calcium propionate, monoglycerides. Regional identity, industrial formulation.' },
  { n: 101, cue: 'Best option number three, Food for Life\'s Ezekiel bread.', announce: 687.68, end: 739.95, name: 'Food for Life Ezekiel Bread', sub: 'No flour -- sprouted whole grains and legumes', img: 'history/safe01_shot004_stock.jpg', stock: [], hold: 2.4, org: 'Food for Life Baking Co.', orgDetail: 'family-owned, Corona CA, baking since 1964', store: ' Detox Project glyphosate-residue-free certified: the finished loaf was independently lab-tested, not just the farming method.' },
  { n: 102, cue: 'Best option number two, One Degree Organics.', announce: 739.95, end: 781.51, name: 'One Degree Organics', sub: 'Independent glyphosate-free certification, ongoing published testing', img: 'history/safe02_shot003_stock.jpg', stock: [], hold: 2.4, org: 'One Degree Organic Foods', orgDetail: 'QR-traceable farm source per ingredient', store: ' Publishes the farm source for every ingredient, traceable by QR code down to the specific field.' },
  { n: 103, cue: 'Best option number one, Silver Hills Sprouted Bakery.', announce: 781.51, end: 834.34, name: 'Silver Hills Sprouted Bakery', sub: 'Non-detectable-residue seal, renewed on an ongoing basis', img: 'history/safe03_shot002_stock.jpg', stock: [], hold: 2.4, org: 'Silver Hills Sprouted Bakery', orgDetail: 'family-owned, Canadian, independently verified', store: ' Sprouted whole wheat, filtered water, sea salt, yeast -- and a label that actually reads like five ingredients.' },
];

export const RECAP = [
  {
    "img": "assets/history/item10_shot002_stock.jpg",
    "name": "Wonder Bread Classic White",
    "t": 859.087
  },
  {
    "img": "assets/history/item09_shot003_stock.jpg",
    "name": "Nature's Own Honey Wheat",
    "t": 859.679
  },
  {
    "img": "assets/history/item08_shot002_stock.jpg",
    "name": "Sara Lee Soft and Smooth",
    "t": 860.27
  },
  {
    "img": "assets/history/item07_shot002_stock.jpg",
    "name": "Arnold Country White",
    "t": 860.862
  },
  {
    "img": "assets/history/hook_shot001_stock.jpg",
    "name": "Thomas' Original English Muffins",
    "t": 861.454
  },
  {
    "img": "assets/history/item05_shot003_stock.jpg",
    "name": "The Ownership Structure",
    "t": 862.045
  },
  {
    "img": "assets/history/item04_shot002_stock.jpg",
    "name": "Pepperidge Farm Farmhouse Soft White",
    "t": 862.637
  },
  {
    "img": "assets/history/item03_shot003_stock.jpg",
    "name": "Oroweat Whole Wheat",
    "t": 863.229
  },
  {
    "img": "assets/history/item02_shot003_stock.jpg",
    "name": "Dave's Killer Bread",
    "t": 863.82
  },
  {
    "img": "assets/history/item01_shot003_stock.jpg",
    "name": "Martin's Potato Bread",
    "t": 864.412
  },
  {
    "img": "assets/history/safe01_shot004_stock.jpg",
    "name": "Food for Life Ezekiel Bread",
    "t": 865.004
  },
  {
    "img": "assets/history/safe02_shot003_stock.jpg",
    "name": "One Degree Organics",
    "t": 865.595
  },
  {
    "img": "assets/history/safe03_shot002_stock.jpg",
    "name": "Silver Hills Sprouted Bakery",
    "t": 866.187
  }
];

export const SPECIAL = {
  "title": {
    "start": 1.44,
    "end": 3.59,
    "title": "10 Bread Brands",
    "title2": "Investigated",
    "sub": "Grocery Verdict · Evidence-led label review"
  },
  "hookStat": {
    "start": 18.35,
    "end": 22.34,
    "org": "Label Review, 10 Brands",
    "line": "5 additive categories showed up in the #1 seller.",
    "note": "Source: on-package ingredient panels, verified 2026"
  },
  "introTeaser": {
    "start": 7.98,
    "dur": 3.59,
    "badge": "TODAY'S LIST",
    "line": "10 brands ranked. 3 that actually hold up."
  },
  "subscribeAsk": {
    "start": 4.79,
    "end": 7.58,
    "line": "Subscribe for evidence-led grocery investigations."
  },
  "ch0Stat": {
    "start": 11.97,
    "dur": 3.59,
    "value": 2,
    "suffix": "",
    "fmt": "int",
    "label": "companies own almost every brand on this list"
  },
  "ch0Src": {
    "start": 39.89,
    "dur": 3.59,
    "badge": "SOURCES",
    "org": "On-package ingredient panels · J. Paediatrics & Child Health",
    "det": "Every claim traces to a visible label or cited study."
  },
  "promises": {
    "start": 43.08,
    "end": 48.27,
    "title": "Watch #2 and #1.",
    "foot": "The two most surprising entries are still ahead.",
    "rows": [
      {
        "k": "#2",
        "label": "the \"healthy\" brand with a testing gap"
      },
      {
        "k": "#1",
        "label": "the regional favorite with Wonder Bread's own formula"
      }
    ]
  },
  "primaryBroll": [],
  "illustrations": [],
  "sectionCards": [
    {
      "start": 48.92,
      "end": 51.35,
      "kicker": "COUNTDOWN",
      "title": "Starting at #10",
      "sub": "10 packaged bread brands, ranked."
    }
  ],
  "midLikeCTA": {
    "start": 335.25,
    "end": 365.4,
    "line": "If the ownership reveal is changing how you read the bread aisle -- hit like.",
    "foot": "Helps more shoppers see this."
  },
  "commentQ": {
    "start": 482.75,
    "end": 499.02,
    "q": "Which brand on this list surprised you most? Tell me in the comments.",
    "foot": "I read every one."
  },
  "summary": {
    "start": 834.338,
    "end": 844.506,
    "kicker": "10 BRANDS -- ONE MORE TIME",
    "title": "Evidence-led. Not brand loyalty.",
    "chips": [
      "Flip the bag and count the ingredients",
      "Two companies own almost everything",
      "Independent testing is the real differentiator"
    ]
  },
  "disclaimer": {
    "start": 844.506,
    "end": 848.319,
    "line": "Educational only -- not medical advice. Formulations and sourcing can change; always read the current label."
  },
  "prescription": {
    "start": 848.319,
    "end": 858.487,
    "kicker": "BEFORE YOUR NEXT GROCERY RUN",
    "title": "The Five-Ingredient Rule",
    "chips": [
      "Flour, water, salt, yeast, sometimes oil",
      "Everything past five survives a supply chain, not you",
      "Look for independent finished-loaf testing"
    ],
    "foot": "One habit, applied every time you shop."
  },
  "poll2": {
    "start": 866.487,
    "end": 872.419,
    "q": "Which of the 3 safer picks are you trying first -- and which brand are you dropping?",
    "foot": "Tell me below."
  },
  "outro": {
    "start": 872.419,
    "end": 878.419,
    "line": "Grocery Verdict",
    "wordmark": "SUBSCRIBE · VERIFY · SHOP SMARTER"
  }
};

export const LOCKED_MEDIA_PATHS = [
  "assets/history/hook_shot001_stock.jpg",
  "assets/history/hook_shot002_stock.mp4",
  "assets/history/hook_shot003_stock.jpg",
  "assets/history/hook_shot004_stock.mp4",
  "assets/history/hook_shot005_stock.jpg",
  "assets/history/hook_shot007_stock.jpg",
  "assets/history/hook_shot008_stock.mp4",
  "assets/history/hook_shot009_stock.jpg",
  "assets/history/hook_shot011_stock.jpg",
  "assets/history/hook_shot012_stock.mp4",
  "assets/history/hook_shot013_stock.jpg",
  "assets/history/hook_shot014_stock.mp4",
  "assets/history/hook_shot015_stock.jpg",
  "assets/history/hook_shot016_stock.mp4",
  "assets/history/hook_shot018_stock.mp4",
  "assets/history/hook_shot019_stock.jpg",
  "assets/history/hook_shot020_stock.jpg",
  "assets/history/hook_shot022_stock.jpg",
  "assets/history/hook_shot023_stock.jpg",
  "assets/history/hook_shot024_stock.jpg",
  "assets/history/hook_shot025_stock.jpg",
  "assets/history/hook_shot026_stock.jpg",
  "assets/history/hook_shot027_stock.jpg",
  "assets/history/hook_shot029_stock.jpg",
  "assets/history/hook_shot030_stock.jpg",
  "assets/history/hook_shot031_stock.jpg",
  "assets/history/hook_shot033_stock.jpg",
  "assets/history/item10_shot002_stock.jpg",
  "assets/history/item10_shot003_stock.mp4",
  "assets/history/item10_shot004_stock.jpg",
  "assets/history/item10_shot005_stock.jpg",
  "assets/history/item10_shot007_stock.jpg",
  "assets/history/item10_shot008_stock.jpg",
  "assets/history/item10_shot009_stock.jpg",
  "assets/history/item10_shot011_stock.jpg",
  "assets/history/item10_shot012_stock.jpg",
  "assets/history/item10_shot013_stock.jpg",
  "assets/history/item09_shot002_stock.mp4",
  "assets/history/item09_shot003_stock.jpg",
  "assets/history/item08_shot002_stock.jpg",
  "assets/history/item08_shot003_stock.mp4",
  "assets/history/item08_shot004_stock.jpg",
  "assets/history/item08_shot006_stock.jpg",
  "assets/history/item08_shot007_stock.jpg",
  "assets/history/item08_shot008_stock.jpg",
  "assets/history/item08_shot009_stock.jpg",
  "assets/history/item08_shot010_stock.jpg",
  "assets/history/item08_shot011_stock.jpg",
  "assets/history/item08_shot013_stock.jpg",
  "assets/history/item08_shot014_stock.jpg",
  "assets/history/item08_shot015_stock.jpg",
  "assets/history/item08_shot017_stock.jpg",
  "assets/history/item08_shot018_stock.jpg",
  "assets/history/item08_shot019_stock.jpg",
  "assets/history/item08_shot020_stock.jpg",
  "assets/history/item07_shot002_stock.jpg",
  "assets/history/item06_shot002_stock.mp4",
  "assets/history/item05_shot003_stock.jpg",
  "assets/history/item05_shot004_stock.mp4",
  "assets/history/item05_shot005_stock.jpg",
  "assets/history/item05_shot006_stock.jpg",
  "assets/history/item05_shot007_stock.jpg",
  "assets/history/item05_shot008_stock.jpg",
  "assets/history/item05_shot010_stock.jpg",
  "assets/history/item05_shot011_stock.jpg",
  "assets/history/item05_shot012_stock.jpg",
  "assets/history/item04_shot002_stock.jpg",
  "assets/history/item04_shot003_stock.mp4",
  "assets/history/item04_shot004_stock.jpg",
  "assets/history/item04_shot005_stock.jpg",
  "assets/history/item04_shot006_stock.jpg",
  "assets/history/item04_shot008_stock.jpg",
  "assets/history/item04_shot009_stock.jpg",
  "assets/history/item04_shot010_stock.jpg",
  "assets/history/item03_shot002_stock.mp4",
  "assets/history/item03_shot003_stock.jpg",
  "assets/history/item03_shot004_stock.jpg",
  "assets/history/item03_shot005_stock.jpg",
  "assets/history/item03_shot006_stock.jpg",
  "assets/history/item03_shot008_stock.jpg",
  "assets/history/item03_shot009_stock.jpg",
  "assets/history/item03_shot010_stock.jpg",
  "assets/history/item03_shot012_stock.jpg",
  "assets/history/item02_shot002_stock.mp4",
  "assets/history/item02_shot003_stock.jpg",
  "assets/history/item02_shot004_stock.jpg",
  "assets/history/item02_shot005_stock.jpg",
  "assets/history/item02_shot007_stock.jpg",
  "assets/history/item02_shot008_stock.jpg",
  "assets/history/item02_shot009_stock.jpg",
  "assets/history/item02_shot011_stock.jpg",
  "assets/history/item02_shot012_stock.jpg",
  "assets/history/item02_shot013_stock.jpg",
  "assets/history/item02_shot014_stock.jpg",
  "assets/history/item02_shot015_stock.jpg",
  "assets/history/item02_shot016_stock.jpg",
  "assets/history/item02_shot018_stock.jpg",
  "assets/history/item02_shot019_stock.jpg",
  "assets/history/item02_shot020_stock.jpg",
  "assets/history/item02_shot022_stock.jpg",
  "assets/history/item02_shot023_stock.jpg",
  "assets/history/item02_shot024_stock.jpg",
  "assets/history/item02_shot025_stock.jpg",
  "assets/history/item02_shot026_stock.jpg",
  "assets/history/item01_shot003_stock.jpg",
  "assets/history/item01_shot004_stock.jpg",
  "assets/history/item01_shot005_stock.jpg",
  "assets/history/item01_shot007_stock.jpg",
  "assets/history/item01_shot008_stock.jpg",
  "assets/history/item01_shot009_stock.jpg",
  "assets/history/item01_shot010_stock.jpg",
  "assets/history/item01_shot011_stock.jpg",
  "assets/history/item01_shot012_stock.jpg",
  "assets/history/item01_shot014_stock.jpg",
  "assets/history/safe01_shot002_stock.mp4",
  "assets/history/safe01_shot004_stock.jpg",
  "assets/history/safe02_shot002_stock.mp4",
  "assets/history/safe02_shot003_stock.jpg",
  "assets/history/safe02_shot004_stock.jpg",
  "assets/history/safe02_shot005_stock.jpg",
  "assets/history/safe02_shot007_stock.jpg",
  "assets/history/safe02_shot008_stock.jpg",
  "assets/history/safe02_shot009_stock.jpg",
  "assets/history/safe02_shot011_stock.jpg",
  "assets/history/safe03_shot002_stock.jpg",
  "assets/history/safe03_shot003_stock.mp4",
  "assets/history/safe03_shot004_stock.jpg",
  "assets/history/safe03_shot005_stock.jpg",
  "assets/history/safe03_shot007_stock.jpg",
  "assets/history/safe03_shot008_stock.jpg",
  "assets/history/safe03_shot009_stock.jpg",
  "assets/history/safe03_shot011_stock.jpg",
  "assets/history/safe03_shot012_stock.jpg",
  "assets/history/safe03_shot013_stock.jpg",
  "assets/history/safe03_shot014_stock.jpg",
  "assets/history/safe03_shot015_stock.jpg",
  "assets/history/safe03_shot016_stock.jpg",
  "assets/history/safe03_shot018_stock.jpg",
  "assets/history/safe03_shot019_stock.jpg",
  "assets/history/safe03_shot020_stock.jpg",
  "assets/history/outro_shot002_stock.jpg",
  "assets/history/outro_shot003_stock.jpg",
  "assets/history/outro_shot004_stock.jpg",
  "assets/history/outro_shot005_stock.jpg",
  "assets/history/outro_shot006_stock.jpg",
  "assets/history/outro_shot007_stock.jpg",
  "assets/history/outro_shot009_stock.jpg"
];
