import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {EventEmitter} from "node:events";
import {createLunaTransportFixture} from "./fixtures/p_luna_transport_fixture.mjs";
import {createPRouteClients} from "./lib/p_route_clients.mjs";
import {createProductionCodexAdmissionServices} from "./lib/p_codex_admission_services.mjs";
import {hashCodexValue} from "./lib/codex_admission_catalogue.mjs";
import {verifyBoundedRequest} from "./lib/codex_bounded_response.mjs";

// W469: first chapter request captured offline from the real P00/script binding.
// Run config SHA256 caf8517f213161425395c85d82cd2d0806a9ea218ee878e2ef47871aa808395f.
// The rehearsals omitted contextHash. loadBoundP00Context supplies an unprefixed
// SHA256 (P00RunContextV1), including this exact value for the failing run.
const productionContextHash = "dbe1796c005c43357ba01cf23fe7a0265cbc97871105d9a7856e7979ff6446b6";
const realRequest = {
  "systemText": "Extract only bounded context for this chapter. Return one JSON object matching responseJsonSchema. Retained claim, source, URL, title, negative context, and anchor records are immutable and may not be emitted or changed. For a missing applicable context field, return {status:NOT_APPLICABLE,reason:<bounded explanation>}. Never add facts or IDs.",
  "userText": "{\"chapter\":{\"chapterId\":\"chapter-1\",\"title\":\"One | The wall and the water\",\"beatIds\":[\"b_c0a8e6db2954\",\"b_318dc18ca406\",\"b_7770a2dba6a7\",\"b_093c3716f073\"]},\"beats\":[{\"id\":\"b_c0a8e6db2954\",\"narration\":\"Today, a pale bathtub ring climbs the rock behind it. The concrete still holds, but the lake that drives its power has retreated. The wall still fills the canyon. The missing water has left its mark on the rock. How can a machine this immense depend on something as changeable as a river?\",\"approxDurationSec\":22,\"sectionStart\":true,\"visualIntent\":\"Present-day dam hero, then NASA's dated shoreline image and its pale mineral band.\",\"visualAnchors\":[\"Present\",\"day dam hero\",\"then\",\"s dated shoreline image\"],\"queryFamilies\":[\"Present documentary source\",\"day dam hero Hoover Dam visual evidence\"],\"anchors\":{\"orgs\":[],\"people\":[],\"places\":[],\"dates\":[],\"objects\":[\"concrete dam\",\"hydropower turbines\",\"Lake Mead shoreline\"],\"actions\":[\"reservoir level falling\"]},\"claimIds\":[\"C48\"],\"sourceIds\":[\"S64\"],\"claimType\":\"factual\",\"sectionTitle\":\"One | The wall and the water\"},{\"id\":\"b_318dc18ca406\",\"narration\":\"The water matters far beyond this canyon. Hoover power reaches customers across Arizona, Southern California, and Southern Nevada. Southern Nevada draws most of its water from the Colorado River, primarily through Lake Mead. Each change at the lake travels outward through homes, farms, utilities, and decisions made far from the dam. The first question is simple. How did builders make the river obey long enough to build here?\",\"approxDurationSec\":55.8,\"sectionStart\":false,\"visualIntent\":\"Basin map locates Hoover, Lake Mead, downstream states, power customers, and Southern Nevada water supply.\",\"visualAnchors\":[\"Basin map locates Hoover\",\"Lake Mead\",\"downstream states\",\"power customers\"],\"queryFamilies\":[\"Basin map locates Hoover documentary source\",\"Lake Mead Hoover Dam visual evidence\"],\"anchors\":{\"orgs\":[],\"people\":[],\"places\":[\"Hoover Dam\",\"Lake Mead\",\"Colorado River\",\"Arizona\",\"Nevada\"],\"dates\":[],\"objects\":[\"hydropower turbines\",\"Lake Mead shoreline\"],\"actions\":[\"constructing the dam\",\"water flowing\"]},\"claimIds\":[\"C50\",\"C54\",\"C58\"],\"sourceIds\":[\"S66\",\"S65\",\"S71\",\"S24\",\"S74\",\"S75\"],\"claimType\":\"factual\"},{\"id\":\"b_7770a2dba6a7\",\"narration\":\"The answer begins at the river's edge, before the famous wall existed. The Colorado occupied the very space where crews needed to work. A dam could not rise while its foundation site remained a river channel. Builders had to give the water another route through Black Canyon. That detour became the project's first great piece of engineering, and its first promise of control.\",\"approxDurationSec\":69.8,\"sectionStart\":false,\"visualIntent\":\"Explanatory canyon cross-section shows the river through the future foundation site.\",\"visualAnchors\":[\"Explanatory canyon cross\",\"section shows the river\",\"through the future foundation\",\"site\"],\"queryFamilies\":[\"Explanatory canyon cross documentary source\",\"section shows the river Hoover Dam visual evidence\"],\"anchors\":{\"orgs\":[],\"people\":[],\"places\":[\"Black Canyon\"],\"dates\":[],\"objects\":[],\"actions\":[\"constructing the dam\",\"dam workers laboring\"]},\"claimIds\":[],\"sourceIds\":[\"S01\"],\"claimType\":\"transition\"},{\"id\":\"b_093c3716f073\",\"narration\":\"Moving a river sounds simple on paper. In Black Canyon, it meant carving through solid rock while the Colorado kept flowing.\",\"approxDurationSec\":41.8,\"sectionStart\":false,\"visualIntent\":\"Illustrate the spoken explanation with a source-identified, geographically accurate view of moving a river sounds simple on paper.\",\"visualAnchors\":[\"Illustrate the spoken explanation\",\"with a source\",\"identified\",\"geographically accurate view of\"],\"queryFamilies\":[\"Illustrate the spoken explanation documentary source\",\"with a source Hoover Dam visual evidence\"],\"anchors\":{\"orgs\":[],\"people\":[],\"places\":[\"Black Canyon\"],\"dates\":[],\"objects\":[],\"actions\":[\"water flowing\"]},\"claimIds\":[],\"sourceIds\":[\"S01\"],\"claimType\":\"transition\"}],\"retainedClaims\":[{\"id\":\"C48\",\"status\":\"verified\",\"claim\":\"NASA describes the mineralized shoreline band left by previously submerged parts of Lake Mead as a â€œbathtub ring.â€\",\"sourceIds\":[\"S64\"]},{\"id\":\"C50\",\"status\":\"verified\",\"claim\":\"Southern Nevada gets about 90 percent of its water supply from the Colorado River, primarily withdrawn from Lake Mead; SNWA built a third drinking-water intake that can draw water below elevation 1,000 feet.\",\"sourceIds\":[\"S66\",\"S65\"]},{\"id\":\"C54\",\"status\":\"verified\",\"claim\":\"WAPA and Reclamation market Hoover hydropower to customers in Arizona, Southern California, and Southern Nevada; Reclamation's principal-contractor list names Arizona and Nevada, Los Angeles, Southern California Edison, and the Metropolitan Water District of Southern California.\",\"sourceIds\":[\"S71\",\"S24\"]},{\"id\":\"C58\",\"status\":\"verified\",\"claim\":\"Lake Meadâ€™s level drives effects beyond the dam: Reclamation sets Lower Basin shortage conditions from projected Lake Mead elevation, cutting Arizona, Nevada and Mexico deliveries; Arizonaâ€™s cuts fall on Central Arizona Project users, reducing water for central Arizona agriculture; Southern Nevadaâ€™s water utility draws about 90 percent of its supply from the Colorado River, primarily from Lake Mead.\",\"sourceIds\":[\"S74\",\"S75\",\"S66\"]}],\"retainedSources\":[{\"id\":\"S64\",\"url\":\"https://earthobservatory.nasa.gov/images/150111/lake-mead-keeps-dropping\",\"title\":\"Lake Mead Keeps Dropping\",\"accessedAt\":\"2026-09-24\",\"publisher\":\"NASA Earth Observatory\"},{\"id\":\"S66\",\"url\":\"https://www.snwa.com/water-resources/where-water-comes-from/\",\"title\":\"Where Your Water Comes From\",\"accessedAt\":\"2026-09-24\",\"publisher\":\"Southern Nevada Water Authority\"},{\"id\":\"S65\",\"url\":\"https://www.snwa.com/where-southern-nevada-gets-its-water/our-regional-water-system/intake-no-3.html\",\"title\":\"Intake No. 3\",\"accessedAt\":\"2026-09-24\",\"publisher\":\"Southern Nevada Water Authority\"},{\"id\":\"S71\",\"url\":\"https://public-inspection.federalregister.gov/2025-07270.pdf\",\"title\":\"Boulder Canyon Project Rates â€” FY 2026 Federal Register notice\",\"accessedAt\":\"2026-09-24\",\"publisher\":\"Western Area Power Administration and Bureau of Reclamation\"},{\"id\":\"S24\",\"url\":\"https://www.usbr.gov/lc/hooverdam/faqs/powerfaq.html\",\"title\":\"Hoover Powerplant FAQs\",\"accessedAt\":\"2026-09-24\",\"publisher\":\"Bureau of Reclamation\"},{\"id\":\"S74\",\"url\":\"https://www.usbr.gov/newsroom/news-release/5211\",\"title\":\"Reclamation Announces 2026 Operating Conditions for Lake Powell and Lake Mead\",\"accessedAt\":\"2026-09-26\",\"publisher\":\"Bureau of Reclamation\"},{\"id\":\"S75\",\"url\":\"https://www.cap-az.com/water/water-supply/colorado-river-operations-2/\",\"title\":\"Colorado River Operations\",\"accessedAt\":\"2026-09-26\",\"publisher\":\"Central Arizona Project\"},{\"id\":\"S01\",\"url\":\"https://www.usbr.gov/projects/index.php?id=122\",\"title\":\"Hoover Dam | Projects & Facilities\",\"accessedAt\":\"2026-09-24\",\"publisher\":\"Bureau of Reclamation\"}],\"retainedNegativeContexts\":[],\"retainedAnchors\":[],\"chapterScript\":\"Today, a pale bathtub ring climbs the rock behind it. The concrete still holds, but the lake that drives its power has retreated. The wall still fills the canyon. The missing water has left its mark on the rock. How can a machine this immense depend on something as changeable as a river?\\nThe water matters far beyond this canyon. Hoover power reaches customers across Arizona, Southern California, and Southern Nevada. Southern Nevada draws most of its water from the Colorado River, primarily through Lake Mead. Each change at the lake travels outward through homes, farms, utilities, and decisions made far from the dam. The first question is simple. How did builders make the river obey long enough to build here?\\nThe answer begins at the river's edge, before the famous wall existed. The Colorado occupied the very space where crews needed to work. A dam could not rise while its foundation site remained a river channel. Builders had to give the water another route through Black Canyon. That detour became the project's first great piece of engineering, and its first promise of control.\\nMoving a river sounds simple on paper. In Black Canyon, it meant carving through solid rock while the Colorado kept flowing.\"}",
  "jsonMode": true,
  "responseJsonSchema": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "chapterId",
      "beats"
    ],
    "properties": {
      "chapterId": {
        "const": "chapter-1"
      },
      "beats": {
        "type": "array",
        "minItems": 4,
        "maxItems": 4,
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "beatId",
            "claimIds",
            "entityIds",
            "dateIds",
            "placeIds",
            "actionIds",
            "sourceRefIds",
            "negativeContextIds"
          ],
          "properties": {
            "beatId": {
              "enum": [
                "b_c0a8e6db2954",
                "b_318dc18ca406",
                "b_7770a2dba6a7",
                "b_093c3716f073"
              ]
            },
            "claimIds": {
              "type": "object",
              "additionalProperties": false,
              "required": [
                "status",
                "ids",
                "reason"
              ],
              "properties": {
                "status": {
                  "enum": [
                    "APPLICABLE",
                    "NOT_APPLICABLE"
                  ]
                },
                "ids": {
                  "type": "array",
                  "maxItems": 24,
                  "items": {
                    "enum": [
                      "C48",
                      "C50",
                      "C54",
                      "C58",
                      "C44",
                      "C04",
                      "C42",
                      "C38",
                      "C39",
                      "C60",
                      "C40",
                      "C41",
                      "C43",
                      "C07",
                      "C46",
                      "C03",
                      "C45",
                      "C61",
                      "C01",
                      "C05",
                      "C02",
                      "C55",
                      "C06",
                      "C11",
                      "C12",
                      "C08",
                      "C10",
                      "C47",
                      "C49",
                      "C14",
                      "C19",
                      "C20",
                      "C15",
                      "C21",
                      "C53",
                      "C33",
                      "C34",
                      "C22",
                      "C24",
                      "C32",
                      "C63",
                      "C16",
                      "C18",
                      "C57",
                      "C51",
                      "C52",
                      "C25",
                      "C26",
                      "C27",
                      "C66"
                    ]
                  }
                },
                "reason": {
                  "type": "string",
                  "maxLength": 240
                }
              }
            },
            "entityIds": {
              "type": "object",
              "additionalProperties": false,
              "required": [
                "status",
                "ids",
                "reason"
              ],
              "properties": {
                "status": {
                  "enum": [
                    "APPLICABLE",
                    "NOT_APPLICABLE"
                  ]
                },
                "ids": {
                  "type": "array",
                  "maxItems": 24,
                  "items": {
                    "enum": [
                      "entity-47151f7469b2",
                      "entity-12ec59029ff0",
                      "entity-cafb9376c525",
                      "entity-edcba85341be",
                      "entity-39988e595bee",
                      "entity-daeaed777fc9",
                      "entity-5f0089cbb29e",
                      "entity-e89ff0bea66e",
                      "entity-937f3eeac9e7",
                      "entity-eeac469e5b94",
                      "entity-d2a5557d2459",
                      "entity-43cf89405890",
                      "entity-c5b7a3887204",
                      "entity-0ab1286f96ab",
                      "entity-7e0c8b1de2a8",
                      "entity-757cf4a01dc5",
                      "entity-724f92f8cb38",
                      "entity-0cb87df887fc",
                      "entity-776af11d934b"
                    ]
                  }
                },
                "reason": {
                  "type": "string",
                  "maxLength": 240
                }
              }
            },
            "dateIds": {
              "type": "object",
              "additionalProperties": false,
              "required": [
                "status",
                "ids",
                "reason"
              ],
              "properties": {
                "status": {
                  "enum": [
                    "APPLICABLE",
                    "NOT_APPLICABLE"
                  ]
                },
                "ids": {
                  "type": "array",
                  "maxItems": 24,
                  "items": {
                    "enum": [
                      "date-01a0123885eb",
                      "date-5c06e46c5e47",
                      "date-c8c817e80216",
                      "date-2e355fa8b5ac",
                      "date-158a323a7ba4",
                      "date-2c1f3f5f6523",
                      "date-b1ab1e892617",
                      "date-5313e5bf1714"
                    ]
                  }
                },
                "reason": {
                  "type": "string",
                  "maxLength": 240
                }
              }
            },
            "placeIds": {
              "type": "object",
              "additionalProperties": false,
              "required": [
                "status",
                "ids",
                "reason"
              ],
              "properties": {
                "status": {
                  "enum": [
                    "APPLICABLE",
                    "NOT_APPLICABLE"
                  ]
                },
                "ids": {
                  "type": "array",
                  "maxItems": 24,
                  "items": {
                    "enum": [
                      "place-13955747139c",
                      "place-5527f5ef5538",
                      "place-d119738b3320",
                      "place-054da1e8bc1c",
                      "place-00e51906df65",
                      "place-2292fd885f8d",
                      "place-2b855a3dbf68",
                      "place-3c92c26737a8",
                      "place-c4470f100075",
                      "place-8be2978e3437"
                    ]
                  }
                },
                "reason": {
                  "type": "string",
                  "maxLength": 240
                }
              }
            },
            "actionIds": {
              "type": "object",
              "additionalProperties": false,
              "required": [
                "status",
                "ids",
                "reason"
              ],
              "properties": {
                "status": {
                  "enum": [
                    "APPLICABLE",
                    "NOT_APPLICABLE"
                  ]
                },
                "ids": {
                  "type": "array",
                  "maxItems": 24,
                  "items": {
                    "enum": [
                      "action-11b2a56e34da",
                      "action-9a70529dc369",
                      "action-8fae1873b3d3",
                      "action-5d14aab925c6",
                      "action-9f047ced55e1",
                      "action-c1334e660375",
                      "action-a7e533d6d3ec",
                      "action-7acafbdd20a7"
                    ]
                  }
                },
                "reason": {
                  "type": "string",
                  "maxLength": 240
                }
              }
            },
            "sourceRefIds": {
              "type": "object",
              "additionalProperties": false,
              "required": [
                "status",
                "ids",
                "reason"
              ],
              "properties": {
                "status": {
                  "enum": [
                    "APPLICABLE",
                    "NOT_APPLICABLE"
                  ]
                },
                "ids": {
                  "type": "array",
                  "maxItems": 24,
                  "items": {
                    "enum": [
                      "S64",
                      "S66",
                      "S65",
                      "S71",
                      "S24",
                      "S74",
                      "S75",
                      "S01",
                      "S59",
                      "S03",
                      "S55",
                      "S56",
                      "S52",
                      "S51",
                      "S53",
                      "S05",
                      "S76",
                      "S77",
                      "S38",
                      "S54",
                      "S57",
                      "S58",
                      "S02",
                      "S60",
                      "S16",
                      "S17",
                      "S04",
                      "S62",
                      "S61",
                      "S25",
                      "S07",
                      "S13",
                      "S26",
                      "S70",
                      "S29",
                      "S30",
                      "S19",
                      "S28",
                      "S78",
                      "S08",
                      "S09",
                      "S67",
                      "S72",
                      "S68",
                      "S69",
                      "S12",
                      "S80"
                    ]
                  }
                },
                "reason": {
                  "type": "string",
                  "maxLength": 240
                }
              }
            },
            "negativeContextIds": {
              "type": "object",
              "additionalProperties": false,
              "required": [
                "status",
                "ids",
                "reason"
              ],
              "properties": {
                "status": {
                  "enum": [
                    "APPLICABLE",
                    "NOT_APPLICABLE"
                  ]
                },
                "ids": {
                  "type": "array",
                  "maxItems": 24,
                  "items": {
                    "enum": [
                      "retained-evidence-boundary"
                    ]
                  }
                },
                "reason": {
                  "type": "string",
                  "maxLength": 240
                }
              }
            }
          }
        }
      }
    }
  },
  "requestedOutputTokens": 16000,
  "maxResponseBytes": 24000,
  "maxCoverageItems": 4
};

