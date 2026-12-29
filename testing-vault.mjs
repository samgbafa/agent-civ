// reads: vault-session.mjs
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const DAY = 86_400_000, jwk = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
const LIBRARY = {
  "node-sdk-wasm/index.js": "exports.completeSessionSetup = () => ({ delegationHeader: { Authorization: 'root' }, delegationCid: 'c' });",
  // What a session is refused with stands in the entry: "<at first>/<renewed>"
  "node-sdk/index.js": `exports.TinyCloudNode = class {
    async restoreSession() { this.renewed = 0; }
    async restoreSessionWithRenewal(_, lease) { this.renewed = 1; if (/^RENEWAL/.test(lease)) throw Object.assign(Error("no"), { code: lease }); }
    kvForSpace() { return { list: async ({ prefix, cursor = 0 }) => {
      const { ODD } = process.env;
      if (ODD === "throw") throw Object.assign(Error("SOME_OTHER_KEY"), { code: "SOME_OTHER_KEY" });
      if (ODD) return ODD === "refuse" ? { ok: false, error: { code: "SOME_OTHER_KEY", message: "SOME_OTHER_KEY" } } : { ok: true, data: { keys: JSON.parse(ODD), truncated: false } };
      const keys = JSON.parse(process.env.KEYS).filter((key) => key.startsWith(prefix)), next = +cursor + 2, truncated = next < keys.length;
      return { ok: true, data: { keys: keys.slice(cursor, next), truncated, ...(truncated && !process.env.CUT && { nextCursor: String(next) }) } };
    }, put: async (entry) => { const code = entry.split("/")[this.renewed]; return code === "ok" ? { ok: true } : { ok: false, error: { code, message: "no" } }; } }; }
  };`,
};
export async function setting(t) {
  const root = await mkdtemp(join(tmpdir(), "civ-vault-")), tools = join(root, "tools/node_modules"), world = join(root, "world");
  const f = { root, world, cli: join(tools, ".bin/tinycloud"), file: join(root, "world.approvals/adding.json"), asked: [], answer: [200, { recorded: true }] };
  for (const dir of [join(tools, ".bin"), world, world + ".approvals"]) await mkdir(dir, { recursive: true });
  await writeFile(f.cli, "");
  for (const [name, text] of Object.entries(LIBRARY)) {
    await mkdir(join(tools, "@tinycloud", name, ".."), { recursive: true });
    await writeFile(join(tools, "@tinycloud", name), text);
  }
  const node = createServer((req, res) => {
    if (req.url === "/info") return res.end('{"nodeId":"did:key:zNode"}');
    f.asked.push([req.url, req.headers.authorization]);
    res.writeHead(f.answer[0]).end(JSON.stringify(f.answer[1]));
  });
  await new Promise((done) => node.listen(0, "127.0.0.1", done));
  t.after(async () => { node.close(); await rm(root, { recursive: true }); });
  f.session = (ends, lease) => ({ owner: "did:pkh:eip155:1:0x7E5F455209" + "1A69125d5DfCb7b8C2659029395Bdf", jwk, siwe: `URI: did:key:zMap#zMap\nExpiration Time: ${new Date(Date.now() + ends).toISOString()}`, signature: "0x",
    host: "http://127.0.0.1:" + node.address().port, lease: lease ? { authorization: lease, expiresAt: Date.now() + 20 * DAY } : null, expiresAt: Date.now() + 20 * DAY });
  f.run = (step) => new Promise((done) => {
    const child = spawn(process.execPath, [new URL("./vault-session.mjs", import.meta.url).pathname, f.cli], { stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (part) => { out += part; });
    child.on("close", () => done(JSON.parse(out)));
    child.stdin.end(JSON.stringify(step));
  });
  return f;
}
