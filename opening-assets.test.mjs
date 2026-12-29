// reads: nothing
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAccess } from "./access.mjs";
import { digest, openAccess, secret } from "./access-store.mjs";
import { createHandler } from "./app.mjs";

const html = '<title>Agent Civ</title><link rel="stylesheet" href="/style.css"><script type="module" src="/app.js"></script>';
const app = 'import { x } from "./lib/first.js";\nimport v from "/version.js";\nexport const later = () => import("./lazy.js");\n';
const imports = (page) => JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(page)[1]).imports;

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "civ-opening-")), root = join(dir, "public"), world = join(dir, "world"), assetDir = world + ".assets";
  await mkdir(join(root, "lib"), { recursive: true });
  await mkdir(join(root, "fonts"));
  await mkdir(join(root, "looks"));
  const put = (name, body) => writeFile(join(root, name), body);
  await Promise.all(Object.entries({
    "index.html": html, "signin.html": "Sign in", "signin.js": "export default 'sign in';", "app.js": app, "version.js": "export default null;",
    "lazy.js": "export default 0;", "terminal.html": html.replace("/app.js", "/terminal.js"), "terminal.js": 'export const open = () => import("./emulator.js");', "emulator.js": "export default 1;",
    "looks/index.html": "The looks", "looks/looks.js": "export default 1;", "lib/first.js": 'export { x } from "./second.js";', "lib/second.js": "export const x = 1;", "style.css": 'src: url("fonts/test.woff2")', "fonts/test.woff2": "font",
  }).map(([name, body]) => put(name, body)));
  let handle;
  const server = http.createServer((req, res) => handle(req, res)).listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`;
  const owner = "0x" + "1".repeat(40), token = secret(), ledger = openAccess(world);
  ledger.reset(owner);
  assert.ok(ledger.issue({ hash: digest(token), id: "test-device", origin, device: "test", now: Date.now(), ...ledger.current() }));
  const access = createAccess(world), game = { shown() {}, state: async () => ({ towns: ["Private town"], explored: [], now: 1 }) };
  const build = (commit) => {
    handle = createHandler({ game, root, port, access, assetDir, version: { commit, at: 1, what: commit } });
  };
  build("before");
  function get(path, signedIn = true) {
    return fetch(origin + path, { headers: signedIn ? { Cookie: `civ-session=${token}` } : {} });
  }
  t.after(() => { server.closeAllConnections(); server.close(); access.close(); ledger.close(); return rm(dir, { recursive: true, force: true }); });
  const age = async () => {
    const old = new Date(Date.now() - 172_800_000);
    await Promise.all((await readdir(assetDir)).map((file) => utimes(join(assetDir, file), old, old)));
  };
  return { build, put, get, age, revoke: () => ledger.drop("test-device") };
}

test("the page with the looks is behind the sign-in, and the app knows nothing of it", async (t) => {
  const { get } = await fixture(t);
  for (const path of ["/looks", "/looks/"]) {
    assert.equal(await (await get(path)).text(), "The looks");
    const guest = await get(path, false);
    assert.deepEqual([guest.status, await guest.text()], [401, "Sign in"]);
  }
  assert.equal((await get("/looks/looks.js", false)).status, 401);
  assert.doesNotMatch(await (await get("/")).text(), /looks/);
});

test("updates reuse unchanged code and never put new bytes at an old URL", async (t) => {
  const { build, put, get } = await fixture(t);
  const page = await get("/"), body = await page.text(), first = imports(body);
  assert.equal(page.headers.get("Cache-Control"), "no-store");
  assert.ok(first["/lazy.js"]);
  assert.ok(!body.includes(`rel="modulepreload" href="${first["/lazy.js"]}"`), "a late module doesn't cost a startup request");
  assert.ok(body.includes(`rel="modulepreload" href="${first["/lib/second.js"]}"`), "the re-export is ready to load with the entry");
  assert.ok(body.includes('fetch("/api/state?packed"'));
  assert.doesNotMatch(await (await get("/?demo")).text(), /api\/state/, "the demo doesn't ask for the private world");
  assert.equal(await (await get(first["/app.js"])).text(), app);
  const css = await (await get(/href="(\/style[^"\n]+)"/.exec(body)[1])).text();
  assert.equal(await (await get(/url\("([^"]+)"\)/.exec(css)[1])).text(), "font");
  assert.match((await get(first["/app.js"])).headers.get("Cache-Control"), /private, .*immutable/);
  await put("lib/second.js", "export const x = 2;");
  build("after");
  const next = imports(await (await get("/index.html")).text());
  assert.equal(next["/app.js"], first["/app.js"]);
  assert.equal(next["/lib/first.js"], first["/lib/first.js"]);
  assert.notEqual(next["/lib/second.js"], first["/lib/second.js"]);
  assert.equal(await (await get(first["/lib/second.js"])).text(), "export const x = 1;");
  assert.equal(await (await get("/lib/second.js")).text(), "export const x = 2;", "older tabs still have their original URLs");
  const version = await get("/version.js");
  assert.equal(version.headers.get("Cache-Control"), "no-cache");
  assert.match(await version.text(), /"commit":"after"/);
  assert.notEqual(next["/version.js"], first["/version.js"]);
  await put("lib/second.js", "export const x = 1;");
  build("before");
  assert.deepEqual(imports(await (await get("/")).text()), first);
  assert.equal(await (await get(next["/lib/second.js"])).text(), "export const x = 2;", "a tab opened before rollback still gets its bytes");
});

test("late modules survive the next restart even after a long-running build, then expire", async (t) => {
  const { age, build, put, get } = await fixture(t);
  const old = imports(await (await get("/")).text()), term = await (await get("/terminal.html")).text();
  assert.ok(imports(term)["/emulator.js"], "an already-open terminal can still start its emulator");
  assert.doesNotMatch(term, /api\/state/);
  await age();
  await put("lazy.js", "export default 2;");
  build("after");
  assert.equal(await (await get(old["/lazy.js"])).text(), "export default 0;");
  await age();
  build("later");
  assert.equal((await get(old["/lazy.js"])).status, 404);
});

test("the sign-in gate precedes both immutable code and fresh state", async (t) => {
  const { get, put, build, revoke } = await fixture(t);
  const paths = imports(await (await get("/")).text());
  await put("lazy.js", "export default 2;");
  build("after");
  assert.equal((await get(paths["/lazy.js"])).status, 200);
  const state = await get("/api/state?packed");
  assert.equal(state.headers.get("Cache-Control"), "no-store");
  assert.match(await state.text(), /Private town/);
  revoke();
  const page = await get("/");
  assert.equal(page.status, 401);
  assert.equal(await page.text(), "Sign in");
  assert.equal((await get("/signin.js", false)).status, 200, "the current sign-in page still has its public script");
  for (const [path, signedIn] of [[paths["/app.js"], true], [paths["/signin.js"], false], [paths["/lazy.js"], true], ["/api/state?packed", true]]) {
    const reply = await get(path, signedIn);
    assert.equal(reply.status, 401, path);
    assert.equal(reply.headers.get("Cache-Control"), "no-store");
  }
});
