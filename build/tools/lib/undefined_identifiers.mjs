import fs from "node:fs";
import path from "node:path";
import {parse} from "acorn";
import {base} from "acorn-walk";

const SOURCE_ROOTS = Object.freeze(["build/tools", "engine"]);
const NODE_GLOBALS = Object.freeze([
  "Buffer", "URL", "URLSearchParams", "fetch", "structuredClone", "performance",
  "process", "global", "setImmediate", "clearImmediate",
]);
const HOST_INJECTED_NAMES = new Set([
  "assert", "async_hooks", "buffer", "child_process", "cluster", "constants", "dgram",
  "diagnostics_channel", "dns", "domain", "events", "fs", "http", "http2", "https",
  "inspector", "module", "net", "os", "path", "perf_hooks", "querystring", "readline",
  "repl", "stream", "string_decoder", "sys", "timers", "tls", "trace_events", "tty",
  "url", "util", "v8", "vm", "wasi", "worker_threads", "zlib", "window", "document",
  "getComputedStyle", "DOMMatrixReadOnly",
]);
// These tools pass callbacks to browser evaluation contexts. Keep their Web Platform globals
// scoped to those files so a stray DOM reference in Node code remains a finding.
const BROWSER_EVALUATION_GLOBALS = new Map([
  ["build/tools/lib/model3d_turntable.mjs", new Set(["window"])],
  ["build/tools/render_treatment_fixture.mjs", new Set(["window", "document", "getComputedStyle", "DOMMatrixReadOnly"])],
  // collectProbeFacts and the page readiness callback run inside the fixture page (puppeteer page.evaluate).
  ["build/tools/lib/treatment_check_gate.mjs", new Set(["window", "document", "getComputedStyle", "DOMMatrix"])],
  // W751a: the network-isolation audit and text walker run inside the catalog fixture page (puppeteer evaluate).
  ["build/tools/lib/catalog_item_qualification.mjs", new Set(["window", "document", "NodeFilter", "getComputedStyle"])],
  // The operator dashboard script runs only in the browser page served by build/tools/operator_ui/server.mjs.
  ["build/tools/operator_ui/public/app.js", new Set(["window", "document", "Node", "CSS"])],
]);
const GLOBAL_IDENTIFIERS = new Set([
  ...Object.getOwnPropertyNames(globalThis).filter(name => !HOST_INJECTED_NAMES.has(name)),
  ...NODE_GLOBALS,
]);

class Scope {
  constructor(parent, kind) {
    this.parent = parent;
    this.kind = kind;
    this.bindings = new Set();
  }

  resolve(name) {
    for (let scope = this; scope; scope = scope.parent) {
      if (scope.bindings.has(name)) return true;
    }
    return false;
  }
}

function addPatternBindings(pattern, scope) {
  if (!pattern) return;
  switch (pattern.type) {
    case "Identifier":
      scope.bindings.add(pattern.name);
      break;
    case "RestElement":
      addPatternBindings(pattern.argument, scope);
      break;
    case "AssignmentPattern":
      addPatternBindings(pattern.left, scope);
      break;
    case "ArrayPattern":
      for (const element of pattern.elements) addPatternBindings(element, scope);
      break;
    case "ObjectPattern":
      for (const property of pattern.properties) {
        addPatternBindings(property.type === "RestElement" ? property.argument : property.value, scope);
      }
      break;
    default:
      throw new Error(`unsupported binding pattern: ${pattern.type}`);
  }
}

function visitPatternExpressions(pattern, scope, labels, visit) {
  if (!pattern) return;
  switch (pattern.type) {
    case "Identifier":
      return;
    case "RestElement":
      visitPatternExpressions(pattern.argument, scope, labels, visit);
      return;
    case "AssignmentPattern":
      visitPatternExpressions(pattern.left, scope, labels, visit);
      visit(pattern.right, scope, labels);
      return;
    case "ArrayPattern":
      for (const element of pattern.elements) visitPatternExpressions(element, scope, labels, visit);
      return;
    case "ObjectPattern":
      for (const property of pattern.properties) {
        if (property.type === "RestElement") {
          visitPatternExpressions(property.argument, scope, labels, visit);
          continue;
        }
        if (property.computed) visit(property.key, scope, labels);
        visitPatternExpressions(property.value, scope, labels, visit);
      }
      return;
    default:
      throw new Error(`unsupported binding pattern: ${pattern.type}`);
  }
}

