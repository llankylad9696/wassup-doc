#!/usr/bin/env node
import {runQualificationCli} from "./lib/gemini_actual_media_qualification.mjs";

const result = await runQualificationCli();
console.log(JSON.stringify(result));
process.exitCode = result.exitCode;
