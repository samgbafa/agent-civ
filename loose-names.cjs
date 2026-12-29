// Finds names that a module of the page uses but nobody gives it, and imports that the other file does not export.
//   node --expose-internals loose-names.cjs public
// Neither shows before the line runs, or before the browser loads the file. Node brings its own parser, acorn, but only
// hands it out with this flag. It prints one line for each find.
const { parse } = require("internal/deps/acorn/acorn/dist/acorn");
const { existsSync, readdirSync, readFileSync } = require("node:fs");
const { dirname, join, relative, resolve } = require("node:path");

/** What browsers and audio worklets have and Node does not. A name that is missing here is reported, so add it then. */
const BROWSER = `window document location history localStorage sessionStorage self parent top
  addEventListener removeEventListener dispatchEvent requestAnimationFrame cancelAnimationFrame matchMedia getComputedStyle getSelection scrollTo
  innerWidth innerHeight devicePixelRatio visualViewport isSecureContext confirm alert open close screen
  AudioContext webkitAudioContext OfflineAudioContext AudioWorkletNode Audio MediaRecorder MediaStream CanvasRenderingContext2D OffscreenCanvas ImageData Image Path2D createImageBitmap
  HTMLElement Element Node NodeFilter Range Text DocumentFragment DOMParser XMLHttpRequest FileReader FileList IntersectionObserver ResizeObserver MutationObserver
  CSS PointerEvent MouseEvent KeyboardEvent WheelEvent InputEvent FocusEvent HashChangeEvent PopStateEvent SubmitEvent DOMMatrix indexedDB IDBKeyRange caches WebSocket
  clients registration skipWaiting registerProcessor AudioWorkletProcessor sampleRate arguments undefined`.split(/\s+/);
const KNOWN = new Set([...Object.getOwnPropertyNames(globalThis).filter((n) => !["process", "Buffer", "global", "require", "module", "exports"].includes(n)), ...BROWSER]);

const root = resolve(process.argv[2]);
const files = readdirSync(root, { recursive: true }).filter((n) => /\.m?js$/.test(n) && !n.startsWith("vendor")).map((n) => join(root, n));
const trees = new Map();
const treeOf = (file) => trees.get(file) ?? trees.set(file, parse(readFileSync(file, "utf8"), { ecmaVersion: "latest", sourceType: "module", locations: true })).get(file);
const childrenOf = (node) => Object.values(node).flat().filter((it) => typeof it?.type === "string");

/** The names that a pattern makes: x, { a, b: c = 1 }, [d, ...e]. */
function names(p) {
  if (!p) return [];
  if (p.type === "Identifier") return [p.name];
  if (p.type === "ObjectPattern") return p.properties.flatMap((it) => names(it.value ?? it.argument));
  if (p.type === "ArrayPattern") return p.elements.flatMap(names);
  return names(p.left ?? p.argument);
}
const isFunction = (node) => /Function/.test(node.type);

/** What each part of a file makes for itself. var goes to the function around it, the rest to the block. */
function declare(node, block, around, scopes) {
  let own = block, outer = around;
  if (node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") for (const name of names(node.id)) block.add(name);
  if (isFunction(node) || /^(Program|BlockStatement|StaticBlock|SwitchStatement|CatchClause|For\w*Statement|ClassExpression)$/.test(node.type)) scopes.set(node, own = new Set());
  if (isFunction(node) || node.type === "Program" || node.type === "StaticBlock") outer = own;
  if (isFunction(node)) for (const name of node.params.flatMap(names)) own.add(name);
  if (/^(Function|Class)Expression$/.test(node.type)) for (const name of names(node.id)) own.add(name);
  if (node.type === "CatchClause") for (const name of names(node.param)) own.add(name);
  if (node.type === "VariableDeclaration") for (const name of node.declarations.flatMap((d) => names(d.id))) (node.kind === "var" ? outer : own).add(name);
  if (/^Import\w*Specifier$/.test(node.type)) own.add(node.local.name);
  for (const child of childrenOf(node)) declare(child, own, outer, scopes);
}

function uses(node, inside, scopes, loose) {
  if (scopes.has(node)) inside = [...inside, scopes.get(node)];
  if (node.type === "Identifier") {
    if (!KNOWN.has(node.name) && !inside.some((s) => s.has(node.name))) loose.push(node);
    return;
  }
  if (/^(Import\w*|MetaProperty|BreakStatement|ContinueStatement|ExportAllDeclaration)$/.test(node.type) && node.type !== "ImportExpression") return;
  if (node.type === "ExportNamedDeclaration" && node.source) return;
  if (node.type === "UnaryExpression" && node.operator === "typeof" && node.argument.type === "Identifier") return;
  for (const child of childrenOf(node)) {
    if (child === node.label || (child === node.exported && node.type === "ExportSpecifier")) continue;
    if (!node.computed && (child === node.property || child === node.key) && child !== node.value) continue; // a.name, { name: 1 }
    uses(child, inside, scopes, loose);
  }
}

function exportsOf(file) {
  return new Set(treeOf(file).body.flatMap((it) => {
    if (it.type === "ExportDefaultDeclaration") return ["default"];
    if (it.type === "ExportAllDeclaration") return it.exported ? [it.exported.name] : [...exportsOf(fileOf(file, it.source.value))];
    if (it.type !== "ExportNamedDeclaration") return [];
    return it.declaration ? it.declaration.declarations?.flatMap((d) => names(d.id)) ?? [it.declaration.id.name] : it.specifiers.map((s) => s.exported.name);
  }));
}
const fileOf = (from, name) => (name.startsWith("/") ? join(root, name) : resolve(dirname(from), name));

for (const file of files) {
  const tree = treeOf(file), scopes = new Map(), loose = [], tell = (node, what) => console.log(`${relative(root, file)}:${node.loc.start.line} ${what}`);
  declare(tree, null, null, scopes);
  uses(tree, [], scopes, loose);
  for (const node of loose) tell(node, `uses ${node.name}, which is neither defined nor imported there`);
  for (const it of tree.body) {
    if (!it.source || !/^(Import|ExportNamed)Declaration$/.test(it.type)) continue;
    const from = fileOf(file, it.source.value);
    if (!existsSync(from)) { tell(it, `imports ${it.source.value}, which does not exist`); continue; }
    if (relative(root, from).startsWith("vendor")) continue;
    const there = exportsOf(from);
    for (const s of it.specifiers) {
      const name = s.type === "ImportDefaultSpecifier" ? "default" : it.type === "ExportNamedDeclaration" ? s.local.name : s.imported?.name;
      if (name && !there.has(name)) tell(s, `imports ${name}, which ${it.source.value} does not export`);
    }
  }
}