function variableScope(scope) {
  for (let current = scope; current; current = current.parent) {
    if (["function", "program", "static"].includes(current.kind)) return current;
  }
  throw new Error("variable declaration has no function, program, or static scope");
}

export function analyzeJavaScript(source, {filename = "<source>"} = {}) {
  let program;
  try {
    program = parse(String(source), {ecmaVersion: "latest", sourceType: "module", locations: true});
  } catch (error) {
    return [{
      filename,
      line: error.loc?.line ?? 1,
      column: (error.loc?.column ?? 0) + 1,
      name: "<parse error>",
      kind: "syntax",
      message: error.message,
    }];
  }

  const references = [];
  const labelErrors = [];

  function visitFunction(node, outerScope) {
    let nameScope = outerScope;
    if (node.type === "FunctionExpression" && node.id) {
      nameScope = new Scope(outerScope, "function-name");
      nameScope.bindings.add(node.id.name);
    }

    const paramsScope = new Scope(nameScope, "parameters");
    if (node.type !== "ArrowFunctionExpression") paramsScope.bindings.add("arguments");
    for (const parameter of node.params) addPatternBindings(parameter, paramsScope);
    for (const parameter of node.params) visitPatternExpressions(parameter, paramsScope, [], visit);

    const functionScope = new Scope(paramsScope, "function");
    if (node.body.type === "BlockStatement") {
      const bodyScope = new Scope(functionScope, "block");
      for (const statement of node.body.body) visit(statement, bodyScope, []);
    } else {
      visit(node.body, functionScope, []);
    }
  }

  function visitClass(node, outerScope, labels) {
    const classScope = new Scope(outerScope, "class");
    if (node.type === "ClassExpression" && node.id) classScope.bindings.add(node.id.name);
    if (node.superClass) visit(node.superClass, classScope, labels);
    for (const element of node.body.body) visit(element, classScope, labels);
  }

  function visit(node, scope, labels) {
    if (!node) return;
    switch (node.type) {
      case "Program":
        for (const statement of node.body) visit(statement, scope, labels);
        return;
      case "Identifier":
        references.push({node, scope});
        return;
      case "BlockStatement": {
        const blockScope = new Scope(scope, "block");
        for (const statement of node.body) visit(statement, blockScope, labels);
        return;
      }
      case "VariableDeclaration": {
        const target = node.kind === "var" ? variableScope(scope) : scope;
        for (const declaration of node.declarations) addPatternBindings(declaration.id, target);
        for (const declaration of node.declarations) {
          visitPatternExpressions(declaration.id, scope, labels, visit);
          visit(declaration.init, scope, labels);
        }
        return;
      }
      case "FunctionDeclaration":
        if (node.id) scope.bindings.add(node.id.name);
        visitFunction(node, scope);
        return;
      case "FunctionExpression":
      case "ArrowFunctionExpression":
        visitFunction(node, scope);
        return;
      case "ClassDeclaration":
        if (node.id) scope.bindings.add(node.id.name);
        visitClass(node, scope, labels);
        return;
      case "ClassExpression":
        visitClass(node, scope, labels);
        return;
      case "ImportDeclaration":
        for (const specifier of node.specifiers) scope.bindings.add(specifier.local.name);
        return;
      case "ExportNamedDeclaration":
        visit(node.declaration, scope, labels);
        if (!node.source) {
          for (const specifier of node.specifiers) references.push({node: specifier.local, scope});
        }
        return;
      case "ExportDefaultDeclaration":
        visit(node.declaration, scope, labels);
        return;
      case "ExportAllDeclaration":
        return;
      case "Property":
        if (node.computed) visit(node.key, scope, labels);
        visit(node.value, scope, labels);
        return;
      case "MethodDefinition":
      case "PropertyDefinition":
        if (node.computed) visit(node.key, scope, labels);
        visit(node.value, scope, labels);
        return;
      case "StaticBlock": {
        const staticScope = new Scope(scope, "static");
        for (const statement of node.body) visit(statement, staticScope, labels);
        return;
      }
      case "CatchClause": {
        const catchScope = new Scope(scope, "catch");
        addPatternBindings(node.param, catchScope);
        visitPatternExpressions(node.param, catchScope, labels, visit);
        visit(node.body, catchScope, labels);
        return;
      }
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement": {
        const loopScope = new Scope(scope, "block");
        if (node.type === "ForStatement") {
          visit(node.init, loopScope, labels);
          visit(node.test, loopScope, labels);
          visit(node.update, loopScope, labels);
        } else {
          visit(node.left, loopScope, labels);
          visit(node.right, loopScope, labels);
        }
        visit(node.body, loopScope, labels);
        return;
      }
      case "SwitchStatement": {
        visit(node.discriminant, scope, labels);
        const switchScope = new Scope(scope, "block");
        for (const branch of node.cases) {
          visit(branch.test, switchScope, labels);
          for (const statement of branch.consequent) visit(statement, switchScope, labels);
        }
        return;
      }
      case "LabeledStatement": {
        const nestedLabels = new Set(labels);
        nestedLabels.add(node.label.name);
        visit(node.body, scope, nestedLabels);
        return;
      }
      case "BreakStatement":
      case "ContinueStatement":
        if (node.label && !labels.has(node.label.name)) {
          labelErrors.push({node: node.label, scope, name: node.label.name, kind: "label"});
        }
        return;
      case "MetaProperty":
        return;
      default: {
        const walker = base[node.type];
        if (!walker) throw new Error(`unsupported syntax node in scope walk: ${node.type}`);
        walker(node, null, child => visit(child, scope, labels));
      }
    }
  }

  const programScope = new Scope(null, "program");
  visit(program, programScope, new Set());
  const findings = [];
  const browserGlobals = BROWSER_EVALUATION_GLOBALS.get(filename) || new Set();
  for (const {node, scope} of references) {
    if (!scope.resolve(node.name) && !GLOBAL_IDENTIFIERS.has(node.name) && !browserGlobals.has(node.name)) {
      findings.push({filename, line: node.loc.start.line, column: node.loc.start.column + 1, name: node.name, kind: "identifier"});
    }
  }
  for (const {node, name, kind} of labelErrors) {
    findings.push({filename, line: node.loc.start.line, column: node.loc.start.column + 1, name, kind});
  }
  return findings.sort((left, right) => left.line - right.line || left.column - right.column || left.name.localeCompare(right.name));
}

function listSources(root) {
  const files = [];
  function visitDirectory(relative) {
    const absolute = path.join(root, relative);
    if (!fs.existsSync(absolute)) return;
    for (const entry of fs.readdirSync(absolute, {withFileTypes: true}).sort((left, right) => left.name.localeCompare(right.name))) {
      const child = path.posix.join(relative.replaceAll("\\", "/"), entry.name);
      if (entry.isDirectory()) visitDirectory(child);
      else if (entry.isFile() && /\.(?:mjs|js)$/i.test(entry.name)) files.push(child);
    }
  }
  for (const relative of SOURCE_ROOTS) visitDirectory(relative);
  return files;
}

export function scanEngineSources(root = process.cwd()) {
  const files = listSources(root);
  const findings = [];
  for (const relative of files) {
    const source = fs.readFileSync(path.join(root, relative), "utf8");
    findings.push(...analyzeJavaScript(source, {filename: relative}));
  }
  return {filesChecked: files.length, findings};
}