function offlineFixture(contextHash = productionContextHash) {
  const fixture = createLunaTransportFixture({admissionClass:"bounded-response-v1"});
  const {context} = fixture;
  context.contextHash = contextHash;
  const launcher = {command:"offline-only",args:[],launcherHash:hashCodexValue("W469 offline launcher"),version:"fixture",platform:process.platform,arch:process.arch};
  let starts = 0, admitted = null;
  const schema = realRequest.responseJsonSchema;
  const fields = Object.keys(schema.properties.beats.items.properties).filter(key=>key!=="beatId");
  const response = {chapterId:schema.properties.chapterId.const,beats:schema.properties.beats.items.properties.beatId.enum.map(beatId=>({beatId,...Object.fromEntries(fields.map(key=>[key,{status:"NOT_APPLICABLE",ids:[],reason:"Offline transport fixture"}]))}))};
  const rawText = JSON.stringify({payload:JSON.stringify(response)});
  const spawnImpl = (_command,args,options) => {
    starts++;
    assert.equal(options.shell,false);
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = ()=>true;
    child.stdin = {end(){
      fs.writeFileSync(args[args.indexOf("-o")+1],rawText);
      setImmediate(()=>{
        child.stdout.emit("data",JSON.stringify({type:"item.completed",item:{role:"assistant",content:[{type:"output_text",text:rawText}]}})+"\n"+JSON.stringify({type:"turn.completed",model:"gpt-6-luna",session_id:"W469-offline-session"})+"\n");
        child.emit("close",0);
      });
    }};
    return child;
  };
  const services = createProductionCodexAdmissionServices({context,dependencies:{resolveLauncher:async()=>launcher,spawnImpl}});
  context.services = {
    ...services,
    selectCodexAccounts:async()=>[{id:"codex-a",home:path.join(context.root,"offline-home")}],
    subscriptionBillingEvidence:()=>{
      const body={accountId:"codex-a",source:"W469 offline fixture",observedAt:new Date().toISOString(),incrementalChargeUsd:0};
      return {...body,recordHash:hashCodexValue(body).slice(7)};
    },
    prepareBoundedCodexRequest:async args=>{admitted=await services.prepareBoundedCodexRequest(args);return admitted;},
  };
  return {...fixture,services,launcher,get starts(){return starts;},get admitted(){return admitted;},call:()=>createPRouteClients({context}).lunaClient.call("p01-context-extract",structuredClone(realRequest))};
}

