import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {parse} from "acorn";
import {ancestor} from "acorn-walk";

// Versioned source binding. Parse module-scope declarations, then walk real
// identifier references; comments, strings and property names are not dependencies.
export const ROUTE_IMPLEMENTATION_IDENTITY_VERSION = 2;
const sha = value => crypto.createHash("sha256").update(value).digest("hex");

export function extractRouteSymbols(source, seeds, {exclude = []} = {}) {
  const normalized = source.replace(/\r\n?/g, "\n");
  const program = parse(normalized, {ecmaVersion:"latest",sourceType:"module"});
  const declarations = new Map();
  const add=(name,node,body)=>{if(declarations.has(name))throw new Error(`duplicate route symbol: ${name}`);declarations.set(name,{node,body});};
  for(const statement of program.body){
    const declaration=statement.type==="ExportNamedDeclaration"||statement.type==="ExportDefaultDeclaration"?statement.declaration:statement;
    if(!declaration)continue;
    const exportPrefix=statement===declaration?"":normalized.slice(statement.start,declaration.start);
    if(declaration.type==="FunctionDeclaration"||declaration.type==="ClassDeclaration"){
      if(declaration.id?.name)add(declaration.id.name,declaration,exportPrefix+normalized.slice(declaration.start,declaration.end));
    }else if(declaration.type==="VariableDeclaration"){
      for(const item of declaration.declarations){
        if(item.id.type!=="Identifier")throw new Error("route source uses unsupported destructured module binding");
        add(item.id.name,item,`${exportPrefix}${declaration.kind} ${normalized.slice(item.start,item.end)};`);
      }
    }
  }
  const omitted = new Set(exclude), selected = new Map(), pending = [...seeds];
  while (pending.length) {
    const name = pending.pop();
    if (omitted.has(name) || selected.has(name)) continue;
    const declaration=declarations.get(name);
    if (!declaration) throw new Error(`missing route symbol: ${name}`);
    const {body,node}=declaration;
    selected.set(name, body);
    ancestor(node,{Identifier(identifier,ancestors){
      const parent=ancestors.at(-2);
      if(parent?.type==="MemberExpression"&&parent.property===identifier&&!parent.computed)return;
      if(parent?.type==="Property"&&parent.key===identifier&&!parent.computed&&!parent.shorthand)return;
      if(parent?.type==="MethodDefinition"&&parent.key===identifier&&!parent.computed)return;
      const candidate=identifier.name;
      if(candidate!==name&&!omitted.has(candidate)&&declarations.has(candidate))pending.push(candidate);
    }});
  }
  return Object.fromEntries([...selected].sort(([a], [b]) => a.localeCompare(b)).map(([name, body]) => [name, sha(body)]));
}

// The P12 split watchthrough keeps its image and audio calls in one function.
// Bind the guarded image request phase, and reject structural changes that could
// move image behavior outside the selected statements.
export function extractWatchthroughImagePhase(source) {
  const normalized=source.replace(/\r\n?/g,"\n");
  const program=parse(normalized,{ecmaVersion:"latest",sourceType:"module"});
  const fn=program.body.find(row=>row.type==="FunctionDeclaration"&&row.id?.name==="reviewWatchSample");
  const statements=fn?.body?.body;
  const initial=statements?.[0],audioStart=statements?.[5];
  const names=initial?.declarations?.map(row=>row.id?.name);
  if(initial?.type!=="VariableDeclaration"||initial.kind!=="const"||names?.join("|")!=="media|imageQualification|audioQualification"||audioStart?.type!=="VariableDeclaration"||audioStart.declarations?.[0]?.id?.name!=="questions"||statements[1]?.type!=="VariableDeclaration"||statements[2]?.type!=="VariableDeclaration"||statements[3]?.type!=="VariableDeclaration"||statements[4]?.type!=="IfStatement")throw new Error("P12 image request phase shape changed");
  const parts=initial.declarations.slice(0,2).map(row=>`const ${normalized.slice(row.start,row.end)};`);
  parts.push(...statements.slice(1,5).map(row=>normalized.slice(row.start,row.end)));
  return sha(parts.join("\n"));
}

export function routeImplementationIdentity(root, bindings) {
  const result = {formatVersion: ROUTE_IMPLEMENTATION_IDENTITY_VERSION};
  for (const [relative, binding] of Object.entries(bindings).sort(([a], [b]) => a.localeCompare(b))) {
    if (!relative.startsWith("build/tools/lib/") || relative.includes("..") || path.isAbsolute(relative)) throw new Error("invalid route source path");
    const file = path.join(root, relative);
    const source = fs.readFileSync(file, "utf8");
    result[relative] = binding === "module" ? sha(source.replace(/\r\n?/g, "\n")) : extractRouteSymbols(source, binding.seeds, binding);
    if(binding?.watchthroughImagePhase)result[relative].watchthroughImagePhase=extractWatchthroughImagePhase(source);
  }
  return result;
}
