const fs=require("fs"),path=require("path");
const root=process.cwd(),tools=path.join(root,"build/tools");
const pkg=JSON.parse(fs.readFileSync("package.json","utf8"));
const entries=new Set();
for(const cmd of Object.values(pkg.scripts||{}))for(const m of cmd.matchAll(/build\/tools\/[A-Za-z0-9_\/.-]+\.mjs/g))entries.add(path.join(root,m[0]));
for(const f of fs.readdirSync(tools))if(/^(p\d\d_|author_|research_|topic_|build_shot_bank|competitor_benchmark|audience_insights|autopilot)/.test(f)&&f.endsWith(".mjs"))entries.add(path.join(tools,f));
const seen=new Set(),stack=[...entries];
const spawnRe=/["'`](build\/tools\/[A-Za-z0-9_\/.-]+\.mjs)["'`]/g,impRe=/(?:import|export)[^"'`]*?from\s*["'](\.{1,2}\/[^"']+)["']|import\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;
while(stack.length){const f=stack.pop();if(seen.has(f)||!fs.existsSync(f))continue;seen.add(f);const s=fs.readFileSync(f,"utf8");
 for(const m of s.matchAll(impRe)){const r=m[1]||m[2];stack.push(path.resolve(path.dirname(f),r));}
 for(const m of s.matchAll(spawnRe))stack.push(path.join(root,m[1]));}
const libs=fs.readdirSync(path.join(tools,"lib")).filter(f=>f.endsWith(".mjs")).map(f=>path.join(tools,"lib",f));
const unreached=libs.filter(f=>!seen.has(f)).map(f=>path.basename(f));
console.log("entries",entries.size,"reached",seen.size,"lib",libs.length,"unreached",unreached.length);
fs.writeFileSync(process.argv[2],unreached.join("\n")+"\n");