test("real P01 request admits the P00 bare SHA256 and completes the production transport offline",async()=>{
  const f=offlineFixture();
  try {
    const contextSchema=JSON.parse(fs.readFileSync(new URL("../schemas/P00RunContextV1.schema.json",import.meta.url)));
    assert.match(productionContextHash,new RegExp(contextSchema.properties.contextHash.pattern));
    const result=await f.call();
    assert.equal(result.errorClass,undefined,result.reason||result.message);
    assert.equal(f.starts,1);
    assert.equal(result.routeEvidence.admissionClass,"bounded-response-v1");
    assert.equal(f.admitted.boundedResponse.request.configurationManifestHash,productionContextHash);
    assert.equal(result.routeEvidence.outputBudget.boundedResponse.configurationManifestHash,productionContextHash);
    assert.equal(result.routeEvidence.outputBudget.requestedOutputTokens,16000);
    assert.deepEqual(JSON.parse(result.text).beats.map(row=>row.beatId),JSON.parse(realRequest.userText).chapter.beatIds);
  } finally { f.cleanup(); }
});

test("rehearsal omission and already-qualified configuration hashes still admit",async()=>{
  for(const contextHash of [null,"sha256:"+productionContextHash]){
    const f=offlineFixture(contextHash);
    try { const result=await f.call();assert.equal(result.errorClass,undefined,result.reason);assert.equal(f.starts,1); }
    finally { f.cleanup(); }
  }
});

