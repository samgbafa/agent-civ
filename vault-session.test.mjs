import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY, setting } from "./testing-vault.mjs";

test("a renewal that was stopped, ran out or belongs to another node is the end of the permission, and a node that is away is not", async (t) => {
  const f = await setting(t), put = (session, entry = "ok/ok") => f.run({ do: "put", ...session, entry, sealed: "x" });
  assert.deepEqual(await put(f.session(-DAY, "lease")), { ok: true, existed: false });
  for (const code of ["RENEWAL_LEASE_EXPIRED", "RENEWAL_AUTHORITY_INACTIVE", "RENEWAL_RENEWER_CHANGED"]) {
    const { ok, code: said, ended } = await put(f.session(-DAY, code));
    assert.deepEqual([ok, said, ended], [false, code, true]);
  }
  assert.equal((await put(f.session(-DAY, "lease"), "ok/NODE_NOT_RESPONDING")).ended, false);
});

test("with this clock behind the node's, a permission that is renewed already goes on, and one that is not is over", async (t) => {
  const f = await setting(t), put = (session, entry) => f.run({ do: "put", ...session, entry, sealed: "x" });
  assert.deepEqual(await put(f.session(2000, "lease"), "AUTH_UNAUTHORIZED/ok"), { ok: true, existed: false });
  for (const session of [f.session(2000, "RENEWAL_AUTHORITY_INACTIVE"), f.session(2000)]) assert.equal((await put(session, "AUTH_UNAUTHORIZED/ok")).ended, true);
});

test("where a secret lies is found on every page of the list, and no other name leaves the program", async (t) => {
  const f = await setting(t), find = (names) => f.run({ do: "find", ...f.session(DAY), names }), under = (...paths) => paths.map((path) => "vault/secrets/" + path);
  process.env.KEYS = JSON.stringify([...under("A_KEY", "MY_A_KEY", ["scoped", "voices", "OTHER"].join("/"), "scoped/voices/A_KEY", "scoped/a/b/A_KEY", "scoped/shared/A_KEY"), "vault/A_KEY"]);
  t.after(() => { for (const name of ["KEYS", "CUT", "ODD"]) delete process.env[name]; });
  assert.deepEqual(await find(["A_KEY", "NOWHERE"]), { ok: true, found: { A_KEY: [null, "voices", "shared"], NOWHERE: [] } });
  process.env.CUT = "1";
  const { ok, code } = await find(["NOWHERE"]);
  assert.deepEqual([ok, code], [false, "CUT_SHORT"], "half a list proves nothing");
  assert.deepEqual(await find([]), { ok: true, found: {} }, "one page is enough when only checking the permission");
  delete process.env.CUT;
  process.env.KEYS = JSON.stringify(under("scoped/voices/A_KEY", "B_KEY", "scoped/voices/A_KEY"));
  assert.deepEqual((await find(["A_KEY"])).found, { A_KEY: ["voices"] }, "no folder twice, also when two pages have it");
  process.env.KEYS = JSON.stringify(under("A_KEY"));
  for (const [odd, code] of [['"vault/secrets/A_KEY"', "BAD_LIST"], ["[{}]", "BAD_LIST"], ["null", "BAD_LIST"], ["throw", "FAILED"], ["refuse", "FAILED"]]) {
    process.env.ODD = odd;
    assert.deepEqual(await find(["A_KEY"]), { ok: false, code, ended: false }, odd);
  }
});

test("a permission counts as ended only when the node says that it has written that down", async (t) => {
  const f = await setting(t), retire = () => f.run({ do: "retire", ...f.session(DAY) });
  assert.deepEqual(await retire(), { ok: true, retired: true });
  assert.match(f.asked[0][1], /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  for (const answer of [[200, { recorded: false }], [200, {}], [200, null], [503, { recorded: true }]]) {
    f.answer = answer;
    assert.equal((await retire()).ok, false, JSON.stringify(answer));
  }
});
