#!/usr/bin/env node
import assert from "node:assert/strict";
import {validateTransitionAccentSchedule} from "./lib/transition_policy.mjs";

const policy={version:1,families:{"light-leak-accent":{accent:true},"radial-zoom-blur":{accent:true},"hard-cut":{accent:false}},ceilings:{accentTransitionsPerMinute:0.6,lightLeakPerFiveMinutes:1,radialZoomPerFiveMinutes:1,minimumAccentSeparationSec:25}};
const pass=validateTransitionAccentSchedule({durationSeconds:600,policy,events:[{family:"radial-zoom-blur",atSeconds:60},{family:"light-leak-accent",atSeconds:300}]});
assert.equal(pass.count,2);
assert.throws(()=>validateTransitionAccentSchedule({durationSeconds:600,policy,events:[{family:"radial-zoom-blur",atSeconds:60},{family:"light-leak-accent",atSeconds:70}]}),/minimum separation/);
assert.throws(()=>validateTransitionAccentSchedule({durationSeconds:60,policy,events:[{family:"light-leak-accent",atSeconds:10},{family:"radial-zoom-blur",atSeconds:40}]}),/density ceiling/);
assert.throws(()=>validateTransitionAccentSchedule({durationSeconds:600,policy,events:[{family:"light-leak-accent",atSeconds:50},{family:"light-leak-accent",atSeconds:200},{family:"light-leak-accent",atSeconds:350}]}),/family ceiling/);
assert.throws(()=>validateTransitionAccentSchedule({durationSeconds:600,policy,events:[{family:"hard-cut",atSeconds:50}]}),/unknown or non-accent family/);
assert.throws(()=>validateTransitionAccentSchedule({durationSeconds:600,policy:{...policy,ceilings:{...policy.ceilings,minimumAccentSeparationSec:null}},events:[]}),/must be positive/);
console.log("transition policy regression tests passed");
