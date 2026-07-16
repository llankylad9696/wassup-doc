#!/usr/bin/env node
// Prints "id start end" lines from CHAPTERS for use in slice_video.sh
// Usage: node build/tools/get_chapters.mjs
import { CHAPTERS } from '../data.mjs';
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("get_chapters.mjs");
for (const c of CHAPTERS) console.log(`${c.id} ${c.start} ${c.end}`);
