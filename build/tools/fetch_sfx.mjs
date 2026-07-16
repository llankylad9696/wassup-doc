#!/usr/bin/env node
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("fetch_sfx.mjs");
throw new Error("Legacy immediate-pick SFX path is retired. Use npm run sfx with an audio media plan and the immutable candidates, waveform/audition, independent selection, and apply sequence.");
