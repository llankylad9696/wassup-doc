// build/data.mjs -- authored from scripts/EP001/script.md and build/storyboard_compiled.json
// (2026-07-19). Locked media/order is owned by the storyboard; this module supplies channel
// layout, copy, chapter timing, and cue anchors for build/gen.mjs. See PIPELINE_STATE.md "S22"
// for what is and isn't yet verified by a real render/snapshot.
export const DURATION = 878.419;
export const CHAPTERS = [{"id":"ch0_intro","start":0,"end":122.636},{"id":"ch1_items_10_9","start":122.636,"end":195.06},{"id":"ch2_items_8_7_6","start":195.06,"end":309.451},{"id":"ch3_items_5_4_3","start":309.451,"end":477.97},{"id":"ch4_item_2","start":477.97,"end":605.052},{"id":"ch5_item_1","start":605.052,"end":671.967},{"id":"ch6_safe_picks","start":671.967,"end":834.338},{"id":"ch7_outro","start":834.338,"end":878.419}];
export const ITEMS = [
  {
    "n": 10,
    "cue": "Number ten, Wonder Bread Classic White.",
    "announce": 122.636,
    "end": 183.198,
    "name": "Wonder Bread Classic White",
    "sub": "5 additive categories in one loaf",
    "img": "history/item10_shot002_stock.jpg",
    "stock": [],
    "hold": 2.4,
    "org": "Flowers Foods",
    "orgDetail": "also owns Nature's Own and Dave's Killer Bread",
    "store": " HFCS, calcium propionate, DATEM, SSL, monoglycerides -- engineered to last, not to taste better."
  },
  {
    "n": 9,
    "cue": "Number nine, Nature's Own Honey Wheat.",
    "announce": 183.198,
    "end": 195.06,
    "name": "Nature's Own Honey Wheat",
    "sub": "\"No artificial preservatives\" -- and calcium propionate",
    "img": "history/item09_shot003_stock.jpg",
    "stock": [],
    "hold": 2.4,
    "org": "Flowers Foods",
    "orgDetail": "#1 bread brand by volume in the US",
    "store": " Front says no preservatives. Back lists calcium propionate, a preservative. Trust the back."
  },
  {
    "n": 8,
    "cue": "Number eight, Sara Lee Soft and Smooth.",
    "announce": 195.06,
    "end": 290.731,
    "name": "Sara Lee Soft and Smooth",
    "sub": "Same DATEM/calcium propionate stack as Wonder Bread",
    "img": "history/item08_shot002_stock.jpg",
    "stock": [],
    "hold": 2.4,
    "org": "Bimbo Bakeries USA",
    "orgDetail": "division of Grupo Bimbo, Mexico City",
    "store": " Squeeze the loaf: it compresses and springs back with no resistance -- that's DATEM, not real bread."
  },
  {
    "n": 7,
    "cue": "Number seven, Arnold Country White.",
    "announce": 290.731,
    "end": 303.556,
    "name": "Arnold Country White",
    "sub": "Calcium propionate + DATEM, regardless of the marketing",
    "img": "history/item07_shot002_stock.jpg",
    "stock": [],
    "hold": 2.4,
    "org": "Bimbo Bakeries",
    "orgDetail": "marketed as \"artisan\" by region, formula never changes",
    "store": " Positioned as premium in some markets. The ingredient list stays industrial everywhere."
  },
  {
    "n": 6,
    "cue": "Number six, Thomas' Original English Muffins.",
    "announce": 303.556,
    "end": 309.451,
    "name": "Thomas' Original English Muffins",
    "sub": "Calcium propionate, DATEM, and sorbic acid stacked",
    "img": "history/hook_shot001_stock.jpg",
    "stock": [],
    "hold": 2.4,
    "org": "Bimbo Bakeries",
    "orgDetail": "category-dominant for 50 years",
    "store": " A double-layer mold-prevention system on a product marketed as the healthier breakfast option."
  },
  {
    "n": 5,
    "cue": "Number five, the ownership structure.",
    "announce": 309.451,
    "end": 371.982,
    "name": "The Ownership Structure",
    "sub": "Two companies own almost everything you're looking at",
    "img": "history/item05_shot003_stock.jpg",
    "stock": [],
    "hold": 2.4,
    "org": "Bimbo Bakeries + Flowers Foods",
    "orgDetail": "own almost every brand in the bread aisle",
    "store": " The cheapest loaf and the premium organic option often share a parent, a factory, and a wheat supply chain."
  },
  {
    "n": 4,
    "cue": "Number four, Pepperidge Farm Farmhouse Soft White.",
    "announce": 371.982,
    "end": 423.992,
    "name": "Pepperidge Farm Farmhouse Soft White",
    "sub": "Shorter list -- still contains calcium propionate",
    "img": "history/item04_shot002_stock.jpg",
    "stock": [],
    "hold": 2.4,
    "org": "Campbell Soup Company",
    "orgDetail": "heritage-bakery imagery, shorter ingredient list",
    "store": " Heritage imagery isn't a regulated claim. Fewer additives doesn't mean cleaner grain sourcing."
  },
  {
    "n": 3,
    "cue": "Number three, Oroweat Whole Wheat.",
    "announce": 423.992,
    "end": 477.97,
    "name": "Oroweat Whole Wheat",
    "sub": "High-fructose corn syrup in the top 5 ingredients",
    "img": "history/item03_shot003_stock.jpg",
    "stock": [],
    "hold": 2.4,
    "org": "Bimbo Bakeries",
    "orgDetail": "the \"better than Wonder Bread\" switch",
    "store": " People buy Oroweat to eat better than budget brands. HFCS is not a better ingredient."
  },
  {
    "n": 2,
    "cue": "Number two, Dave's Killer Bread.",
    "announce": 477.97,
    "end": 605.052,
    "name": "Dave's Killer Bread",
    "sub": "Real story, real organic flour -- no finished-loaf glyphosate testing",
    "img": "history/item02_shot003_stock.jpg",
    "stock": [],
    "hold": 2.4,
    "org": "Flowers Foods",
    "orgDetail": "same parent as Wonder Bread and Nature's Own",
    "store": " Non-GMO Verified checks the seed, not pesticide drift from neighboring fields. No published residue testing."
  },
  {
    "n": 1,
    "cue": "Number one, Martin's Potato Bread.",
    "announce": 605.052,
    "end": 671.967,
    "name": "Martin's Potato Bread",
    "sub": "The exact same additive profile as Wonder Bread",
    "img": "history/item01_shot003_stock.jpg",
    "stock": [],
    "hold": 2.4,
    "org": "Martin's Famous Pastry Shoppe",
    "orgDetail": "cult following, upscale burger-restaurant use",
    "store": " DATEM, SSL, calcium propionate, monoglycerides. Regional identity, industrial formulation."
  },
  {
    "n": 101,
    "cue": "Best option number three, Food for Life's Ezekiel bread.",
    "announce": 671.967,
    "end": 687.676,
    "name": "Food for Life Ezekiel Bread",
    "sub": "No flour -- sprouted whole grains and legumes",
    "img": "history/safe01_shot004_stock.jpg",
    "stock": [],
    "hold": 2.4,
    "org": "Food for Life Baking Co.",
    "orgDetail": "family-owned, Corona CA, baking since 1964",
    "store": " Detox Project glyphosate-residue-free certified: the finished loaf was independently lab-tested, not just the farming method."
  },
  {
    "n": 102,
    "cue": "Best option number two, One Degree Organics.",
    "announce": 687.676,
    "end": 739.949,
    "name": "One Degree Organics",
    "sub": "Independent glyphosate-free certification, ongoing published testing",
    "img": "history/safe02_shot003_stock.jpg",
    "stock": [],
    "hold": 2.4,
    "org": "One Degree Organic Foods",
    "orgDetail": "QR-traceable farm source per ingredient",
    "store": " Publishes the farm source for every ingredient, traceable by QR code down to the specific field."
  },
  {
    "n": 103,
    "cue": "Best option number one, Silver Hills Sprouted Bakery.",
    "announce": 739.949,
    "end": 834.338,
    "name": "Silver Hills Sprouted Bakery",
    "sub": "Non-detectable-residue seal, renewed on an ongoing basis",
    "img": "history/safe03_shot002_stock.jpg",
    "stock": [],
    "hold": 2.4,
    "org": "Silver Hills Sprouted Bakery",
    "orgDetail": "family-owned, Canadian, independently verified",
    "store": " Sprouted whole wheat, filtered water, sea salt, yeast -- and a label that actually reads like five ingredients."
  }
];
export const RECAP = [{"img":"assets/history/item10_shot002_stock.jpg","name":"Wonder Bread Classic White","t":892.338},{"img":"assets/history/item09_shot003_stock.jpg","name":"Nature's Own Honey Wheat","t":889.652},{"img":"assets/history/item08_shot002_stock.jpg","name":"Sara Lee Soft and Smooth","t":886.966},{"img":"assets/history/item07_shot002_stock.jpg","name":"Arnold Country White","t":884.28},{"img":"assets/history/hook_shot001_stock.jpg","name":"Thomas' Original English Muffins","t":881.594},{"img":"assets/history/item05_shot003_stock.jpg","name":"The Ownership Structure","t":878.908},{"img":"assets/history/item04_shot002_stock.jpg","name":"Pepperidge Farm Farmhouse Soft White","t":876.222},{"img":"assets/history/item03_shot003_stock.jpg","name":"Oroweat Whole Wheat","t":873.535},{"img":"assets/history/item02_shot003_stock.jpg","name":"Dave's Killer Bread","t":870.849},{"img":"assets/history/item01_shot003_stock.jpg","name":"Martin's Potato Bread","t":868.163},{"img":"assets/history/safe01_shot004_stock.jpg","name":"Food for Life Ezekiel Bread","t":865.477},{"img":"assets/history/safe02_shot003_stock.jpg","name":"One Degree Organics","t":862.791},{"img":"assets/history/safe03_shot002_stock.jpg","name":"Silver Hills Sprouted Bakery","t":860.105}];
export const SPECIAL = {
  "title": {
    "start": 3.6,
    "end": 9,
    "title": "10 Bread Brands",
    "title2": "Investigated",
    "sub": "Grocery Verdict · Evidence-led label review"
  },
  "hookStat": {
    "start": 46,
    "end": 56,
    "org": "Label Review, 10 Brands",
    "line": "5 additive categories showed up in the #1 seller.",
    "note": "Source: on-package ingredient panels, verified 2026"
  },
  "introTeaser": {
    "start": 20,
    "dur": 9,
    "badge": "TODAY'S LIST",
    "line": "10 brands ranked. 3 that actually hold up."
  },
  "subscribeAsk": {
    "start": 12,
    "end": 19,
    "line": "Subscribe for evidence-led grocery investigations."
  },
  "ch0Stat": {
    "start": 30,
    "dur": 9,
    "value": 2,
    "suffix": "",
    "fmt": "int",
    "label": "companies own almost every brand on this list"
  },
  "ch0Src": {
    "start": 100,
    "dur": 9,
    "badge": "SOURCES",
    "org": "On-package ingredient panels · J. Paediatrics & Child Health",
    "det": "Every claim traces to a visible label or cited study."
  },
  "promises": {
    "start": 108,
    "end": 121,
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
      "start": 122.636,
      "end": 124.636,
      "kicker": "COUNTDOWN",
      "title": "Starting at #10",
      "sub": "10 packaged bread brands, ranked."
    }
  ],
  "midLikeCTA": {
    "start": 306.50350000000003,
    "end": 314.50350000000003,
    "line": "If the ownership reveal is changing how you read the bread aisle -- hit like.",
    "foot": "Helps more shoppers see this."
  },
  "commentQ": {
    "start": 428.992,
    "end": 445.992,
    "q": "Which brand on this list surprised you most? Tell me in the comments.",
    "foot": "I read every one."
  },
  "summary": {
    "start": 834.338,
    "end": 858.338,
    "kicker": "10 BRANDS -- ONE MORE TIME",
    "title": "Evidence-led. Not brand loyalty.",
    "chips": [
      "Flip the bag and count the ingredients",
      "Two companies own almost everything",
      "Independent testing is the real differentiator"
    ]
  },
  "disclaimer": {
    "start": 858.338,
    "end": 867.338,
    "line": "Educational only -- not medical advice. Formulations and sourcing can change; always read the current label."
  },
  "prescription": {
    "start": 867.338,
    "end": 891.338,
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
    "start": 858.419,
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
