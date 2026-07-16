#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {readStageJournal} from "./lib/stage_journal.mjs";
const root=process.cwd(),journal=readStageJournal(root),status=path.join(root,"build","STAGE_STATUS.md");
if (fs.existsSync(status)) process.stdout.write(fs.readFileSync(status,"utf8"));
else console.log(JSON.stringify(journal,null,2));