test("malformed context hashes fail before dispatch with their original returned-Error reason",async()=>{
  for(const contextHash of ["x".repeat(64),"a".repeat(63),"a".repeat(65),"sha256:"+"x".repeat(64),"sha512:"+productionContextHash,{},123]){
    const f=offlineFixture(contextHash);
    try {
      const result=await f.call();
      assert.equal(result.errorClass,"output-budget-rejected");
      assert.equal(result.completionStatus,"rejected-before-dispatch");
      assert.equal(result.reason,"bounded configuration manifest hash is invalid");
      assert.equal(f.starts,0);
    } finally { f.cleanup(); }
  }
});

test("a changed context digest is rejected between preparation and transport",async()=>{
  const f=offlineFixture();
  try {
    const original=f.context.services.codexTextTransport;
    f.context.services.codexTextTransport=async request=>{
      f.context.contextHash="f".repeat(64);
      return original(request);
    };
    const result=await f.call();
    assert.equal(result.errorClass,"output-budget-rejected");
    assert.equal(f.starts,0);
    assert.ok(f.admitted);
    const evidence=f.admitted.boundedResponse;
    assert.throws(()=>verifyBoundedRequest({boundedResponse:evidence,budget:f.admitted.budget,request:{...evidence.request,configurationManifestHash:"e".repeat(64)},taskName:evidence.taskName,model:evidence.model,accountId:evidence.accountId,transport:evidence.transport,reasoningEffort:evidence.reasoningEffort,requestedOutputTokens:evidence.requestedOutputTokens,policyHash:evidence.policyHash,launcher:f.launcher}),error=>error.code==="output-budget-rejected");
  } finally { f.cleanup(); }
});
