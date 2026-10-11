#!/bin/bash
# full treatment render -> wait catalog render -> publish -> gate (video/still-motion/callout/object-3d PASS) -> commit -> ship 57 + P03 hold
cd "/c/Users/munya/Desktop/TQP hyper/Wassup Doc"
T="C:/Users/munya/AppData/Local/Temp"; TASKS="C:/Users/munya/AppData/Local/Temp/claude/C--Users-munya-Desktop-TQP-hyper-Wassup-Doc/de058565-a2fd-4b88-93fb-a4ca17d8778c/tasks"
s=$(date +%s); timeout 3600 node build/tools/render_treatment_fixture.mjs > .tmp/fixture_render2.out 2>&1; echo "treatment render rc=$? secs=$(( $(date +%s)-s )) $(date +%T)"; tail -2 .tmp/fixture_render2.out | cut -c1-200
until grep -q "catalog rc=" "$TASKS/ba4hdxsc6.output" 2>/dev/null; do sleep 20; done; cat "$TASKS/ba4hdxsc6.output" | cut -c1-250
cat=$(ls -dt $T/w69-catalog-fixture-*/catalog-adopted-fixture-summary.json 2>/dev/null | head -1); echo "catalog summary: $cat"
node -e 'const fs=require("fs");const d="build/qualification/treatments/receipts";const o={};for(const f of fs.readdirSync(d))o[f.replace(".json","")]=JSON.parse(fs.readFileSync(d+"/"+f,"utf8")).verdict;fs.writeFileSync(".tmp/verdicts_before.json",JSON.stringify(o));'
node build/tools/publish_treatment_qualification.mjs --treatment-summary "$T/wassupdoc-treatment-fixture-render/summary.json" --catalog-summary "$cat" > .tmp/publish57.out 2>&1; echo "publish rc=$?"; tail -4 .tmp/publish57.out | cut -c1-250
node -e 'const fs=require("fs");const d="build/qualification/treatments/receipts";const b=JSON.parse(fs.readFileSync(".tmp/verdicts_before.json","utf8"));const a={};for(const f of fs.readdirSync(d))a[f.replace(".json","")]=JSON.parse(fs.readFileSync(d+"/"+f,"utf8")).verdict;
const ch=Object.keys({...a,...b}).filter(k=>a[k]!==b[k]).map(k=>k+":"+b[k]+"->"+a[k]);console.log("PASS before",Object.values(b).filter(v=>v==="PASS").length,"after",Object.values(a).filter(v=>v==="PASS").length,"changes",ch.join(" "));
const need=["video","still-motion","callout","object-3d"];const bad=need.filter(k=>a[k]!=="PASS");const lost=Object.keys(b).filter(k=>b[k]==="PASS"&&a[k]!=="PASS");if(bad.length||lost.length){console.log("GATE FAIL need",bad.join(","),"lost",lost.join(","));process.exit(3);}console.log("GATE PASS");' || exit 3
git add build/qualification build/config/treatment_registry.json && git commit -q -m "qualification: publish treatment receipts (video module, callout, still-motion, object-3d PASS)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" && git log --oneline -1
git status --porcelain | grep -v '^??' | head
bash plan/orders/W449/ship_and_watch.sh 57 > plan/orders/W449/ship57_runner.out 2>&1; echo "SHIP57 done rc=$?"; tail -6 plan/orders/W449/ship57_runner.out | cut -c1-250
